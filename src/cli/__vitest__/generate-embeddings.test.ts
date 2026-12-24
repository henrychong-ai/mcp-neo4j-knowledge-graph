/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { prepareEntityText } from '../../embeddings/entityText.js';

const mocks = vi.hoisted(() => ({ storage: vi.fn(), service: vi.fn(), dotenv: vi.fn() }));

vi.mock('dotenv', () => ({ default: { config: mocks.dotenv } }));
vi.mock('../../storage/neo4j/Neo4jStorageProvider.js', () => ({
  Neo4jStorageProvider: mocks.storage,
}));
vi.mock('../../embeddings/EmbeddingServiceFactory.js', () => ({
  EmbeddingServiceFactory: { createFromEnvironment: mocks.service },
}));

interface Stored {
  id: string;
  name: string;
  entityType: string;
  observations: string[];
}

/** A graph of one version per name; saving checks the version, as the provider does. */
function fakeGraph(...entities: Stored[]) {
  const live = new Map(entities.map(entity => [entity.name, entity]));
  const listed = entities.map(entity => ({
    get: (key: keyof Stored) =>
      key === 'observations' ? JSON.stringify(entity.observations) : entity[key],
  }));
  const executeQuery = vi.fn(async () => ({ records: listed }));
  const updateEntityEmbedding = vi.fn(async (name: string, _embedding: unknown, id?: string) => {
    if (live.get(name)?.id !== id) throw new Error(`Entity ${name} changed`);
  });
  mocks.storage.mockImplementation(function () {
    return {
      getConnectionManager: () => ({ executeQuery }),
      getEntity: async (name: string) => live.get(name) ?? null,
      updateEntityEmbedding,
      close: async () => {},
    };
  });
  return { live, executeQuery, updateEntityEmbedding };
}

function fakeService(during: (text: string) => void = () => {}) {
  const generateEmbedding = vi.fn(async (text: string) => {
    during(text);
    return [1, 0];
  });
  mocks.service.mockReturnValue({
    generateEmbedding,
    getProviderInfo: () => ({ provider: 'test', model: 'model-a', dimensions: 2 }),
    getModelInfo: () => ({ name: 'model-a', dimensions: 2, version: '1' }),
  });
  return generateEmbedding;
}

const entity = (name: string, id: string, ...observations: string[]): Stored => ({
  id,
  name,
  entityType: 'note',
  observations,
});

describe('embeddings:generate', () => {
  let output: string[];

  beforeEach(() => {
    output = [];
    const print = (...parts: unknown[]) => void output.push(parts.join(' '));
    vi.spyOn(console, 'log').mockImplementation(print);
    vi.spyOn(console, 'error').mockImplementation(print);
    vi.stubEnv('OPENAI_API_KEY', 'made-up');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const run = async () => {
    const { generateEmbeddings } = await import('../generate-embeddings.js');
    await generateEmbeddings();
    return output.join('\n');
  };

  it('does not read .env when it is only imported', async () => {
    vi.resetModules();
    mocks.dotenv.mockClear();
    await import('../generate-embeddings.js');

    expect(mocks.dotenv).not.toHaveBeenCalled();
  });

  it('embeds the text the entity has when its turn comes, not when the run started', async () => {
    const graph = fakeGraph(entity('A', 'a1', 'one'), entity('B', 'b1', 'old'));
    const changed = entity('B', 'b2', 'new');
    const generate = fakeService(text => {
      if (text.includes('one')) graph.live.set('B', changed);
    });

    await run();

    expect(generate).toHaveBeenLastCalledWith(prepareEntityText(changed));
    expect(graph.updateEntityEmbedding).toHaveBeenLastCalledWith(
      'B',
      expect.objectContaining({ vector: [1, 0], model: 'model-a' }),
      'b2'
    );
  });

  it('does not save the embedding of an entity that changed meanwhile, and says so', async () => {
    const graph = fakeGraph(entity('A', 'a1', 'old'));
    fakeService(() => graph.live.set('A', entity('A', 'a2', 'new')));

    const printed = await run();

    expect(graph.updateEntityEmbedding).toHaveBeenCalledWith('A', expect.anything(), 'a1');
    expect(graph.executeQuery).toHaveBeenCalledTimes(1);
    expect(printed).toContain('Entity A changed');
    expect(printed).toContain('Failed: 1');
  });

  it('embeds an entity without observations, as the background jobs do', async () => {
    const bare = entity('Bare', 'b1');
    const graph = fakeGraph(bare);
    const generate = fakeService();

    await run();

    expect(generate).toHaveBeenCalledWith(prepareEntityText(bare));
    expect(graph.updateEntityEmbedding).toHaveBeenCalledTimes(1);
  });

  it('skips an entity that was deleted during the run', async () => {
    const graph = fakeGraph(entity('A', 'a1', 'one'), entity('B', 'b1', 'two'));
    const generate = fakeService(() => graph.live.delete('B'));

    const printed = await run();

    expect(generate).toHaveBeenCalledTimes(1);
    expect(printed).toContain('Skipping B');
    expect(printed).toContain('Succeeded: 1');
  });

  it('gives the storage provider the configured vector size, which it checks on every save', async () => {
    fakeGraph();
    fakeService();
    vi.stubEnv('NEO4J_VECTOR_DIMENSIONS', '1024');

    await run();

    expect(mocks.storage).toHaveBeenCalledWith({
      config: expect.objectContaining({ vectorDimensions: 1024 }),
    });
  });
});
