/**
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DefaultEmbeddingService } from '../../embeddings/DefaultEmbeddingService.js';
import type { EmbeddingService } from '../../embeddings/EmbeddingService.js';
import { EmbeddingServiceFactory } from '../../embeddings/EmbeddingServiceFactory.js';
import { prepareEntityText } from '../../embeddings/entityText.js';
import { generateEmbeddings, parseArgs } from '../generate-embeddings.js';

const mocks = vi.hoisted(() => ({ storage: vi.fn(), dotenv: vi.fn() }));

vi.mock('dotenv', () => ({ default: { config: mocks.dotenv } }));
vi.mock('../../storage/neo4j/Neo4jStorageProvider.js', () => ({
  Neo4jStorageProvider: mocks.storage,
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
  vi.spyOn(EmbeddingServiceFactory, 'createFromEnvironment').mockReturnValue({
    generateEmbedding,
    getProviderInfo: () => ({ provider: 'test', model: 'model-a', dimensions: 2 }),
    getModelInfo: () => ({ name: 'model-a', dimensions: 2, version: '1' }),
  } as unknown as EmbeddingService);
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
    mocks.storage.mockClear();
    for (const name of ['EMBEDDING_API_KEY', 'MOCK_EMBEDDINGS']) vi.stubEnv(name, undefined);
    vi.stubEnv('OPENAI_API_KEY', 'made-up');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const run = async () => {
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

  it('accepts EMBEDDING_API_KEY without OPENAI_API_KEY, as the server does', async () => {
    const graph = fakeGraph(entity('A', 'a1', 'one'));
    fakeService();
    vi.stubEnv('OPENAI_API_KEY', undefined);
    vi.stubEnv('EMBEDDING_API_KEY', 'made-up');

    await run();

    expect(graph.updateEntityEmbedding).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no key is set', undefined],
    ['only mock embeddings are set, in production', 'true'],
  ])('refuses to run when %s, before it connects', async (_label, mock) => {
    vi.stubEnv('OPENAI_API_KEY', undefined);
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('MOCK_EMBEDDINGS', mock);

    await expect(generateEmbeddings()).rejects.toThrow('EMBEDDING_API_KEY or OPENAI_API_KEY');
    expect(mocks.storage).not.toHaveBeenCalled();
  });

  it('refuses random embeddings in production, before it connects', async () => {
    vi.spyOn(EmbeddingServiceFactory, 'createFromEnvironment').mockReturnValue(
      new DefaultEmbeddingService(2)
    );
    vi.stubEnv('NODE_ENV', 'production');

    await expect(generateEmbeddings()).rejects.toThrow('random');
    expect(mocks.storage).not.toHaveBeenCalled();
  });

  it('reads its options', () => {
    expect(parseArgs([])).toEqual({ batchSize: 10 });
    expect(parseArgs(['--', '--limit', '5', '--force', '--batch-size', '20'])).toEqual({
      limit: 5,
      force: true,
      batchSize: 20,
    });
  });

  it.each([
    [['--limit', 'ten'], '--limit'],
    [['--limit', '5x'], '--limit'],
    [['--limit', '0'], '--limit'],
    [['--limit', '-5'], '--limit'],
    [['--limit'], '--limit'],
    [['--limit', '--force'], '--limit'],
    [['--batch-size', '-1'], '--batch-size'],
    [['--limit=5'], 'Unknown option: --limit=5'],
    [['--limt', '5'], 'Unknown option: --limt'],
  ])('refuses %j rather than embedding everything', (args, message) => {
    expect(() => parseArgs(args)).toThrow(message);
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
