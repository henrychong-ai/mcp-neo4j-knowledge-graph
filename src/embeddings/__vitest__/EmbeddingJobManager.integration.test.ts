/**
 * Embedding jobs against a real Neo4j: what is saved when another client
 * changes the entity while the embedding service is working.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  connectLiveDatabase,
  liveDatabaseConfig,
  liveDatabaseEnabled,
  uniqueName,
} from '../../__test-utils__/liveDatabase.js';
import { createAdaptedStorageProvider } from '../../storage/createAdaptedStorageProvider.js';
import type { Neo4jConnectionManager } from '../../storage/neo4j/Neo4jConnectionManager.js';
import { Neo4jSchemaManager } from '../../storage/neo4j/Neo4jSchemaManager.js';
import { Neo4jStorageProvider } from '../../storage/neo4j/Neo4jStorageProvider.js';
import { EmbeddingJobManager } from '../EmbeddingJobManager.js';
import type { EmbeddingService } from '../EmbeddingService.js';
import { Neo4jJobStore } from '../Neo4jJobStore.js';

describe.skipIf(!liveDatabaseEnabled)('EmbeddingJobManager (live database)', () => {
  let db: Neo4jConnectionManager;
  // Writes straight to storage and queues no job, as a client does with
  // WRITE_EMBEDDINGS_LOCALLY=false.
  let thinClient: Neo4jStorageProvider;

  /** A vector that shows which text it was made from: the number of observations. */
  const vectorFor = (text: string): number[] => {
    const vector = Array.from({ length: liveDatabaseConfig().vectorDimensions }, () => 0);
    vector[text.split('\n- ').length - 1] = 1;
    return vector;
  };
  const observationsEmbedded = async (name: string): Promise<number | undefined> =>
    (await thinClient.getEntityEmbedding(name))?.vector.indexOf(1);

  /** A worker whose embedding service runs `during` before it answers. */
  const worker = (during: (call: number) => Promise<unknown>) => {
    const generateEmbedding = vi.fn(async (text: string) => {
      await during(generateEmbedding.mock.calls.length);
      return vectorFor(text);
    });
    const service = {
      generateEmbedding,
      getModelInfo: () => ({ name: 'test', dimensions: 1536, version: '1' }),
    } as unknown as EmbeddingService;
    const manager = new EmbeddingJobManager(
      createAdaptedStorageProvider(thinClient),
      service,
      null,
      null,
      null,
      new Neo4jJobStore(db)
    );
    return { manager, generateEmbedding };
  };
  const newEntity = async (): Promise<string> => {
    const name = uniqueName('embed');
    await thinClient.createEntities([{ name, entityType: 'test', observations: ['one'] }]);
    return name;
  };
  const addNote = (entityName: string, note: string) =>
    thinClient.addObservations([{ entityName, contents: [note] }]);

  beforeAll(async () => {
    db = connectLiveDatabase();
    await new Neo4jSchemaManager(db, liveDatabaseConfig()).initializeSchema(false);
    thinClient = new Neo4jStorageProvider({ config: liveDatabaseConfig(), connectionManager: db });
  }, 60_000);

  beforeEach(async () => {
    await db.executeQuery('MATCH (j:EmbeddingJob) DETACH DELETE j', {});
  });

  afterAll(async () => {
    await db.executeQuery('MATCH (j:EmbeddingJob) DETACH DELETE j', {});
    await db.executeQuery("MATCH (e:Entity) WHERE e.name STARTS WITH 'it-' DETACH DELETE e", {});
    await db.close();
  });

  it('never saves the embedding of old text on a newer version, and embeds the new text', async () => {
    const name = await newEntity();
    const { manager } = worker(async call => {
      if (call === 1) await addNote(name, 'two');
    });
    await manager.scheduleEntityEmbedding(name);

    await manager.processJobs(1);
    expect(await observationsEmbedded(name)).toBeUndefined();

    await manager.processJobs(1);
    expect(await observationsEmbedded(name)).toBe(2);
    expect((await manager.getQueueStatus()).completed).toBe(1);
  });

  it('gives up on an entity that changes every time, and leaves it to the backfill', async () => {
    const name = await newEntity();
    const busy = worker(call => addNote(name, `note ${call}`));
    await busy.manager.scheduleEntityEmbedding(name);
    for (let tick = 0; tick < 6; tick++) {
      await busy.manager.processJobs(10);
    }

    expect(busy.generateEmbedding).toHaveBeenCalledTimes(3);
    expect(await busy.manager.getQueueStatus()).toMatchObject({ pending: 0, failed: 1 });
    expect(await thinClient.getEntityNamesMissingEmbeddings()).toContain(name);

    const calm = worker(async () => {});
    await calm.manager.scheduleEntityEmbedding(name);
    await calm.manager.processJobs(1);
    expect(await observationsEmbedded(name)).toBe(4);
  });

  it('embeds a name with several live versions once, not on every backfill', async () => {
    const name = await newEntity();
    await db.executeQuery(
      `MATCH (e:Entity {name: $name}) CREATE (c:Entity)
       SET c = properties(e), c.id = 'copy-' + e.id, c.validFrom = e.validFrom - 1`,
      { name }
    );
    const { manager } = worker(async () => {});
    await manager.scheduleEntityEmbedding(name);
    await manager.processJobs(1);

    expect(await thinClient.getEntityNamesMissingEmbeddings()).not.toContain(name);
  });

  it('other clients can write while the embedding service is working', async () => {
    const [name, other] = [await newEntity(), await newEntity()];
    const { manager } = worker(() => addNote(other, 'meanwhile'));
    await manager.scheduleEntityEmbedding(name);
    await manager.processJobs(1);

    expect((await thinClient.getEntity(other)).observations).toEqual(['one', 'meanwhile']);
    expect(await observationsEmbedded(name)).toBe(1);
  });
});
