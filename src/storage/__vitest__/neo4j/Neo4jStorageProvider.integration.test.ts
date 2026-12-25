/**
 * Storage rules checked against a real Neo4j. Mocked tests can only check the
 * Cypher text; both production data faults (v2.9.0) were in what it did.
 */
import neo4j from 'neo4j-driver';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  connectLiveDatabase,
  liveDatabaseConfig,
  liveDatabaseEnabled,
  uniqueName,
} from '../../../__test-utils__/liveDatabase.js';
import { stubSearchSettings } from '../../../__test-utils__/searchSettings.js';
import { runRepair } from '../../../cli/repair-relationships.js';
import { KnowledgeGraphManager } from '../../../KnowledgeGraphManager.js';
import { handleCreateEntitiesBatch } from '../../../server/handlers/toolHandlers/createEntitiesBatch.js';
import type { Relation } from '../../../types/relation.js';
import type { Neo4jConnectionManager } from '../../neo4j/Neo4jConnectionManager.js';
import { Neo4jSchemaManager } from '../../neo4j/Neo4jSchemaManager.js';
import { Neo4jStorageProvider } from '../../neo4j/Neo4jStorageProvider.js';
import { Neo4jVectorStore } from '../../neo4j/Neo4jVectorStore.js';
import { findNearestEntities, type NearestEntitiesQuery } from '../../neo4j/nearestEntities.js';

describe.skipIf(!liveDatabaseEnabled)('Neo4jStorageProvider (live database)', () => {
  let db: Neo4jConnectionManager;
  let store: Neo4jStorageProvider;

  const count = async (query: string, params: Record<string, unknown>): Promise<number> => {
    const result = await db.executeQuery(`${query} AS n`, params);
    return Number(result.records[0]?.get('n'));
  };
  const liveVersions = (name: string) =>
    count('MATCH (e:Entity {name: $name}) WHERE e.validTo IS NULL RETURN count(e)', { name });
  const allVersions = (name: string) =>
    count('MATCH (e:Entity {name: $name}) RETURN count(e)', { name });
  const liveLinks = (from: string, to: string) =>
    count(
      `MATCH (a:Entity {name: $from})-[r:RELATES_TO]->(b:Entity {name: $to})
       WHERE r.validTo IS NULL AND a.validTo IS NULL AND b.validTo IS NULL RETURN count(r)`,
      { from, to }
    );
  const linkedPair = async (): Promise<[string, string]> => {
    const a = uniqueName('a');
    const b = uniqueName('b');
    await store.createEntities([
      { name: a, entityType: 'test', observations: ['a0'] },
      { name: b, entityType: 'test', observations: ['b0'] },
    ]);
    await store.createRelations([{ from: a, to: b, relationType: 'knows' }]);
    return [a, b];
  };

  // Again before each test, because some of them undo it
  beforeEach(stubSearchSettings);

  beforeAll(async () => {
    stubSearchSettings();
    db = connectLiveDatabase();
    await new Neo4jSchemaManager(db, liveDatabaseConfig()).initializeSchema(false);
    store = new Neo4jStorageProvider({ config: liveDatabaseConfig(), connectionManager: db });
  }, 60_000);

  afterAll(async () => {
    await db.executeQuery("MATCH (e:Entity) WHERE e.name STARTS WITH 'it-' DETACH DELETE e", {});
    await db.close();
    vi.unstubAllEnvs();
  });

  it('stores an entity and reads it back', async () => {
    const name = uniqueName('round-trip');
    await store.createEntities([
      { name, entityType: 'person', observations: ['one', 'two'], domain: 'work' },
    ]);

    expect(await store.getEntity(name)).toMatchObject({
      name,
      entityType: 'person',
      observations: ['one', 'two'],
      domain: 'work',
    });
  });

  it('adding an observation closes the old version and keeps the relationship', async () => {
    const [a, b] = await linkedPair();
    await store.addObservations([{ entityName: a, contents: ['a1'] }]);

    expect(await liveVersions(a)).toBe(1);
    expect(await allVersions(a)).toBe(2);
    expect(await liveLinks(a, b)).toBe(1);
    expect((await store.getEntity(a)).observations).toEqual(['a0', 'a1']);
    const history = await store.getEntityHistory(a);
    expect(history.map(v => v.observations)).toEqual([['a0'], ['a0', 'a1']]);
  });

  it.each([
    [
      'addObservations',
      (names: string[], i: number) =>
        store.addObservations(names.map(entityName => ({ entityName, contents: [`n${i}`] }))),
    ],
    [
      'addObservationsBatch',
      (names: string[], i: number) =>
        store.addObservationsBatch(
          names.map(entityName => ({ entityName, observations: [`n${i}`] }))
        ),
    ],
    [
      'updateEntitiesBatch',
      (names: string[], i: number) =>
        store.updateEntitiesBatch(names.map(name => ({ name, entityType: `t${i}` }))),
    ],
    [
      'createEntitiesBatch over existing names',
      (names: string[], i: number) =>
        store.createEntitiesBatch(
          names.map(name => ({ name, entityType: 'test', observations: [`n${i}`] }))
        ),
    ],
  ])('%s on both ends of a relationship never doubles it', async (_label, change) => {
    const [a, b] = await linkedPair();
    for (let i = 0; i < 6; i++) {
      await change([a, b], i);
    }

    expect(await allVersions(a)).toBe(7);
    expect(await liveVersions(a)).toBe(1);
    expect(await liveVersions(b)).toBe(1);
    expect(await liveLinks(a, b)).toBe(1);
  });

  it('every kind of write can run at once', async () => {
    const [a, b] = await linkedPair();
    await store.addObservations([a, b].map(entityName => ({ entityName, contents: ['drop'] })));
    const likes = { from: a, to: b, relationType: 'likes' };
    await store.createRelations([likes]);
    await Promise.all([
      store.addObservations([{ entityName: a, contents: ['p1'] }]),
      store.addObservationsBatch([{ entityName: b, observations: ['p2'] }]),
      store.updateEntitiesBatch([{ name: a, entityType: 'changed' }]),
      store.deleteObservations([{ entityName: a, observations: ['drop'] }]),
      store.updateRelation({ from: a, to: b, relationType: 'knows', strength: 0.7 }),
      store.deleteRelations([likes]),
      store.createRelationsBatch([{ from: b, to: a, relationType: 'back' }]),
      store.createEntitiesBatch([{ name: b, entityType: 'recreated' }]),
    ]);

    expect(await liveVersions(a)).toBe(1);
    expect(await liveVersions(b)).toBe(1);
    expect(await store.getEntity(a)).toMatchObject({
      entityType: 'changed',
      observations: ['a0', 'p1'],
    });
    expect((await store.getEntity(b)).observations).toEqual(['b0', 'drop', 'p2']);
    expect(await liveLinks(a, b)).toBe(1);
    expect(await liveLinks(b, a)).toBe(1);
    expect((await store.getRelation(a, b, 'knows'))?.strength).toBe(0.7);
  });

  it('serialises the first writes ever, before a lock node exists', async () => {
    await db.executeQuery('MATCH (l:GraphWriteLock) DELETE l', {});
    const name = uniqueName('first-write');
    await db.executeQuery(
      `CREATE (:Entity {id: $name, name: $name, entityType: 'test', observations: '[]', version: 1,
        createdAt: 1, validFrom: 1})`,
      { name }
    );
    const clients = Array.from(
      { length: 5 },
      () => new Neo4jStorageProvider({ config: liveDatabaseConfig() })
    );
    try {
      await Promise.all(
        clients.map((client, i) =>
          client.addObservations([{ entityName: name, contents: [`c${i}`] }])
        )
      );
    } finally {
      await Promise.all(clients.map(client => client.close()));
    }

    expect(await liveVersions(name)).toBe(1);
    expect((await store.getEntity(name)).observations).toHaveLength(5);
  }, 30_000);

  it('a batch blocked by a stalled client reports its items as failed', async () => {
    const [a, b] = await linkedPair();
    vi.stubEnv('NEO4J_TX_TIMEOUT_MS', '1000');
    const hurried = new Neo4jStorageProvider({
      config: liveDatabaseConfig(),
      connectionManager: db,
    });
    vi.unstubAllEnvs();
    const session = await db.getSession();
    const stalled = session.beginTransaction();
    try {
      await stalled.run('MATCH (l:GraphWriteLock) SET l.lockedAt = 0');
      const result = await hurried.createRelationsBatch([
        { from: a, to: b, relationType: 'likes' },
      ]);
      expect(result.successful).toEqual([]);
      expect(result.failed).toHaveLength(1);
    } finally {
      await stalled.rollback();
      await session.close();
    }
    expect(await store.getRelation(a, b, 'likes')).toBeNull();
  }, 20_000);

  it('a name repeated in one call ends with one live version', async () => {
    const name = uniqueName('repeated');
    await store.createEntities([
      { name, entityType: 'test', observations: ['one'] },
      { name, entityType: 'test', observations: ['two'] },
    ]);

    expect(await liveVersions(name)).toBe(1);
    expect((await store.getEntity(name)).observations).toEqual(['two']);
  });

  it('keeps createdAt fixed while version numbers rise', async () => {
    const name = uniqueName('created-at');
    await store.createEntities([{ name, entityType: 'test', observations: ['v1'] }]);
    const { createdAt } = await store.getEntity(name);
    await new Promise(resolve => setTimeout(resolve, 5));
    await store.addObservations([{ entityName: name, contents: ['v2'] }]);
    await store.addObservationsBatch([{ entityName: name, observations: ['v3'] }]);
    await store.deleteObservations([{ entityName: name, observations: ['v1'] }]);
    await store.updateEntitiesBatch([{ name, entityType: 'changed' }]);
    await store.createEntities([{ name, entityType: 'test', observations: ['v6'] }]);

    const history = await store.getEntityHistory(name);
    expect(history.map(v => v.version)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(history.map(v => v.createdAt)).toEqual(Array(6).fill(createdAt));
    expect(history.at(-1)?.validFrom).toBeGreaterThan(createdAt);
  });

  it('keeps history in order when another client has a fast clock', async () => {
    const name = uniqueName('clock');
    await store.createEntities([{ name, entityType: 'test', observations: ['x'] }]);
    await db.executeQuery('MATCH (e:Entity {name: $name}) SET e.validFrom = timestamp() + 5000', {
      name,
    });
    await store.addObservations([{ entityName: name, contents: ['y'] }]);
    await store.addObservations([{ entityName: name, contents: ['z'] }]);

    const history = await store.getEntityHistory(name);
    expect(history.map(v => v.observations.length)).toEqual([1, 2, 3]);
    expect(history.every(v => v.validTo == null || v.validTo > v.validFrom)).toBe(true);

    const [a, b] = await linkedPair();
    await db.executeQuery(
      'MATCH (:Entity {name: $a})-[r:RELATES_TO]->() SET r.validFrom = timestamp() + 5000',
      { a }
    );
    await store.updateRelation({ from: a, to: b, relationType: 'knows', strength: 1 });
    const versions = await store.getRelationHistory(a, b, 'knows');
    expect(versions).toHaveLength(2);
    expect(versions.at(-1)?.strength).toBe(1);
  });

  it('a write closes every live version of a name, not just one', async () => {
    const name = uniqueName('multi-live');
    await store.createEntities([{ name, entityType: 'test', observations: ['x'] }]);
    await db.executeQuery(
      `MATCH (e:Entity {name: $name}) CREATE (c:Entity)
       SET c = properties(e), c.id = 'copy-' + e.id, c.observations = '["x","only here"]',
         c.validFrom = e.validFrom - 1`,
      { name }
    );
    expect(await liveVersions(name)).toBe(2);

    await store.addObservations([{ entityName: name, contents: ['y'] }]);
    expect(await liveVersions(name)).toBe(1);
    expect((await store.getEntity(name)).observations).toEqual(['x', 'only here', 'y']);
  });

  it('merges several live versions even when the write adds nothing new', async () => {
    const name = uniqueName('multi-live-same');
    await store.createEntities([{ name, entityType: 'test', observations: ['x'] }]);
    await db.executeQuery(
      `MATCH (e:Entity {name: $name}) CREATE (c:Entity)
       SET c = properties(e), c.id = 'copy-' + e.id, c.observations = '["only here"]',
         c.validFrom = e.validFrom - 1`,
      { name }
    );
    await store.addObservations([{ entityName: name, contents: ['only here'] }]);

    expect(await liveVersions(name)).toBe(1);
    expect((await store.getEntity(name)).observations.toSorted()).toEqual(['only here', 'x']);
  });

  it('other clients can write while an embedding is generated', async () => {
    const [a] = await linkedPair();
    const name = uniqueName('slow-embedding');
    const embedding = new Neo4jStorageProvider({
      config: liveDatabaseConfig(),
      connectionManager: db,
    });
    Object.assign(embedding, {
      embeddingService: {
        generateEmbedding: async () => {
          await store.addObservations([{ entityName: a, contents: ['meanwhile'] }]);
          return Array.from({ length: liveDatabaseConfig().vectorDimensions }, () => 0.1);
        },
      },
    });
    await embedding.createEntities([{ name, entityType: 'test', observations: ['x'] }]);

    expect((await store.getEntity(a)).observations).toContain('meanwhile');
    expect(await store.getEntityEmbedding(name)).not.toBeNull();
  });

  it('parallel writers to one entity lose nothing', async () => {
    const name = uniqueName('parallel');
    await store.createEntities([{ name, entityType: 'test', observations: [] }]);
    const notes = Array.from({ length: 8 }, (_, i) => `note-${i}`);
    await Promise.all(
      notes.map(note => store.addObservations([{ entityName: name, contents: [note] }]))
    );

    expect(await liveVersions(name)).toBe(1);
    expect((await store.getEntity(name)).observations.toSorted()).toEqual(notes);
  });

  it('parallel writers to both ends of a relationship keep it', async () => {
    const [a, b] = await linkedPair();
    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        store.addObservations([{ entityName: i % 2 ? a : b, contents: [`note-${i}`] }])
      )
    );

    expect(await liveVersions(a)).toBe(1);
    expect(await liveVersions(b)).toBe(1);
    expect(await liveLinks(a, b)).toBe(1);
    expect((await store.getEntity(a)).observations).toHaveLength(6);
    expect((await store.getEntity(b)).observations).toHaveLength(6);
  });

  it('parallel creates of one new name leave one live version', async () => {
    const name = uniqueName('create-race');
    await Promise.all(
      Array.from({ length: 6 }, () =>
        store.createEntitiesBatch([{ name, entityType: 'test', observations: ['same'] }])
      )
    );

    expect(await liveVersions(name)).toBe(1);
  });

  it.each([
    ['createRelations', (r: Relation) => store.createRelations([r])],
    ['createRelationsBatch', (r: Relation) => store.createRelationsBatch([r])],
  ])('%s links only the current versions', async (_label, create) => {
    const [a, b] = await linkedPair();
    for (let i = 0; i < 3; i++) {
      await store.addObservations([a, b].map(entityName => ({ entityName, contents: [`v${i}`] })));
    }
    await create({ from: a, to: b, relationType: 'likes' });

    const links =
      'MATCH (:Entity {name: $a})-[r:RELATES_TO {relationType: $t}]->() RETURN count(r)';
    expect(await count(links, { a, t: 'likes' })).toBe(1);
    await store.updateRelation({ from: a, to: b, relationType: 'likes', strength: 0 });
    expect(await count(links, { a, t: 'likes' })).toBe(2);
    expect((await store.getRelation(a, b, 'likes'))?.strength).toBe(0);
  });

  it('creating an existing entity again keeps what the call leaves out', async () => {
    const name = uniqueName('re-create');
    await store.createEntities([
      { name, entityType: 'test', observations: ['keep me'], domain: 'work' },
    ]);
    await store.createEntities([{ name, entityType: 'renamed', observations: [] }]);

    expect(await store.getEntity(name)).toMatchObject({
      entityType: 'renamed',
      observations: ['keep me'],
      domain: 'work',
    });
  });

  it('deleting an observation keeps the others and the relationship', async () => {
    const [a, b] = await linkedPair();
    await store.addObservations([{ entityName: a, contents: ['a1', 'a2'] }]);
    await store.deleteObservations([{ entityName: a, observations: ['a1'] }]);

    expect((await store.getEntity(a)).observations).toEqual(['a0', 'a2']);
    expect(await liveLinks(a, b)).toBe(1);
  });

  it('updating a relationship keeps one live version and its history', async () => {
    const [a, b] = await linkedPair();
    await store.updateRelation({ from: a, to: b, relationType: 'knows', strength: 0.4 });

    expect(await liveLinks(a, b)).toBe(1);
    expect((await store.getRelation(a, b, 'knows'))?.strength).toBe(0.4);
    const cleared = { from: a, to: b, relationType: 'knows', strength: null };
    await store.updateRelation(cleared as unknown as Relation);
    expect((await store.getRelation(a, b, 'knows'))?.strength).toBeFalsy();
    expect(await store.getRelationHistory(a, b, 'knows')).toHaveLength(3);
  });

  it('shows the graph as it was at an earlier time', async () => {
    const name = uniqueName('time');
    await store.createEntities([{ name, entityType: 'test', observations: ['before'] }]);
    await new Promise(resolve => setTimeout(resolve, 20));
    const then = Date.now();
    await new Promise(resolve => setTimeout(resolve, 20));
    await store.addObservations([{ entityName: name, contents: ['after'] }]);

    const past = (await store.getGraphAtTime(then)).entities.find(e => e.name === name);
    expect(past?.observations).toEqual(['before']);
  });

  it('finds an entity by the text of an observation', async () => {
    const name = uniqueName('search');
    const token = uniqueName('needle');
    await store.createEntities([{ name, entityType: 'test', observations: [`has ${token}`] }]);

    expect((await store.searchNodes(token)).entities.map(e => e.name)).toEqual([name]);
  });

  it.each([
    ['an unmatched bracket', 'f(x', 'calls f(x) twice'],
    ['a dot', 'v1.2', 'runs v1.2 now'],
    ['a question mark', 'why?', 'asks why? often'],
    ['a pattern', '.*', 'the glob .* here'],
    ['alternatives', 'a|b', 'either a|b here'],
    ['a backslash', String.raw`C:\temp`, String.raw`in C:\temp today`],
    ['quotation marks', 'say "hi"', 'they say "hi" back'],
    ['a line break', 'one\ntwo', 'one\ntwo'],
    ['another letter case', 'NEEDLE', 'a needle here'],
    ['accented letters', 'ÉCOLE', 'une école ici'],
    ['Cyrillic letters', 'москва', 'город МОСКВА'],
    ['Greek letters', 'ΟΔΟΣ', 'η οδος εδώ'],
  ])('search treats the query as plain text: %s', async (_label, query, observation) => {
    const [match, decoy] = [uniqueName('match'), uniqueName('decoy')];
    const domain = uniqueName('domain');
    await store.createEntities([
      { name: match, entityType: 'test', observations: [observation], domain },
      { name: decoy, entityType: 'test', observations: ['v1x2 wh a b'], domain },
    ]);

    // The tool, the storage fallback without a query vector, and the manager's.
    const manager = new KnowledgeGraphManager({ storageProvider: store });
    for (const result of [
      await store.searchNodes(query, { domain }),
      await store.semanticSearch(query, { domain, useCache: false }),
      await manager.search(query, { domain, semanticSearch: true }),
    ]) {
      expect(result.entities.map(e => e.name)).toEqual([match]);
    }
  });

  it('search treats the query as plain text in names and types too', async () => {
    const name = `${uniqueName('name')} (draft`;
    const entityType = `${uniqueName('type')}+É`;
    await store.createEntities([{ name, entityType, observations: [] }]);

    expect((await store.searchNodes(name.toUpperCase())).entities.map(e => e.name)).toEqual([name]);
    expect((await store.searchNodes(entityType.toLowerCase())).entities.map(e => e.name)).toEqual([
      name,
    ]);
  });

  // Early versions and imports stored observations as a native list, not as JSON text.
  it.each([
    ['with an id', true],
    ['from before versioning, without an id', false],
  ])('finds and updates an entity whose observations are a list, %s', async (_label, hasId) => {
    const [name, token] = [uniqueName('list'), uniqueName('needle')];
    const observations = ['plain', String.raw`${token} f(x) "quoted" C:\temp`, 'one\ntwo'];
    await db.executeQuery(
      `CREATE (e:Entity {name: $name, entityType: 'test', domain: $name, observations: $observations,
        version: 1, createdAt: 1, updatedAt: 1, validFrom: 1})
       SET e.id = $id`,
      { name, observations, id: hasId ? name : null }
    );
    const found = async (query: string) =>
      (await store.searchNodes(query, { domain: name })).entities.map(e => e.observations);

    for (const query of [
      token.toUpperCase(),
      'f(x)',
      '"quoted"',
      String.raw`C:\temp`,
      'one\ntwo',
    ]) {
      expect(await found(query)).toEqual([observations]);
    }
    expect(await found('f.x')).toEqual([]);
    expect(await found('absent')).toEqual([]);

    await store.addObservations([{ entityName: name, contents: ['added'] }]);
    expect(await found(token)).toEqual([[...observations, 'added']]);
    expect(
      await count(
        `MATCH (e:Entity {name: $name})
         WHERE e.validTo IS NULL AND e.observations IS :: STRING NOT NULL RETURN count(e)`,
        { name }
      )
    ).toBe(1);
  });

  it('search works beside an entity that has no observations property', async () => {
    const name = uniqueName('bare');
    await db.executeQuery('CREATE (:Entity {name: $name, entityType: "test"})', { name });

    expect((await store.searchNodes(name)).entities.map(e => e.observations)).toEqual([[]]);
    expect((await store.searchNodes(uniqueName('absent'))).entities).toEqual([]);
  });

  it('a basic search keeps to the limit and the entity types', async () => {
    const token = uniqueName('basic');
    const note = (suffix: string, entityType: string) => ({
      name: `${token}-${suffix}`,
      entityType,
      observations: [],
    });
    await store.createEntities([note('a', 'note'), note('b', 'note'), note('c', 'person')]);
    const manager = new KnowledgeGraphManager({ storageProvider: store });

    expect((await manager.search(token, { limit: 2 })).entities).toHaveLength(2);
    expect(
      (await manager.search(token, { entityTypes: ['person'] })).entities.map(e => e.name)
    ).toEqual([`${token}-c`]);
  });

  it('create_entities_batch warns about a large entity, whether or not the call supplies its text', async () => {
    const name = uniqueName('large');
    const manager = new KnowledgeGraphManager({ storageProvider: store });
    const warned = async (observations: string[]) => {
      const entities = [{ name, entityType: 'test', observations }];
      const response = await handleCreateEntitiesBatch({ entities }, manager);
      const { warnings = [] } = JSON.parse(response.content[0].text);
      return warnings.map((warning: { name: string }) => warning.name);
    };

    expect(await warned(['z'.repeat(80_000)])).toEqual([name]);
    // The second call keeps the stored observations.
    expect(await warned([])).toEqual([name]);
    expect(await warned(['short'])).toEqual([]);
  });

  it('the vector store returns nothing, not other entities, when nothing is similar', async () => {
    const domain = uniqueName('unembedded');
    await store.createEntities([
      { name: uniqueName('test'), entityType: 'test', observations: ['a test'], domain },
    ]);
    const dimensions = liveDatabaseConfig().vectorDimensions;
    const vectors = new Neo4jVectorStore({ connectionManager: db, dimensions });
    await vectors.initialize();
    const query = Array.from({ length: dimensions }, () => 1);

    expect(await vectors.search(query, { domain })).toEqual([]);
    await expect(vectors.search(query.map(() => 0))).rejects.toThrow('Invalid query vector');
  });

  it('semantic search finds an entity by its text when the vector query fails', async () => {
    const [name, domain] = [uniqueName('fallback'), uniqueName('domain')];
    await store.createEntities([{ name, entityType: 'test', observations: [], domain }]);

    // The index refuses a vector of the wrong size.
    const result = await store.semanticSearch(name, { queryVector: [1, 2, 3], domain });
    expect(result.entities.map(e => e.name)).toEqual([name]);
  });

  it('finds the nearest embedding and refuses one of the wrong size', async () => {
    const [near, far] = [uniqueName('near'), uniqueName('far')];
    const size = liveDatabaseConfig().vectorDimensions;
    const axis = (n: number) => Array.from({ length: size }, (_, i) => (i === n ? 1 : 0));
    const embedding = (vector: number[]) => ({ vector, model: 'test', lastUpdated: Date.now() });
    await store.createEntities([
      { name: near, entityType: 'test', observations: ['n'] },
      { name: far, entityType: 'test', observations: ['f'] },
    ]);
    await store.updateEntityEmbedding(near, embedding(axis(size - 1)));
    await store.updateEntityEmbedding(far, embedding(axis(size - 2)));

    await expect
      .poll(async () => (await store.findSimilarEntities(axis(size - 1), 1))[0]?.name, {
        timeout: 15_000,
      })
      .toBe(near);
    await expect(store.updateEntityEmbedding(near, embedding([1, 2, 3]))).rejects.toThrow(
      /dimension/i
    );
  }, 30_000);

  describe('vector search with filters and past versions', () => {
    const size = liveDatabaseEnabled ? liveDatabaseConfig().vectorDimensions : 0;
    const wave = (step: number) => Array.from({ length: size }, (_, i) => Math.cos(i * step));
    const [toward, away] = [wave(0.7), wave(1.9)];
    /** A vector at about this cosine to `toward`, and not of unit length. */
    const at = (cosine: number) =>
      toward.map((x, i) => 3 * (cosine * x + Math.sqrt(1 - cosine ** 2) * (away[i] ?? 0)));
    const add = (
      rows: { name: string; cosine: number; type?: string; domain?: string; closed?: number }[]
    ) =>
      db.executeQuery(
        `UNWIND $rows AS row
         CREATE (e:Entity {id: randomUUID(), name: row.name, entityType: row.type,
           domain: row.domain, observations: '[]', version: 1, createdAt: 1, updatedAt: 1,
           validFrom: 1, validTo: row.closed, embedding: row.embedding})`,
        {
          rows: rows.map(({ name, cosine, type = 'note', domain = null, closed = null }) => ({
            name,
            type,
            domain,
            closed,
            embedding: at(cosine),
          })),
        }
      );
    const search = async (options: Record<string, unknown>) =>
      (
        await store.semanticSearch('q', {
          queryVector: toward,
          enableHybridRetrieval: false,
          useCache: false,
          ...options,
        })
      ).entities.map(e => e.name);

    const tag = uniqueName('nearest');
    const [domain, other] = [`${tag}-domain`, `${tag}-other`];
    const [type, rareType] = [`${tag}-type`, `${tag}-rare`];
    const names = ['a', 'b', 'c', 'd'].map(suffix => `${tag}-${suffix}`);
    const [a, b, c, d] = names;

    beforeAll(async () => {
      await add([
        // 150 nearer entities, more than the first index query of a filtered search.
        ...Array.from({ length: 150 }, (_, i) => ({
          name: `${tag}-near-${i}`,
          cosine: 0.85 + i / 3000,
          domain: other,
        })),
        { name: `${tag}-other-type`, cosine: 0.8, domain: other, type },
        { name: a, cosine: 0.4, domain, type },
        { name: b, cosine: 0.3, domain, type: rareType },
        { name: c, cosine: 0.2, domain, type },
        { name: d, cosine: 0.1, type: rareType },
        // Past versions of `c`, which a search must neither return nor count.
        ...Array.from({ length: 20 }, (_, i) => ({
          name: c,
          cosine: 0.7,
          domain,
          type,
          closed: i + 2,
        })),
        { name: `${tag}-gone`, cosine: 0.75, domain, type, closed: 2 },
      ]);
    });

    it.each([
      ['a small domain far down the ranking', { domain }, [a, b, c]],
      ['a limit', { domain, limit: 2 }, [a, b]],
      ['entity types', { entityTypes: [rareType] }, [b, d]],
      ['several entity types', { entityTypes: [rareType, 'absent'], limit: 1 }, [b]],
      ['a domain and entity types', { domain, entityTypes: [type] }, [a, c]],
      ['no domain, and entity types', { includeNullDomain: true, entityTypes: [rareType] }, [d]],
      ['a minimum similarity', { domain, minSimilarity: 0.62 }, [a, b]],
      ['a filter that nothing matches', { domain, entityTypes: ['absent'] }, []],
    ])('returns every match, best first, for %s', async (_label, options, expected) => {
      expect(await search(options)).toEqual(expected);
      // The hybrid score can change the order, never the set.
      const hybrid = await search({ ...options, enableHybridRetrieval: true });
      expect(hybrid.toSorted()).toEqual([...expected].toSorted());
    });

    /** Runs the search with some of its queries changed on their way to the database. */
    const nearest = async (
      query: Partial<NearestEntitiesQuery>,
      change: (cypher: string) => string = cypher => cypher
    ) => {
      const session = await db.getSession();
      const run = (cypher: string, ...rest: unknown[]) =>
        session.run(change(cypher), ...(rest as []));
      try {
        const indexName = liveDatabaseConfig().vectorIndexName;
        const { found, complete } = await findNearestEntities(
          { run } as never,
          { vector: toward, limit: 10, indexName, ...query },
          30_000
        );
        return { complete, found: found.map(e => ({ ...e, name: e.properties['name'] })) };
      } finally {
        await session.close();
      }
    };
    /** As on a graph with more than 10,000 matching entities. */
    const manyMatches = (cypher: string) =>
      cypher.replace('RETURN count(node) AS matches', 'RETURN 10001 AS matches LIMIT 1');
    /** As on a Neo4j before 5.18. */
    const noSimilarity = (cypher: string) =>
      cypher.replaceAll('vector.similarity.', 'vector.no_such_function.');

    it.each([
      ['no filter', {}],
      ['a domain', { domain }],
      ['entity types and a minimum', { entityTypes: [type, rareType], minSimilarity: 0.62 }],
    ])(
      'the index gives what comparing gives, with the same scores: %s',
      async (_label, filter) => {
        const compared = await nearest(filter);
        expect(compared.complete).toBe(true);
        expect(compared.found.length).toBeGreaterThan(0);
        expect(compared.found.every(e => e.properties['embedding'] === null)).toBe(true);
        const all = await nearest({ ...filter, limit: 1000 });
        const exact = new Map(all.found.map(e => [e.name, e.score]));

        // The index takes in new embeddings a moment after the write.
        const onlyIndex = (cypher: string) => noSimilarity(manyMatches(cypher));
        await expect
          .poll(async () => (await nearest(filter, onlyIndex)).found.length, { timeout: 15_000 })
          .toBe(compared.found.length);
        for (const [change, isComplete] of [
          [manyMatches, true],
          [noSimilarity, false],
        ] as const) {
          const { found, complete } = await nearest(filter, change);
          expect(complete).toBe(isComplete);
          expect(found).toHaveLength(compared.found.length);
          // The index rounds its vectors, so its scores differ a little.
          const differences = found.map(e => Math.abs(e.score - (exact.get(e.name) ?? 9)));
          expect(Math.max(...differences)).toBeLessThan(0.02);
        }
      },
      30_000
    );

    it('an entity that waits for its embedding is found by its last one', async () => {
      const [changed, second, fresh] = ['changed', 'second', 'fresh'].map(uniqueName);
      const [before, after] = [uniqueName('before'), uniqueName('after')];
      await store.createEntities(
        [changed, second, fresh].map(name => ({
          name,
          entityType: 'note',
          observations: ['old'],
          domain: before,
        }))
      );
      const embed = (name: string, cosine: number) =>
        store.updateEntityEmbedding(name, {
          vector: at(cosine),
          model: 'test',
          lastUpdated: Date.now(),
        });
      await embed(changed, 0.99);
      await embed(second, 0.4);
      // Its next version gets an embedding, and the two after that wait for one.
      await store.addObservations([{ entityName: changed, contents: ['new'] }]);
      await embed(changed, 0.6);
      await store.addObservations([{ entityName: changed, contents: ['newer'] }]);
      await store.addObservations([{ entityName: changed, contents: ['newest'] }]);
      expect(await store.getEntityEmbedding(changed)).toBeNull();

      const found = async (change?: (cypher: string) => string) =>
        (await nearest({ domain: before }, change)).found.map(e => [e.name, e.score.toFixed(1)]);
      const expected = [
        [changed, '0.8'],
        [second, '0.7'],
      ];
      expect(await found()).toEqual(expected);
      await expect.poll(() => found(manyMatches), { timeout: 15_000 }).toEqual(expected);
      // The index fills a limit of one with the weaker entity. It is displaced, and not by
      // a comparison with every match, which cannot work here.
      const first = await nearest({ domain: before, limit: 1 }, cypher =>
        cypher.includes(' AND node.embedding IS NULL\n')
          ? cypher
          : noSimilarity(manyMatches(cypher))
      );
      expect(first.found.map(e => e.name)).toEqual([changed]);
      expect(first.complete).toBe(true);
      const { entities } = await store.semanticSearch('q', {
        queryVector: toward,
        domain: before,
        limit: 1,
      });
      expect(entities.map(e => e.observations)).toEqual([['old', 'new', 'newer', 'newest']]);

      // Its live version decides which filters it passes.
      await store.updateEntitiesBatch([{ name: changed, domain: after }]);
      expect(await search({ domain: before })).toEqual([second]);
      expect(await search({ domain: after })).toEqual([changed]);
      await store.deleteEntities([changed]);
      expect(await search({ domain: after })).toEqual([]);
    }, 30_000);

    it('an empty result is kept, and not replaced by a search by text', async () => {
      const options = { queryVector: toward, domain, minSimilarity: 0.99 };
      const byText = vi.spyOn(store, 'searchNodes');
      const inDatabase = vi.spyOn(db, 'getSession');
      expect((await store.semanticSearch(tag, options)).entities).toEqual([]);
      const sessions = inDatabase.mock.calls.length;
      expect((await store.semanticSearch(tag, options)).entities).toEqual([]);
      expect(inDatabase.mock.calls.length).toBe(sessions);
      expect(byText).not.toHaveBeenCalled();
      byText.mockRestore();
      inDatabase.mockRestore();
    });

    it('skips embeddings the similarity functions refuse', async () => {
      const [good, zero, short] = ['good', 'zero', 'short'].map(uniqueName);
      const odd = uniqueName('odd');
      await add([good, zero, short].map(name => ({ name, cosine: 0.5, domain: odd })));
      await db.executeQuery('MATCH (e:Entity {name: $zero}) SET e.embedding = $vector', {
        zero,
        vector: toward.map(() => 0),
      });
      await db.executeQuery('MATCH (e:Entity {name: $short}) SET e.embedding = [1.0]', { short });

      expect(await search({ domain: odd })).toEqual([good]);
      // By comparing: a failed comparison would leave this to the index, incomplete.
      const { found, complete } = await nearest({ domain: odd });
      expect(found.map(e => e.name)).toEqual([good]);
      expect(complete).toBe(true);
    });

    it('returns a name with several live versions once, as the version that matched', async () => {
      const [twice, twiceDomain] = [uniqueName('twice'), uniqueName('domain')];
      await add([
        // The weaker first, so that the order of creation gives the wrong answer
        { name: twice, cosine: 0.4, domain: twiceDomain, type: 'second' },
        { name: twice, cosine: 0.5, domain: twiceDomain, type: 'first' },
        { name: `${twice}-z`, cosine: 0.3, domain: twiceDomain },
      ]);

      expect(await search({ domain: twiceDomain, limit: 2 })).toEqual([twice, `${twice}-z`]);
      const best = await nearest({ domain: twiceDomain, limit: 1 });
      expect(best.found[0]?.properties['entityType']).toBe('first');
      const { entities } = await store.semanticSearch('q', {
        queryVector: toward,
        domain: twiceDomain,
        entityTypes: ['second'],
      });
      expect(entities.map(e => e.entityType)).toEqual(['second']);
      const byText = await store.searchNodes(twice, { domain: twiceDomain, limit: 2 });
      expect(byText.entities.map(e => e.name).toSorted()).toEqual([twice, `${twice}-z`]);
    });

    it('of live versions with the same score, the newest is returned', async () => {
      const [equal, equalDomain] = [uniqueName('equal'), uniqueName('equal')];
      const embedding = { vector: at(0.5), model: 'test', lastUpdated: Date.now() };
      // Not in the order of their age, and all with the same embedding
      await db.executeQuery(
        `UNWIND [2, 3, 1] AS age
         CREATE (:Entity {id: randomUUID(), name: $equal, entityType: toString(age),
           domain: $equalDomain, observations: '[]', validFrom: age})`,
        { equal, equalDomain }
      );
      await store.updateEntityEmbedding(equal, embedding);

      const { found } = await nearest({ domain: equalDomain });
      expect(found.map(e => e.properties['entityType'])).toEqual(['3']);
    });

    it('a search by text returns the newest live version that matches, once', async () => {
      const shared = uniqueName('by-text');
      const [repeated, single] = [`${shared}-a`, `${shared}-b`];
      await db.executeQuery(
        `UNWIND [[$repeated, 1, 'old'], [$repeated, 3, 'new'], [$repeated, 2, 'middle'],
                 [$single, 1, 'only']] AS row
         CREATE (:Entity {id: randomUUID(), name: row[0], entityType: row[2],
           observations: '["repeated text"]', validFrom: row[1]})`,
        { repeated, single }
      );
      const found = async (query: string, limit: number) =>
        (await store.searchNodes(query, { limit })).entities.map(
          e => [e.name, e.entityType] as const
        );

      expect((await found(shared, 2)).toSorted()).toEqual(
        [
          [repeated, 'new'],
          [single, 'only'],
        ].toSorted()
      );
      expect(await found('repeated text', 1)).toHaveLength(1);
      expect(await found(repeated, 0)).toEqual([]);

      // The newest version of a name counts, however many other matches lie before it.
      const broad = uniqueName('broad');
      await db.executeQuery(
        `UNWIND range(1, 2) AS age UNWIND range(1, 1500) AS i
         CREATE (:Entity {id: randomUUID(), name: $broad + i, entityType: $broad + '-' + age,
           observations: '[]', validFrom: age})`,
        { broad }
      );
      const newest = await found(broad, 100);
      expect(newest).toHaveLength(100);
      expect(new Set(newest.map(([, version]) => version))).toEqual(new Set([`${broad}-2`]));
    });

    it('a search by text applies its filters to each live version', async () => {
      const [name, first] = [uniqueName('types'), uniqueName('domain')];
      await db.executeQuery(
        `UNWIND [['old', 1, $first], ['new', 2, null]] AS row
         CREATE (:Entity {id: randomUUID(), name: $name, entityType: row[0], domain: row[2],
           observations: '[]', validFrom: row[1]})`,
        { name, first }
      );
      const types = async (options: Record<string, unknown>) =>
        (await store.searchNodes(name, options)).entities.map(e => e.entityType);

      expect(await types({ entityTypes: ['old'] })).toEqual(['old']);
      expect(await types({ domain: first })).toEqual(['old']);
      expect(await types({ includeNullDomain: true })).toEqual(['new']);
      expect(await types({})).toEqual(['new']);
    });

    it('a search by text finds an entity that another client changes meanwhile', async () => {
      const name = uniqueName('meanwhile');
      await store.createEntities([{ name, entityType: 'test', observations: ['before'] }]);
      const ask = async () => (await store.searchNodes(name, { entityTypes: ['test'] })).entities;
      /** As if the change took effect just before the query reads what it has found. */
      const searchDuring = async (change: string) => {
        const { executeQuery } = db;
        const during = vi.spyOn(db, 'executeQuery').mockImplementationOnce((cypher, parameters) => {
          const last = 'MATCH (e:Entity) WHERE elementId(e) = newest[1]';
          expect(cypher).toContain(last);
          const changed = `CALL (newest) { MATCH (old) WHERE elementId(old) = newest[1] ${change} }`;
          return executeQuery.call(db, cypher.replace(last, `${changed} ${last}`), parameters);
        });
        try {
          return await ask();
        } finally {
          during.mockRestore();
        }
      };

      expect(
        await searchDuring(`SET old.validTo = 9000000000000
          CREATE (:Entity {id: randomUUID(), name: old.name, entityType: 'test',
            observations: '["after"]'})`)
      ).toMatchObject([{ name, observations: ['before'], validTo: null }]);
      expect(await ask()).toMatchObject([{ name, observations: ['after'] }]);
      // As a write does to one without an id: it then has to match the filters still.
      expect(await searchDuring("SET old.entityType = 'other'")).toEqual([]);
    });

    it('10,001 live versions of 10,000 names: every name, and little memory', async () => {
      const [many, prefix] = [uniqueName('many'), uniqueName('many')];
      const statements: string[] = [];
      try {
        // The first name has two live versions, both among the best.
        await db.executeQuery(
          `UNWIND range(0, 10000) AS i
           CREATE (:Entity {id: randomUUID(), name: $prefix + toString(CASE i WHEN 0 THEN 1 ELSE i END),
             entityType: 'note', domain: $many, observations: '[]', validFrom: 1,
             embedding: CASE WHEN i < 2 THEN $best ELSE $rest END})`,
          { many, prefix, best: at(0.9), rest: at(0.5) }
        );
        const { found, complete } = await nearest({ domain: many, limit: 10_000 }, cypher => {
          statements.push(cypher);
          return cypher;
        });
        expect(new Set(found.map(e => e.name)).size).toBe(10_000);
        expect(complete).toBe(true);

        // Each embedding has 12 KB. A sort that keeps them takes more than 100 MB.
        const compare = statements.findLast(text => text.includes('vector.similarity'));
        const profiled = await db.executeQuery(`PROFILE ${compare}`, {
          domain: many,
          embedding: toward,
          minScore: 0,
          dimensions: neo4j.int(size),
          limit: neo4j.int(10),
        });
        const plan = profiled.summary.profile as { arguments?: Record<string, unknown> } | false;
        const memory = Number(plan && plan.arguments?.['GlobalMemory']);
        expect(memory).toBeGreaterThan(0);
        expect(memory).toBeLessThan(10_000_000);
      } finally {
        await db.executeQuery('MATCH (e:Entity {domain: $many}) DELETE e', { many });
      }
    }, 120_000);

    it('uses only entities from an index that holds other nodes too', async () => {
      const [index, label] = ['it_other_index', 'ItOther'];
      try {
        await db.executeQuery(`CREATE (:${label} {name: 'it-stranger', embedding: $toward})`, {
          toward,
        });
        await db.executeQuery(
          `CREATE VECTOR INDEX ${index} FOR (n:${label}) ON (n.embedding) OPTIONS { indexConfig: {
            \`vector.dimensions\`: ${size}, \`vector.similarity_function\`: 'cosine' } }`,
          {}
        );
        const candidates = async () => {
          const { records } = await db.executeQuery(
            'CALL db.index.vector.queryNodes($index, 5, $toward) YIELD node RETURN node',
            { index, toward }
          );
          return records.length;
        };
        await expect.poll(candidates, { timeout: 15_000 }).toBe(1);
        // It offers nothing else, and nothing can be compared here: so there is no answer.
        await expect(
          nearest({ indexName: index }, cypher => noSimilarity(manyMatches(cypher)))
        ).rejects.toMatchObject({ code: 'NoAnswer' });
      } finally {
        await db.executeQuery(`DROP INDEX ${index} IF EXISTS`, {});
        await db.executeQuery(`MATCH (n:${label}) DELETE n`, {});
      }
    }, 30_000);

    it('entities without an embedding are found by text, and then by their embedding', async () => {
      const [widget, far] = [uniqueName('widget'), uniqueName('far')];
      const shop = uniqueName('shop');
      const hub = new Neo4jStorageProvider({ config: liveDatabaseConfig(), connectionManager: db });
      const embedding = (cosine: number) => ({
        vector: at(cosine),
        model: 'test',
        lastUpdated: Date.now(),
      });
      const found = async (query: string, minSimilarity = 0) =>
        (
          await store.semanticSearch(query, { queryVector: toward, domain: shop, minSimilarity })
        ).entities.map(e => e.name);
      await store.createEntities(
        [widget, far].map(name => ({
          name,
          entityType: 'note',
          observations: ['blue'],
          domain: shop,
        }))
      );

      expect(await found('widget')).toEqual([widget]);
      // Another client makes the first embedding. This one compares it from then on, and
      // finds nothing near, which it does not keep while the other entity has none.
      await hub.updateEntityEmbedding(far, embedding(-0.5));
      expect(await found('widget')).toEqual([far]);
      expect(await found('blue', 0.9)).toEqual([]);
      await hub.updateEntityEmbedding(widget, embedding(0.85));
      expect(await found('blue', 0.9)).toEqual([widget]);
    });

    it('leaves out what a write deletes or replaces during the search', async () => {
      const [gone, moved, kept] = ['gone', 'moved', 'kept'].map(uniqueName);
      const busy = uniqueName('busy');
      const writer = new Neo4jStorageProvider({
        config: liveDatabaseConfig(),
        connectionManager: db,
      });
      await add(
        [gone, moved, kept].map((name, i) => ({ name, cosine: 0.9 - i / 10, domain: busy }))
      );
      await store.createRelations([{ from: gone, to: kept, relationType: 'knows' }]);
      const options = { queryVector: toward, domain: busy };
      const openNodes = vi.spyOn(store, 'openNodes').mockImplementationOnce(async opened => {
        const graph = await writer.openNodes(opened);
        await writer.deleteEntities([gone]);
        await writer.updateEntitiesBatch([{ name: moved, domain: `${busy}-2` }]);
        return graph;
      });

      const { entities, relations } = await store.semanticSearch('q', options);
      expect(entities.map(e => e.name)).toEqual([kept]);
      expect(relations).toEqual([]);
      expect((await store.semanticSearch('q', options)).entities.map(e => e.name)).toEqual([kept]);
      // Asked again, because the first result was not kept
      expect(openNodes).toHaveBeenCalledTimes(2);
      openNodes.mockRestore();
    });

    it('an unfiltered search is not crowded out by past versions', async () => {
      const [edited, second] = [uniqueName('edited'), uniqueName('second')];
      await add([
        { name: edited, cosine: 0.99 },
        { name: second, cosine: 0.95 },
        ...Array.from({ length: 30 }, (_, i) => ({
          name: edited,
          cosine: 0.999 - i / 10_000,
          closed: i + 2,
        })),
      ]);

      await expect.poll(() => search({ limit: 2 }), { timeout: 15_000 }).toEqual([edited, second]);
    }, 30_000);

    it('a filter and a limit above the reranker cap both hold through the manager', async () => {
      const manager = new KnowledgeGraphManager({
        storageProvider: store,
        embeddingJobManager: {
          embeddingService: { generateEmbedding: async () => toward },
        } as never,
        // Scores only the first two candidates, and prefers the second.
        reranker: { enabled: true, topK: 1, topN: 2, rerank: async () => [1, 0] } as never,
      });
      const found = async (limit?: number) =>
        (
          await manager.search('q', { semanticSearch: true, hybridSearch: false, domain, limit })
        ).entities.map(e => e.name);

      expect(await found(3)).toEqual([b, a, c]);
      expect(await found()).toEqual([b]);
    });
  });

  it('deleting an entity hides it and its relationships', async () => {
    const [a, b] = await linkedPair();
    await store.deleteEntities([a]);

    expect(await store.getEntity(a)).toBeNull();
    expect(await liveLinks(a, b)).toBe(0);
    expect(await store.getEntity(b)).not.toBeNull();
  });

  it('saveGraph replaces the data and keeps the lock node', async () => {
    const [old, fresh] = [uniqueName('old'), uniqueName('fresh')];
    await store.createEntities([{ name: old, entityType: 'test', observations: [] }]);
    await store.saveGraph({
      entities: [{ name: fresh, entityType: 'test', observations: ['f'] }],
      relations: [],
    });

    expect(await store.getEntity(old)).toBeNull();
    expect((await store.getEntity(fresh)).observations).toEqual(['f']);
    expect(await count('MATCH (l:GraphWriteLock) RETURN count(l)', {})).toBeGreaterThan(0);
  });

  it('repair removes copied relationships and extra live versions', async () => {
    const [a, b] = await linkedPair();
    await db.executeQuery(
      `MATCH (x:Entity {name: $a})-[r:RELATES_TO]->(y:Entity {name: $b})
       UNWIND range(1, 40) AS i CREATE (x)-[c:RELATES_TO]->(y) SET c = properties(r)`,
      { a, b }
    );
    await db.executeQuery(
      `MATCH (e:Entity {name: $a}) CREATE (c:Entity) SET c = properties(e), c.id = 'copy-' + e.id`,
      { a }
    );
    const options = { batchSize: 10, json: false, passes: 3 };
    const session = await db.getSession();
    try {
      await runRepair(session, { ...options, apply: true });
      const after = await runRepair(session, { ...options, apply: false });
      expect(after.totalAffected).toBe(0);
    } finally {
      await session.close();
    }

    expect(await liveVersions(a)).toBe(1);
    expect(await liveLinks(a, b)).toBe(1);
    expect((await store.getEntity(a)).observations).toEqual(['a0']);
  }, 60_000);
});
