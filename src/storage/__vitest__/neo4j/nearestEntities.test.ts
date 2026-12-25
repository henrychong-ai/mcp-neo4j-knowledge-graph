/**
 * Which steps a vector search takes, and what it returns, over a stand-in for the
 * database. The Cypher itself runs in Neo4jStorageProvider.integration.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stubSearchSettings } from '../../../__test-utils__/searchSettings.js';

import { KnowledgeGraphManager } from '../../../KnowledgeGraphManager.js';
import { Neo4jStorageProvider } from '../../neo4j/Neo4jStorageProvider.js';
import { findNearestEntities } from '../../neo4j/nearestEntities.js';

interface Node {
  name: string;
  /** Similarity of its embedding to the query; null when it has none. */
  score: number | null;
  /** Null for one from before versioning, which a write changes in place. */
  id: string | null;
  /** Unlike an id, Neo4j can use it again. */
  nodeId: string;
  entityType: string;
  domain: string | null;
  observations?: string;
  validFrom: number;
  validTo: number | null;
}
type Values = Record<string, unknown>;

const record = (values: Values) => ({ get: (key: string) => values[key] ?? null });

describe('vector search', () => {
  let nodes: Node[];
  let steps: string[];
  let queries: { query: string; parameters: Values; timeout: number | undefined }[];
  let database: {
    similarityFunction: string;
    dimensions: number;
    canCompare: boolean;
    canCount: boolean;
    /** The largest number of candidates the index can answer for. */
    canAskIndex: number;
    canReadRelations: boolean;
    /** Runs before each query that reads relations. */
    beforeRelations: () => void;
  };
  let store: Neo4jStorageProvider;

  const add = (name: string, score: number | null, more: Partial<Node> = {}) => {
    const id = `id-${nodes.length}`;
    nodes.push({
      name,
      score,
      id,
      nodeId: `node-${id}`,
      entityType: 'note',
      domain: null,
      validFrom: 1,
      validTo: null,
      ...more,
    });
  };
  const addMany = (count: number, score: number | null, more: Partial<Node> = {}) => {
    for (let i = 0; i < count; i++) {
      add(`many-${nodes.length}`, score, more);
    }
  };

  const run = async (query: string, parameters: Values = {}, config?: { timeout: number }) => {
    queries.push({ query, parameters, timeout: config?.timeout });
    const isMatch = (node: Node) =>
      (!query.includes('node.validTo IS NULL') || node.validTo === null) &&
      (!query.includes('node.domain IS NULL') || node.domain === null) &&
      (!query.includes('$domain') || node.domain === parameters.domain) &&
      (!query.includes('$entityTypes') ||
        (parameters.entityTypes as string[]).includes(node.entityType));
    /** What both the comparison and the index query do with their scored nodes. */
    const { minScore } = parameters;
    const answer = (scored: { node: Node; score: number | null }[]) => {
      const byName = new Map<string, { node: Node; score: number }>();
      const near = scored
        .flatMap(({ node, score }) => (score === null ? [] : [{ node, score }]))
        .filter(({ node }) => isMatch(node))
        .filter(({ score }) => !query.includes('score >= $minScore') || score >= Number(minScore))
        .sort((x, y) => y.score - x.score || y.node.validFrom - x.node.validFrom);
      for (const hit of near) {
        if (!byName.has(hit.node.name)) byName.set(hit.node.name, hit);
      }
      return {
        records: [...byName.values()]
          .slice(0, Number(parameters.limit))
          .map(({ node, score }) =>
            record({ properties: { ...node }, nodeId: node.nodeId, score })
          ),
      };
    };

    if (query.includes('db.index.vector.queryNodes')) {
      const candidates = Number(parameters.candidates);
      steps.push(`index ${candidates}`);
      if ((parameters.embedding as number[]).length !== database.dimensions) {
        throw new Error('Index query vector has the wrong dimension');
      }
      if (candidates > database.canAskIndex) {
        throw new Error('The transaction has been terminated');
      }
      const embedded = nodes.filter(node => node.score !== null);
      return answer(
        embedded
          .toSorted((x, y) => Number(y.score) - Number(x.score))
          .slice(0, candidates)
          .map(node => ({ node, score: node.score }))
      );
    }
    if (query.includes('RETURN count(node)')) {
      steps.push('count');
      if (!database.canCount) {
        throw new Error('The transaction has been terminated');
      }
      return { records: [record({ matches: Math.min(nodes.filter(isMatch).length, 10_001) })] };
    }
    if (query.includes('SHOW VECTOR INDEXES')) {
      return {
        records: [
          record({
            options: {
              indexConfig: {
                'vector.similarity_function': database.similarityFunction,
                'vector.dimensions': database.dimensions,
              },
            },
          }),
        ],
      };
    }
    /** The score to compare a live node by: its own, or that of its latest embedded past. */
    const stored = (node: Node) =>
      node.score ??
      nodes
        .filter(past => past.name === node.name && past.validTo && past.score !== null)
        .toSorted((x, y) => Number(y.validTo) - Number(x.validTo))[0]?.score ??
      null;
    if (query.includes('AS usable')) {
      steps.push('count usable');
      const live = nodes.filter(isMatch);
      const usable = live.filter(node => stored(node) !== null).length;
      return { records: [record({ matches: live.length, usable })] };
    }
    if (/vector\.similarity\.\w+/.test(query)) {
      const onlyWaiting = query.includes(' AND node.embedding IS NULL\n');
      steps.push(onlyWaiting ? 'compare waiting' : 'compare');
      if (!database.canCompare) {
        throw Object.assign(new Error('Secret text of an entity'), {
          code: 'Neo.ClientError.Statement.SyntaxError',
        });
      }
      const live = nodes.filter(node => node.validTo === null);
      return answer(
        live
          .filter(node => !onlyWaiting || node.score === null)
          .map(node => ({ node, score: stored(node) }))
      );
    }
    return { records: [] };
  };

  /** The queries that read entities and relations by name, or find entities by text. */
  const executeQuery = async (query: string, parameters: Values = {}) => {
    if (query.includes('RELATES_TO')) {
      database.beforeRelations();
      // Those of one entity, for the hybrid score
      if (query.includes('OPTIONAL MATCH') && !database.canReadRelations) {
        throw new Error('The transaction has been terminated');
      }
    }
    const live = nodes.filter(node => node.validTo === null);
    if (query.includes('$observationQuery')) {
      steps.push(`text ${Number(parameters.limit)}`);
      const matching = live.filter(
        node =>
          (!query.includes('e.domain IS NULL') || node.domain === null) &&
          (!query.includes('e.domain = $domain') || node.domain === parameters.domain) &&
          (!query.includes('e.entityType IN $entityTypes') ||
            (parameters.entityTypes as string[]).includes(node.entityType))
      );
      const names = [...new Set(matching.map(node => node.name))].slice(
        0,
        Number(parameters.limit)
      );
      const newest = names.map(
        name =>
          matching
            .filter(node => node.name === name)
            .toSorted((x, y) => y.validFrom - x.validFrom)[0]
      );
      return { records: newest.map(node => record({ properties: node })) };
    }
    if (query.includes('elementId(e) IN $nodeIds')) {
      return {
        records: live
          .filter(({ nodeId }) => (parameters.nodeIds as string[]).includes(nodeId))
          .map(node => record({ nodeId: node.nodeId, id: node.id, properties: { ...node } })),
      };
    }
    const opened = query.includes('RETURN e') && query.includes('e.name IN $names');
    const found = live.filter(node => opened && (parameters.names as string[]).includes(node.name));
    return { records: found.map(node => record({ e: { properties: node } })) };
  };

  const search = async (options: Values = {}) =>
    (
      await store.semanticSearch('q', {
        queryVector: [1, 2, 3],
        enableHybridRetrieval: false,
        useCache: false,
        ...options,
      })
    ).entities;
  const names = async (options?: Values) => (await search(options)).map(e => e.name);
  const managerWith = (more: Values = {}) =>
    new KnowledgeGraphManager({
      storageProvider: store,
      embeddingJobManager: {
        embeddingService: { generateEmbedding: async () => [1, 2, 3] },
      } as never,
      ...more,
    });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    stubSearchSettings();
    nodes = [];
    steps = [];
    queries = [];
    database = {
      similarityFunction: 'COSINE',
      dimensions: 3,
      canCompare: true,
      canCount: true,
      canAskIndex: 10_000,
      canReadRelations: true,
      beforeRelations: () => {},
    };
    store = new Neo4jStorageProvider({
      config: { vectorIndexName: 'my_index' },
      connectionManager: {
        executeQuery,
        getSession: vi.fn(async () => ({ run, close: async () => {} })),
        close: async () => {},
      } as never,
    });
    Object.assign(store, { vectorStore: { initialized: true } });
  });

  describe('up to 10,000 entities match', () => {
    beforeEach(() => {
      addMany(500, 0.9, { domain: 'large' });
      add('a', 0.4, { domain: 'small' });
      add('b', 0.3, { domain: 'small', entityType: 'person' });
      add('c', 0.2, { domain: 'small' });
      add('d', 0.1, { entityType: 'person' });
      add('b', 0.8, { domain: 'small', entityType: 'person', validTo: 5 });
    });

    it.each([
      ['a domain', { domain: 'small' }, ['a', 'b', 'c']],
      ['a limit', { domain: 'small', limit: 2 }, ['a', 'b']],
      ['entity types', { entityTypes: ['person'] }, ['b', 'd']],
      ['both', { domain: 'small', entityTypes: ['person'] }, ['b']],
      ['no domain', { includeNullDomain: true }, ['d']],
      ['no domain, which wins over a domain', { includeNullDomain: true, domain: 'small' }, ['d']],
      ['a minimum similarity', { domain: 'small', minSimilarity: 0.3 }, ['a', 'b']],
      ['nothing that matches', { domain: 'absent' }, []],
    ])('compares each of them: %s', async (_label, options, expected) => {
      expect(await names(options)).toEqual(expected);
      expect(steps).toEqual(['count', 'compare']);
    });

    it('also without a filter', async () => {
      expect(await search()).toHaveLength(10);
      expect(steps).toEqual(['count', 'compare']);
    });

    it('holds for hybrid scoring too', async () => {
      const found = await names({ domain: 'small', enableHybridRetrieval: true });
      expect(found.toSorted()).toEqual(['a', 'b', 'c']);
    });

    it('holds through the manager, with a limit above the reranker cap', async () => {
      const rerank = vi.fn(async () => [1, 0]);
      const manager = managerWith({
        reranker: { enabled: true, topK: 1, topN: 2, rerank } as never,
      });
      const options = { semanticSearch: true, hybridSearch: false, domain: 'small', limit: 3 };

      const result = await manager.search('q', options);
      expect(result.entities.map(e => e.name)).toEqual(['b', 'a', 'c']);
      expect(rerank.mock.calls[0]?.[1]).toHaveLength(3);
    });

    it.each([
      ['COSINE', 'vector.similarity.cosine(', true],
      ['EUCLIDEAN', 'vector.similarity.euclidean(', false],
    ])('uses the function of the index: %s', async (name, call, refusesZeros) => {
      database.similarityFunction = name;
      await names({ domain: 'small' });
      const { query } = queries.at(-1) ?? { query: '' };
      expect(query).toContain(call);
      // A vector of zeros has a distance, but no angle.
      expect(query.includes('x <> 0')).toBe(refusesZeros);
    });

    it('searches by text when the query vector does not fit the index', async () => {
      await search({ domain: 'small', queryVector: [1] });
      expect(steps).toEqual(['count', 'index 100', 'text 10']);
    });

    it('asks the configured index, further and further, before Neo4j 5.18', async () => {
      database.canCompare = false;
      expect(await names({ domain: 'small', limit: 3 })).toEqual(['a', 'b', 'c']);
      expect(steps).toEqual(['count', 'compare', 'index 100', 'index 1000']);
      expect(queries.at(-1)?.parameters.indexName).toBe('my_index');
    });
  });

  describe('more than 10,000 entities match', () => {
    it('asks the index for more until enough match', async () => {
      addMany(400, 0.9, { domain: 'other' });
      addMany(10_001, 0.5, { domain: 'large' });

      expect(await search({ domain: 'large' })).toHaveLength(10);
      expect(steps).toEqual(['count', 'compare waiting', 'index 100', 'index 1000']);
    });

    it('stops at the cap, then compares every match', async () => {
      addMany(10_001, 0.9, { domain: 'other' });
      addMany(10_001, 0.5, { domain: 'large' });
      const capped = ['count', 'compare waiting', 'index 100', 'index 1000', 'index 10000'];

      expect(await search({ domain: 'large' })).toHaveLength(10);
      expect(steps).toEqual([...capped, 'compare']);

      // When that is not possible, nothing is known, and a search by text has to do.
      database.canCompare = false;
      expect(await search({ domain: 'large' })).toHaveLength(10);
      expect(steps.at(-1)).toBe('text 10');
    });

    it('uses only entities that the index offers, whatever else is in it', async () => {
      addMany(10_001, 0.5);
      await search();
      expect(queries.at(-1)?.query).toMatch(/YIELD node, score\s+WHERE node:Entity AND /);
    });

    it('returns what waited for its embedding when the index and the comparison fail', async () => {
      addMany(10_001, 0.5);
      add('waiting', null);
      add('waiting', 0.9, { validTo: 5 });
      database.canAskIndex = 0;
      const onlyWaiting = ' AND node.embedding IS NULL\n';
      Object.assign(store.getConnectionManager(), {
        getSession: async () => ({
          run: async (...query: Parameters<typeof run>) => {
            if (query[0].includes('vector.similarity.') && !query[0].includes(onlyWaiting)) {
              throw new Error('The transaction has been terminated');
            }
            return run(...query);
          },
          close: async () => {},
        }),
      });

      expect(await names({ useCache: true })).toEqual(['waiting']);
      steps = [];
      expect(await names({ useCache: true })).toEqual(['waiting']);
      expect(steps).toEqual(['count', 'compare waiting', 'index 100']);
    });

    it('goes on when the matches cannot be counted', async () => {
      addMany(20, 0.5, { domain: 'large' });
      database.canCount = false;

      expect(await search({ domain: 'large' })).toHaveLength(10);
      expect(steps).toEqual(['count', 'compare waiting', 'index 100']);
    });

    it('keeps what it found when the index fails later on', async () => {
      addMany(97, 0.9, { domain: 'other' });
      addMany(10_001, 0.5, { domain: 'large' });
      database.canAskIndex = 100;
      database.canCompare = false;

      expect(await search({ domain: 'large' })).toHaveLength(3);
      expect(steps.at(-1)).toBe('compare');
    });
  });

  describe('time', () => {
    it.each([
      ['in time', 1000, 5000, true],
      ['after the time limit', 14_000, 70_000, false],
      ['after the limit of its steps', 16_000, 48_000, false],
    ])('a result %s is complete or not', async (_label, each, elapsed, complete) => {
      addMany(400, 0.9, { domain: 'other' });
      // The third case takes three steps, and stays within the time limit as a whole
      addMany(each > 15_000 ? 20 : 10_001, 0.5, { domain: 'large' });
      let now = 1_000_000;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
      try {
        const session = {
          run: async (...query: Parameters<typeof run>) => {
            now += each;
            return run(...query);
          },
        };
        const query = { vector: [1, 2, 3], limit: 10, indexName: 'my_index', domain: 'large' };
        const result = await findNearestEntities(session as never, query, 60_000);
        expect(result.found).toHaveLength(10);
        expect(result.complete).toBe(complete);
        expect(now).toBe(1_000_000 + elapsed);
      } finally {
        clock.mockRestore();
      }
    });

    it('a query may use only what is left of the time limit', async () => {
      addMany(10_001, 0.9, { domain: 'other' });
      addMany(10_001, 0.5, { domain: 'large' });
      let now = 1_000_000;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
      const slow = async (...query: Parameters<typeof run>) => {
        now += 14_000;
        return run(...query);
      };
      Object.assign(store.getConnectionManager(), {
        getSession: async () => ({ run: slow, close: async () => {} }),
      });
      try {
        await search({ domain: 'large' });
      } finally {
        clock.mockRestore();
      }
      // The query that starts last may use only what is left of the 60 seconds.
      expect(queries.map(({ timeout }) => timeout)).toEqual([15_000, 15_000, 15_000, 18_000, 4000]);
      // Nothing was found by then, so a search by text has to do.
      expect(steps.at(-1)).toBe('text 10');
    });

    it('does not read relations one by one after that', async () => {
      add('a', 0.9);
      add('b', 0.8);
      let now = 1_000_000;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
      const getEntityRelations = vi.fn(async () => {
        now += 61_000;
        return [];
      });
      Object.assign(store, { getEntityRelations });
      try {
        expect(await names({ enableHybridRetrieval: true })).toEqual(['a', 'b']);
      } finally {
        clock.mockRestore();
      }
      expect(getEntityRelations).toHaveBeenCalledTimes(1);
    });

    it('does not keep a result that is late after the vector search', async () => {
      add('a', 0.9);
      let now = 1_000_000;
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
      database.beforeRelations = () => {
        now += 61_000;
      };
      try {
        expect(await names({ useCache: true })).toEqual(['a']);
        expect(await names({ useCache: true })).toEqual(['a']);
      } finally {
        clock.mockRestore();
      }
      expect(steps).toEqual(['count', 'compare', 'count', 'compare']);
    });
  });

  describe('limit', () => {
    it.each([Number.NaN, 0, -1])('%s returns nothing, and asks nothing', async limit => {
      add('a', 0.9);
      expect(await search({ limit })).toEqual([]);
      expect(await store.findSimilarEntities([1, 2, 3], limit)).toEqual([]);
      expect(steps).toEqual([]);
    });

    it('is 10,000 at most, for every way to search', async () => {
      add('a', 0.9);
      const limits = () => queries.map(({ parameters }) => Number(parameters.limit));

      await search({ limit: 20_000 });
      await store.findSimilarEntities([1, 2, 3], 20_000);
      expect(new Set(limits())).toEqual(new Set([10_000]));

      const options = { semanticSearch: true, limit: 20_000 };
      steps = [];
      await managerWith({
        embeddingJobManager: {
          embeddingService: { generateEmbedding: async () => Promise.reject(new Error('down')) },
        } as never,
      }).search('q', options);
      await managerWith({ embeddingJobManager: undefined }).search('q', options);
      expect(steps).toEqual(['text 10000', 'text 10000']);
    });
  });

  describe('cache', () => {
    const cached = { useCache: true };

    it('keeps an empty result, which is no reason to search by text', async () => {
      add('a', 0.2);
      expect(await search({ ...cached, minSimilarity: 0.9 })).toEqual([]);
      expect(await search({ ...cached, minSimilarity: 0.9 })).toEqual([]);
      expect(steps).toEqual(['count', 'compare', 'count usable']);
    });

    it('keeps no result of a search in which a step failed', async () => {
      add('a', 0.9);
      database.canCompare = false;
      expect(await names(cached)).toEqual(['a']);
      // Nothing near enough was found, but not everything was compared.
      expect(await names({ ...cached, minSimilarity: 0.95 })).toEqual(['a']);
      expect(steps.at(-1)).toBe('text 10');

      database.canCompare = true;
      steps = [];
      expect(await names(cached)).toEqual(['a']);
      expect(await names({ ...cached, minSimilarity: 0.95 })).toEqual([]);
      expect(steps).toEqual(['count', 'compare', 'count', 'compare', 'count usable']);
    });

    it('keeps no result without its hybrid scores', async () => {
      add('a', 0.9);
      const options = { ...cached, enableHybridRetrieval: true };
      // As when the database fails: the query for the relations of an entity
      database.canReadRelations = false;
      expect(await names(options)).toEqual(['a']);
      expect(await names(options)).toEqual(['a']);
      expect(steps).toEqual(['count', 'compare', 'count', 'compare']);
      database.canReadRelations = true;
      await names(options);
      await names(options);
      expect(steps).toHaveLength(6);
    });

    it('keeps no empty result while a matching entity waits for its first embedding', async () => {
      add('far', 0.2);
      add('never embedded', null);
      const options = { ...cached, minSimilarity: 0.5 };
      expect(await names(options)).toEqual([]);
      expect(await names(options)).toEqual([]);
      const once = ['count', 'compare', 'count usable'];
      expect(steps).toEqual([...once, ...once]);
    });

    it('searches by text when no matching entity has an embedding, and does not keep that', async () => {
      add('embedded', 0.9);
      add('new', null, { domain: 'new' });
      const options = { ...cached, domain: 'new' };
      expect(await names(options)).toEqual(['new']);
      expect(steps).toEqual(['count', 'compare', 'count usable', 'text 10']);
      Object.assign(nodes[1] ?? {}, { score: 0.8 });
      expect(await names(options)).toEqual(['new']);
    });

    it('keeps no result that a write overtook', async () => {
      add('a', 0.9);
      const cache = (store as unknown as { searchCache: { clear: () => void } }).searchCache;
      database.beforeRelations = () => cache.clear();
      await search(cached);
      database.beforeRelations = () => {};
      await search(cached);
      expect(steps).toEqual(['count', 'compare', 'count', 'compare']);
      await search(cached);
      expect(steps).toHaveLength(4);

      // The same for a result without entities
      const empty = { ...cached, domain: 'absent' };
      steps = [];
      const first = search(empty);
      cache.clear();
      await first;
      const once = steps.length;
      await search(empty);
      expect(steps).toHaveLength(2 * once);
      await search(empty);
      expect(steps).toHaveLength(2 * once);
    });

    it.each([
      ['empty', 'absent', []],
      ['not empty', 'large', ['by text']],
    ])(
      'keeps no search by text, %s, once the query can be embedded',
      async (_label, domain, texts) => {
        const generateEmbedding = vi
          .fn(async () => [1, 2, 3])
          .mockRejectedValueOnce(new Error('down'));
        Object.assign(store, {
          embeddingService: { generateEmbedding, getProviderInfo: () => ({}) },
        });
        add('by text', null, { domain: 'large' });
        const options = { ...cached, queryVector: undefined, domain };

        expect(await names(options)).toEqual(texts);
        expect(steps).toEqual(['text 10']);
        add('near', 0.9, { domain });
        expect(await names(options)).toEqual(['near']);
      }
    );

    it('tells vectors apart that differ only at the end', async () => {
      add('a', 0.9);
      database.dimensions = 4;
      const vector = (last: number) => ({ ...cached, queryVector: [0, 0, 0, last] });
      await search(vector(1));
      await search(vector(-1));
      expect(steps).toHaveLength(4);
      await search(vector(1));
      expect(steps).toHaveLength(4);
    });

    it('tells a domain called "all", or types with a comma, from others', async () => {
      add('a', 0.9, { domain: 'all' });
      add('b', 0.8, { entityType: 'x,y' });
      expect(await names(cached)).toEqual(['a', 'b']);
      expect(await names({ ...cached, domain: 'all' })).toEqual(['a']);
      expect(await names({ ...cached, entityTypes: ['x', 'y'] })).toEqual([]);
      expect(await names({ ...cached, entityTypes: ['x,y'] })).toEqual(['b']);
    });
  });

  it('logs the step and the code of an error, and none of its text', async () => {
    const lines: string[] = [];
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(line => {
      lines.push(String(line));
      return true;
    });
    vi.stubEnv('LOG_LEVEL', 'warn');
    add('a', 0.9);
    database.canCompare = false;
    database.canAskIndex = 0;
    try {
      await search();
    } finally {
      write.mockRestore();
      vi.unstubAllEnvs();
    }
    const log = lines.join('');
    expect(log).toContain('could not compare the matching entities');
    expect(log).toContain('Neo.ClientError.Statement.SyntaxError');
    expect(log).not.toMatch(/Secret|terminated/);
  });

  it('shows the code of an error, and none of its text, in the diagnostics', async () => {
    vi.stubEnv('DEBUG', 'true');
    add('a', 0.9);
    const failing = (parts: Values) => Object.assign(database, parts);
    failing({ canReadRelations: false });
    const hybrid = await store.semanticSearch('q', { queryVector: [1, 2, 3], useCache: false });
    failing({ canCompare: false, canAskIndex: 0 });
    const vector = await store.semanticSearch('q', { queryVector: [1, 2, 3], useCache: false });

    const shown = JSON.stringify([hybrid.diagnostics, vector.diagnostics]);
    expect(shown.match(/"error":"[^"]*"/g)).toEqual(['"error":"Error"', '"error":"NoAnswer"']);
    expect(shown).not.toMatch(/Secret|terminated/);
  });

  describe('a write during the search', () => {
    it('leaves out an entity that was deleted or replaced, and does not keep the rest', async () => {
      add('deleted', 0.9);
      add('replaced', 0.8);
      add('kept', 0.7);
      let writes = 0;
      database.beforeRelations = () => {
        if (writes++ > 0) return;
        nodes = nodes.filter(node => node.name !== 'deleted');
        Object.assign(nodes[0] ?? {}, { validTo: 9 });
        const [id, nodeId] = ['id-new', 'node-new'];
        add('replaced', 0.6, { id, nodeId, validFrom: 9, entityType: 'new' });
      };

      expect(await names({ useCache: true })).toEqual(['kept']);
      expect(await names({ useCache: true })).toEqual(['kept', 'replaced']);
    });

    it('returns what a change in place left, and does not keep that', async () => {
      const old = { id: null, domain: 'small', observations: '["deleted"]' };
      add('changed', 0.9, old);
      add('moved', 0.8, old);
      let writes = 0;
      database.beforeRelations = () => {
        if (writes++ > 0) return;
        Object.assign(nodes[0] ?? {}, { observations: '["kept"]' });
        Object.assign(nodes[1] ?? {}, { domain: 'other' });
      };
      const options = { useCache: true, domain: 'small' };

      for (const reads of [2, 4, 4]) {
        const found = await search(options);
        expect(found.map(e => [e.name, e.observations])).toEqual([['changed', ['kept']]]);
        expect(steps).toHaveLength(reads);
      }
    });

    it('findSimilarEntities leaves out a version that was replaced', async () => {
      add('replaced', 0.9);
      add('kept', 0.8);
      const replacing = async (...query: Parameters<typeof run>) => {
        const result = await run(...query);
        if (query[0].includes('vector.similarity.')) {
          Object.assign(nodes[0] ?? {}, { validTo: 9 });
        }
        return result;
      };
      Object.assign(store.getConnectionManager(), {
        getSession: async () => ({ run: replacing, close: async () => {} }),
      });

      const found = await store.findSimilarEntities([1, 2, 3]);
      expect(found.map(({ name, score }) => [name, score])).toEqual([['kept', 0.8]]);
    });

    it('leaves out an entity whose element id another one has taken over', async () => {
      add('kept', 0.9);
      add('deleted', 0.8);
      const { nodeId } = nodes[1] ?? { nodeId: '' };
      database.beforeRelations = () => {
        nodes = nodes.filter(node => node.name === 'kept');
        add('created', 0.1, { nodeId, id: 'another' });
      };

      expect(await names({ minSimilarity: 0.5 })).toEqual(['kept']);
    });

    it('leaves out a version that waited and was replaced before the index was asked', async () => {
      addMany(10_001, 0.5);
      add('changed', null, { validFrom: 5 });
      add('changed', 0.99, { validTo: 5 });
      const changing = async (...query: Parameters<typeof run>) => {
        if (query[0].includes('db.index.vector.queryNodes') && nodes.at(-1)?.validFrom !== 9) {
          Object.assign(nodes.at(-2) ?? {}, { validTo: 9 });
          add('changed', 0.71, { validFrom: 9 });
        }
        return run(...query);
      };
      Object.assign(store.getConnectionManager(), {
        getSession: async () => ({ run: changing, close: async () => {} }),
      });

      expect(await names({ useCache: true, limit: 2 })).toHaveLength(1);
      const [first] = await search({ useCache: true, limit: 2 });
      expect(first).toMatchObject({ name: 'changed', validFrom: 9 });
    });
  });

  describe('past and repeated versions', () => {
    /** Whether the search compares every entity, or asks the index. */
    const ways: [string, () => void][] = [
      ['comparing', () => {}],
      ['the index', () => addMany(10_001, 0.01)],
    ];

    it.each(ways)('past versions take no place: %s', async (_way, prepare) => {
      prepare();
      add('edited', 0.8);
      add('second', 0.7);
      for (let i = 0; i < 300; i++) {
        add('edited', 0.9, { validTo: i + 2 });
      }
      add('deleted', 0.95, { validTo: 2 });

      expect(await names({ limit: 2 })).toEqual(['edited', 'second']);
    });

    it.each(ways)('an entity that waits for its embedding is found: %s', async (_way, prepare) => {
      prepare();
      add('waiting', null, { domain: 'new', validFrom: 9 });
      add('waiting', 0.8, { domain: 'old', validTo: 9 });
      add('waiting', 0.99, { domain: 'old', validTo: 5 });
      add('waiting', null, { domain: 'old', validTo: 10 });
      add('second', 0.7);
      add('never embedded', null);

      const found = await store.findSimilarEntities([1, 2, 3], 2);
      expect(found.map(({ name, score }) => [name, score])).toEqual([
        ['waiting', 0.8],
        ['second', 0.7],
      ]);
      // The filters look at the live version.
      expect(await names({ domain: 'new' })).toEqual(['waiting']);
      expect(await names({ domain: 'old' })).toEqual([]);
      expect(await names({ minSimilarity: 0.75 })).toEqual(['waiting']);
      expect(await names({ minSimilarity: 0.85 })).toEqual([]);
    });

    it('entities that wait do not stop the index from being asked for more', async () => {
      addMany(150, 0.9, { validTo: 2 });
      addMany(10_001, 0.5);
      add('better', 0.6);
      for (let i = 0; i < 3; i++) {
        add(`waiting-${i}`, null);
        add(`waiting-${i}`, 0.1, { validTo: 2 });
      }

      expect((await names({ limit: 3 }))[0]).toBe('better');
    });

    it('of two live versions the better counts, though only the other has an embedding', async () => {
      addMany(10_001, 0.5);
      add('twice', null, { entityType: 'waiting' });
      add('twice', 0.99, { validTo: 5 });
      add('twice', 0.6, { entityType: 'embedded' });
      add('other', 0.95);

      const found = await search({ limit: 2 });
      expect(found.map(e => [e.name, e.entityType])).toEqual([
        ['twice', 'waiting'],
        ['other', 'note'],
      ]);
    });

    it('of equal versions from different queries, the newest counts', async () => {
      const place = { domain: 'large' };
      // The first index query offers only the older one, and too few others.
      add('twice', 0.9, { ...place, entityType: 'old' });
      addMany(99, 0.9, { domain: 'other' });
      add('twice', 0.9, { ...place, entityType: 'new', validFrom: 2 });
      add('waiting', null, { ...place, validFrom: 1 });
      add('waiting', 0.9, { validTo: 5 });
      addMany(10_001, 0.5, place);

      const found = await search({ ...place, limit: 3 });
      expect(steps).toEqual(['count', 'compare waiting', 'index 100', 'index 1000']);
      expect(found.slice(0, 2).map(e => [e.name, e.entityType])).toEqual([
        ['twice', 'new'],
        ['waiting', 'note'],
      ]);
    });

    it('a name with several live versions is returned once, as the version that matched', async () => {
      add('twice', 0.8, { entityType: 'first' });
      add('twice', 0.9, { entityType: 'second' });
      add('other', 0.7);

      const found = await search({ limit: 2 });
      expect(found.map(e => [e.name, e.entityType])).toEqual([
        ['twice', 'second'],
        ['other', 'note'],
      ]);
      expect((await search({ entityTypes: ['first'] })).map(e => e.entityType)).toEqual(['first']);
    });

    it('a text search returns a repeated name once, and still fills the limit', async () => {
      add('twice', 0, { entityType: 'old' });
      add('twice', 0, { entityType: 'new', validFrom: 2 });
      add('b', 0);
      add('c', 0);

      const { entities } = await store.searchNodes('q', { limit: 3 });
      expect(entities.map(e => [e.name, e.entityType])).toEqual([
        ['twice', 'new'],
        ['b', 'note'],
        ['c', 'note'],
      ]);
      expect(steps).toEqual(['text 3']);

      // Its newest version, however many other matches lie before it
      nodes = [];
      add('twice', 0, { entityType: 'old' });
      addMany(1500, 0);
      add('twice', 0, { entityType: 'new', validFrom: 2 });
      expect((await store.searchNodes('q', { limit: 1 })).entities[0]?.entityType).toBe('new');
    });
  });
});
