/**
 * Which steps a vector search takes, and what it returns, over a stand-in for the
 * database. The Cypher itself runs in Neo4jStorageProvider.integration.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { KnowledgeGraphManager } from '../../../KnowledgeGraphManager.js';
import { Neo4jStorageProvider } from '../../neo4j/Neo4jStorageProvider.js';

interface Node {
  name: string;
  /** Similarity of its embedding to the query; null when it has none. */
  score: number | null;
  id: string;
  entityType: string;
  domain: string | null;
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
  };
  let store: Neo4jStorageProvider;

  const add = (name: string, score: number | null, more: Partial<Node> = {}) => {
    const id = `id-${nodes.length}`;
    nodes.push({
      name,
      score,
      id,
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
    const answer = (scored: { node: Node; score: number | null }[]) => {
      const byName = new Map<string, { node: Node; score: number }>();
      const near = scored
        .flatMap(({ node, score }) => (score === null ? [] : [{ node, score }]))
        .filter(({ node, score }) => isMatch(node) && score >= (parameters.minScore as number))
        .sort((x, y) => y.score - x.score);
      for (const hit of near) {
        if (!byName.has(hit.node.name)) byName.set(hit.node.name, hit);
      }
      return {
        records: [...byName.values()]
          .slice(0, Number(parameters.limit))
          .map(({ node, score }) => record({ properties: node, score })),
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
    if (/vector\.similarity\.\w+/.test(query)) {
      const onlyWaiting = query.includes(' AND node.embedding IS NULL\n');
      steps.push(onlyWaiting ? 'compare waiting' : 'compare');
      if (!database.canCompare) {
        throw new Error("Unknown function 'vector.similarity.cosine'");
      }
      const live = nodes.filter(node => node.validTo === null);
      return answer(
        live
          .filter(node => !onlyWaiting || node.score === null)
          .map(node => ({
            node,
            score:
              node.score ??
              nodes
                .filter(past => past.name === node.name && past.validTo && past.score !== null)
                .toSorted((x, y) => Number(y.validTo) - Number(x.validTo))[0]?.score ??
              null,
          }))
      );
    }
    return { records: [] };
  };

  /** The queries that read entities and relations by name, or find entities by text. */
  const executeQuery = async (query: string, parameters: Values = {}) => {
    if (query.includes('RELATES_TO') && !database.canReadRelations) {
      throw new Error('The transaction has been terminated');
    }
    const live = nodes.filter(node => node.validTo === null);
    let found: Node[] = [];
    if (query.includes('RETURN e') && query.includes('$observationQuery')) {
      steps.push(`text ${Number(parameters.limit)}`);
      found = live.slice(0, Number(parameters.limit));
    } else if (query.includes('RETURN e') && query.includes('e.name IN $names')) {
      found = live.filter(node => (parameters.names as string[]).includes(node.name));
    }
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

  beforeEach(() => {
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

      // When that is not possible, the search still ends.
      database.canCompare = false;
      expect(await search({ domain: 'large' })).toEqual([]);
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
    it('all steps together end within the time limit', async () => {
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
      expect(steps).toEqual(['count', 'compare']);
    });

    it('keeps no result of a search in which a step failed', async () => {
      add('a', 0.9);
      database.canCompare = false;
      expect(await names(cached)).toEqual(['a']);
      expect(await names({ ...cached, domain: 'absent' })).toEqual([]);

      database.canCompare = true;
      steps = [];
      await search(cached);
      await search({ ...cached, domain: 'absent' });
      expect(steps).toEqual(['count', 'compare', 'count', 'compare']);
    });

    it('keeps no result without its hybrid scores', async () => {
      add('a', 0.9);
      const options = { ...cached, enableHybridRetrieval: true };
      Object.assign(store, { getEntityRelations: async () => Promise.reject(new Error('down')) });
      expect(await names(options)).toEqual(['a']);
      expect(await names(options)).toEqual(['a']);
      expect(steps).toEqual(['count', 'compare', 'count', 'compare']);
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
      expect(steps).toEqual(['text 3', 'text 6']);

      steps = [];
      expect((await store.searchNodes('q', { limit: 1 })).entities).toHaveLength(1);
      expect(steps).toEqual(['text 1']);
    });
  });
});
