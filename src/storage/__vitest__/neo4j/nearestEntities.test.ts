/**
 * Which steps a vector search takes, and what it returns, over a stand-in for the
 * database. The Cypher itself runs in Neo4jStorageProvider.integration.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { KnowledgeGraphManager } from '../../../KnowledgeGraphManager.js';
import { Neo4jStorageProvider } from '../../neo4j/Neo4jStorageProvider.js';

interface Node {
  name: string;
  score: number;
  id: string;
  entityType: string;
  domain: string | null;
  validFrom: number;
  validTo: number | null;
}
type Parameters = Record<string, unknown>;

const record = (values: Parameters) => ({ get: (key: string) => values[key] ?? null });

describe('vector search', () => {
  let nodes: Node[];
  let steps: string[];
  let timeouts: unknown[];
  let database: {
    similarityFunction: string;
    dimensions: number;
    canCompare: boolean;
    canCount: boolean;
  };
  let store: Neo4jStorageProvider;

  const add = (name: string, score: number, more: Partial<Node> = {}) => {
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
  const addMany = (count: number, score: number, more: Partial<Node> = {}) => {
    for (let i = 0; i < count; i++) {
      add(`many-${nodes.length}`, score, more);
    }
  };

  const run = async (query: string, parameters: Parameters = {}, config?: { timeout: number }) => {
    timeouts.push(config?.timeout);
    const isMatch = (node: Node) =>
      (!query.includes('node.validTo IS NULL') || node.validTo === null) &&
      (!query.includes('node.domain IS NULL') || node.domain === null) &&
      (!query.includes('$domain') || node.domain === parameters.domain) &&
      (!query.includes('$entityTypes') ||
        (parameters.entityTypes as string[]).includes(node.entityType));
    const ranked = nodes.toSorted((x, y) => y.score - x.score);
    const isNear = (node: Node) => node.score >= (parameters.minScore as number);

    if (query.includes('db.index.vector.queryNodes')) {
      const candidates = Number(parameters.candidates);
      steps.push(`index ${candidates}`);
      if ((parameters.embedding as number[]).length !== database.dimensions) {
        throw new Error('Index query vector has the wrong dimension');
      }
      return {
        records: ranked
          .slice(0, candidates)
          .map(node => record({ ...node, matches: isNear(node) && isMatch(node) })),
      };
    }
    if (query.includes('RETURN count(node)')) {
      steps.push('count');
      if (!database.canCount) {
        throw new Error('The transaction has been terminated');
      }
      const matches = Math.min(nodes.filter(isMatch).length, Number(parameters.most));
      return { records: [record({ matches })] };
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
    const [similarity] = /vector\.similarity\.\w+/.exec(query) ?? [];
    if (similarity) {
      steps.push(similarity);
      if (!database.canCompare) {
        throw new Error(`Unknown function '${similarity}'`);
      }
      const byName = new Map<string, Node>();
      for (const node of ranked.filter(x => isMatch(x) && isNear(x))) {
        if (!byName.has(node.name)) byName.set(node.name, node);
      }
      return { records: [...byName.values()].slice(0, Number(parameters.limit)).map(record) };
    }
    return { records: [] };
  };

  /** The queries that read entities back by name, or find them by text. */
  const executeQuery = async (query: string, parameters: Parameters = {}) => {
    const live = nodes.filter(node => node.validTo === null);
    let found: Node[] = [];
    if (query.includes('RETURN e') && query.includes('$observationQuery')) {
      steps.push(`text ${Number(parameters.limit)}`);
      found = live.slice(0, Number(parameters.limit));
    } else if (query.includes('RETURN e') && query.includes('e.name IN $names')) {
      found = live.filter(node => (parameters.names as string[]).includes(node.name));
    } else if (query.includes('RETURN e') && query.includes('{name: $name}')) {
      found = live.filter(node => node.name === parameters.name);
    }
    return { records: found.map(node => record({ e: { properties: node } })) };
  };

  const search = async (options: Parameters = {}) =>
    (
      await store.semanticSearch('q', {
        queryVector: [1, 2, 3],
        enableHybridRetrieval: false,
        useCache: false,
        ...options,
      })
    ).entities;
  const names = async (options?: Parameters) => (await search(options)).map(e => e.name);

  beforeEach(() => {
    nodes = [];
    steps = [];
    timeouts = [];
    database = { similarityFunction: 'COSINE', dimensions: 3, canCompare: true, canCount: true };
    store = new Neo4jStorageProvider({
      connectionManager: {
        executeQuery,
        getSession: vi.fn(async () => ({ run, close: async () => {} })),
        close: async () => {},
      } as never,
    });
    Object.assign(store, { vectorStore: { initialized: true } });
  });

  it('asks the index once, for exactly the limit, when nothing is filtered or stale', async () => {
    addMany(50, 0.5);
    add('best', 0.9);

    expect(await names({ limit: 3 })).toHaveLength(3);
    expect(steps).toEqual(['index 3']);
  });

  describe('a filter that matches few entities', () => {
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
      expect(steps).toEqual(['count', 'vector.similarity.cosine']);
    });

    it('holds for hybrid scoring too', async () => {
      const found = await names({ domain: 'small', enableHybridRetrieval: true });
      expect(found.toSorted()).toEqual(['a', 'b', 'c']);
    });

    it('holds through the manager, with a limit above the reranker cap', async () => {
      const rerank = vi.fn(async () => [1, 0]);
      const manager = new KnowledgeGraphManager({
        storageProvider: store,
        embeddingJobManager: {
          embeddingService: { generateEmbedding: async () => [1, 2, 3] },
        } as never,
        reranker: { enabled: true, topK: 1, topN: 2, rerank } as never,
      });
      const options = { semanticSearch: true, hybridSearch: false, domain: 'small', limit: 3 };

      const result = await manager.search('q', options);
      expect(result.entities.map(e => e.name)).toEqual(['b', 'a', 'c']);
      expect(rerank.mock.calls[0]?.[1]).toHaveLength(3);
    });

    it('uses the similarity function of the index', async () => {
      database.similarityFunction = 'EUCLIDEAN';
      await names({ domain: 'small' });
      expect(steps).toContain('vector.similarity.euclidean');
    });

    it('widens the index query on a Neo4j without similarity functions', async () => {
      database.canCompare = false;
      expect(await names({ domain: 'small', limit: 3 })).toEqual(['a', 'b', 'c']);
      expect(steps).toEqual([
        'count',
        'vector.similarity.cosine',
        'index 30',
        'index 300',
        'index 3000',
      ]);
    });

    it('searches by text when the query vector does not fit the index', async () => {
      await search({ domain: 'small', queryVector: [1] });
      expect(steps).toEqual(['count', 'index 100', 'text 10']);
    });

    it('limits the time of every step', async () => {
      database.canCompare = false;
      await search({ domain: 'small' });
      expect(timeouts.length).toBeGreaterThan(3);
      expect(timeouts.every(timeout => Number(timeout) > 0 && Number(timeout) <= 60_000)).toBe(
        true
      );
    });
  });

  describe('a filter that matches many entities', () => {
    it('asks the index for more until enough match', async () => {
      addMany(400, 0.9, { domain: 'other' });
      addMany(10_001, 0.5, { domain: 'large' });

      expect(await search({ domain: 'large' })).toHaveLength(10);
      expect(steps).toEqual(['count', 'index 100', 'index 1000']);
    });

    it('stops at the cap, then compares every match', async () => {
      addMany(10_001, 0.9, { domain: 'other' });
      addMany(10_001, 0.5, { domain: 'large' });
      const capped = ['count', 'index 100', 'index 1000', 'index 10000'];

      expect(await search({ domain: 'large' })).toHaveLength(10);
      expect(steps).toEqual([...capped, 'vector.similarity.cosine']);

      // When that is not possible, the search still ends.
      database.canCompare = false;
      expect(await search({ domain: 'large' })).toEqual([]);
    });

    it('stops where the scores fall below the minimum', async () => {
      addMany(50, 0.9, { domain: 'other' });
      addMany(10_001, 0.5, { domain: 'large' });

      expect(await search({ domain: 'large', minSimilarity: 0.6 })).toEqual([]);
      expect(steps).toEqual(['count', 'index 100']);
    });

    it('goes on when the matches cannot be counted', async () => {
      addMany(20, 0.5, { domain: 'large' });
      database.canCount = false;

      expect(await search({ domain: 'large' })).toHaveLength(10);
      expect(steps).toEqual(['count', 'index 100']);
    });
  });

  describe('past and repeated versions', () => {
    it('past versions take no place in an unfiltered search', async () => {
      add('edited', 0.8);
      add('second', 0.7);
      for (let i = 0; i < 30; i++) {
        add('edited', 0.9, { validTo: i + 2 });
      }
      add('deleted', 0.95, { validTo: 2 });

      expect(await names({ limit: 2 })).toEqual(['edited', 'second']);
      expect(steps).toEqual(['index 2', 'index 20', 'index 200']);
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

    it('findSimilarEntities returns live entities, each once', async () => {
      add('edited', 0.8);
      add('edited', 0.9, { validTo: 2 });
      add('second', 0.7);

      const found = await store.findSimilarEntities([1, 2, 3], 2);
      expect(found.map(({ name, score }) => [name, score])).toEqual([
        ['edited', 0.8],
        ['second', 0.7],
      ]);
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
