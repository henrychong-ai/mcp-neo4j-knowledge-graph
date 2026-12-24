/**
 * `embeddings:generate` against a real Neo4j: what it saves when another client
 * changes the entity while the embedding service is working.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  connectLiveDatabase,
  liveDatabaseConfig,
  liveDatabaseEnabled,
  uniqueName,
} from '../../__test-utils__/liveDatabase.js';
import type { EmbeddingService } from '../../embeddings/EmbeddingService.js';
import { EmbeddingServiceFactory } from '../../embeddings/EmbeddingServiceFactory.js';
import type { Neo4jConnectionManager } from '../../storage/neo4j/Neo4jConnectionManager.js';
import { Neo4jSchemaManager } from '../../storage/neo4j/Neo4jSchemaManager.js';
import { Neo4jStorageProvider } from '../../storage/neo4j/Neo4jStorageProvider.js';
import { generateEmbeddings } from '../generate-embeddings.js';

describe.skipIf(!liveDatabaseEnabled)('embeddings:generate (live database)', () => {
  let db: Neo4jConnectionManager;
  let otherClient: Neo4jStorageProvider;

  /** Run the command on the test database; `during` runs before each embedding is returned. */
  const run = async (during: (text: string) => Promise<unknown> = async () => {}) => {
    const generateEmbedding = vi.fn(async (text: string) => {
      await during(text);
      // A vector that shows which text it was made from: the number of observations.
      const vector = Array.from({ length: liveDatabaseConfig().vectorDimensions }, () => 0);
      vector[text.split('\n- ').length - 1] = 1;
      return vector;
    });
    vi.spyOn(EmbeddingServiceFactory, 'createFromEnvironment').mockReturnValue({
      generateEmbedding,
      getModelInfo: () => ({ name: 'test', dimensions: 1536, version: '1' }),
      getProviderInfo: () => ({ provider: 'test', model: 'test', dimensions: 1536 }),
    } as unknown as EmbeddingService);
    await generateEmbeddings();
    return generateEmbedding;
  };
  const observationsEmbedded = async (name: string): Promise<number | undefined> =>
    (await otherClient.getEntityEmbedding(name))?.vector.indexOf(1);
  const newEntity = async (): Promise<string> => {
    const name = uniqueName('generate');
    await otherClient.createEntities([{ name, entityType: 'test', observations: ['one'] }]);
    return name;
  };

  beforeAll(async () => {
    db = connectLiveDatabase();
    await new Neo4jSchemaManager(db, liveDatabaseConfig()).initializeSchema(false);
    otherClient = new Neo4jStorageProvider({ config: liveDatabaseConfig(), connectionManager: db });
  }, 60_000);

  beforeEach(() => {
    // The command reads NEO4J_*: point every one at the throwaway database.
    const config = liveDatabaseConfig();
    vi.stubEnv('NEO4J_URI', config.uri);
    vi.stubEnv('NEO4J_USERNAME', config.username);
    vi.stubEnv('NEO4J_PASSWORD', config.password);
    vi.stubEnv('NEO4J_DATABASE', config.database);
    vi.stubEnv('NEO4J_VECTOR_DIMENSIONS', String(config.vectorDimensions));
    vi.stubEnv('OPENAI_API_KEY', 'made-up');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await db.executeQuery("MATCH (e:Entity) WHERE e.name STARTS WITH 'it-' DETACH DELETE e", {});
    await db.close();
  });

  it('never saves the embedding of old text, and embeds the new text on the next run', async () => {
    const name = await newEntity();
    await run(async text => {
      if (text.includes(name)) {
        await otherClient.addObservations([{ entityName: name, contents: ['two'] }]);
      }
    });
    expect(await observationsEmbedded(name)).toBeUndefined();

    await run();
    expect(await observationsEmbedded(name)).toBe(2);
    expect(await otherClient.getEntityEmbedding(name)).toMatchObject({ model: 'test' });
  }, 60_000);

  it('embeds a name with several live versions once', async () => {
    const name = await newEntity();
    await db.executeQuery(
      `MATCH (e:Entity {name: $name}) CREATE (c:Entity)
       SET c = properties(e), c.id = 'copy-' + e.id, c.validFrom = e.validFrom - 1`,
      { name }
    );

    const generateEmbedding = await run();

    expect(generateEmbedding.mock.calls.filter(([text]) => text.includes(name))).toHaveLength(1);
    expect(await otherClient.getEntityNamesMissingEmbeddings()).not.toContain(name);
  }, 60_000);
});
