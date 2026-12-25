import neo4j, { type Record as Neo4jRecord, type Session } from 'neo4j-driver';

import { errorCode } from '../../utils/errorCode.js';
import { logger } from '../../utils/logger.js';

/** The most results one search returns. A higher limit is lowered to this. */
export const MAX_SEARCH_LIMIT = 10_000;

/** Up to this many entities, a search compares the query with every one. */
const MAX_COMPARED = 10_000;

/** Above that, how many nodes to ask the vector index for, one step after another. */
const INDEX_STEPS = [100, 1000, 10_000];

/** Leaves time for the index when counting or comparing is too slow. */
const COMPARE_TIMEOUT_MS = 15_000;

const SIMILARITY_FUNCTIONS: Record<string, string> = {
  COSINE: 'vector.similarity.cosine',
  EUCLIDEAN: 'vector.similarity.euclidean',
};

/**
 * A name can still have several live versions, from before v2.12.0: keep the best,
 * and of equals the newest.
 * The aggregation comes before any sort: it lets go of the embeddings, which a sort
 * would keep in memory, 12 KB for each entity.
 */
const BEST_PER_NAME = `
  WITH node.name AS name,
    max([score, coalesce(node.validFrom, 0), elementId(node)]) AS best
  WITH best ORDER BY best[0] DESC LIMIT $limit
  MATCH (node) WHERE elementId(node) = best[2]
  RETURN node {.*, embedding: null} AS properties, best[2] AS nodeId, best[0] AS score
  ORDER BY score DESC`;

/**
 * The embedding to compare an entity by: its own, or while it has none, that of its
 * latest past version that has one.
 */
const STORED = `coalesce(node.embedding, COLLECT {
        MATCH (past:Entity {name: node.name})
        WHERE node.embedding IS NULL AND past.validTo IS NOT NULL AND past.embedding IS NOT NULL
        RETURN past.embedding ORDER BY past.validTo DESC LIMIT 1
      }[0])`;

export interface NearestEntitiesQuery {
  vector: number[];
  limit: number;
  indexName: string;
  minSimilarity?: number | undefined;
  entityTypes?: string[] | undefined;
  domain?: string | undefined;
  /** Only entities without a domain; `domain` is then ignored. */
  includeNullDomain?: boolean | undefined;
}

export interface NearestEntity {
  /** The live version, as stored, without its embedding. */
  properties: Record<string, unknown>;
  /** Element id of that version. Neo4j can use it again once the version is deleted. */
  nodeId: string;
  score: number;
}

/** A limit that a search can use: whole, not negative, and not above the maximum. */
export function searchLimit(limit: number): number {
  return Math.max(0, Math.min(Math.floor(limit) || 0, MAX_SEARCH_LIMIT));
}

/**
 * Find the live entities nearest to a vector that match every filter, best first,
 * each name once.
 *
 * An entity is compared by its own embedding. One that waits for it, after a change,
 * is compared by the embedding of its latest past version that has one. The filters
 * always look at the live version, and that is what is returned.
 *
 * - Up to 10,000 live entities match the filters: compare each. This is exact.
 * - More: ask the vector index. It knows no filter and also holds past versions, so
 *   ask it for more, step by step, while too few can be used, and then compare every
 *   match after all. The index is approximate, so it can miss a better match.
 *
 * Above 10,000, the entities that wait and the others are read one after the other, so
 * one that changes in between can be missing from that one result.
 *
 * Each query gets what is left of `timeout` ms as its limit in the database. Waiting
 * for a connection is outside that.
 *
 * @returns The entities, and whether the search did all of the above, in time. It
 *   cannot before Neo4j 5.18, which has no similarity functions. An empty result is
 *   not complete either while a matching entity has no embedding to compare.
 * @throws When nothing was found and that says nothing: a step failed or ended late, or
 *   no matching entity has an embedding to compare
 */
export async function findNearestEntities(
  session: Session,
  query: NearestEntitiesQuery,
  timeout: number
): Promise<{ found: NearestEntity[]; complete: boolean }> {
  const { vector, indexName } = query;
  const limit = searchLimit(query.limit);
  if (limit === 0) {
    return { found: [], complete: true };
  }

  const conditions = ['node.validTo IS NULL'];
  const parameters: Record<string, unknown> = {
    embedding: vector,
    minScore: query.minSimilarity ?? 0,
    limit: neo4j.int(limit),
  };
  if (query.includeNullDomain) {
    conditions.push('node.domain IS NULL');
  } else if (query.domain) {
    conditions.push('node.domain = $domain');
    parameters['domain'] = query.domain;
  }
  if (query.entityTypes && query.entityTypes.length > 0) {
    conditions.push('node.entityType IN $entityTypes');
    parameters['entityTypes'] = query.entityTypes;
  }
  const isMatch = conditions.join(' AND ');

  let complete = true;
  const deadline = Date.now() + timeout;
  const run = async (
    cypher: string,
    more: Record<string, unknown> = {},
    longest = timeout
  ): Promise<Neo4jRecord[]> => {
    const start = Date.now();
    const left = Math.min(longest, deadline - start);
    if (left <= 0) {
      throw searchError('Vector search: out of time', 'OutOfTime');
    }
    const result = await session.run(cypher, { ...parameters, ...more }, { timeout: left });
    if (Date.now() - start > left) {
      complete = false;
    }
    return result.records;
  };

  const readScoring = async (): Promise<{ similarity: string; isUsable: string }> => {
    const [index] = await run(
      'SHOW VECTOR INDEXES YIELD name, options WHERE name = $indexName',
      { indexName },
      COMPARE_TIMEOUT_MS
    );
    const indexConfig = index?.get('options')?.indexConfig ?? {};
    // The function the index uses, so that scores mean the same
    const similarity =
      SIMILARITY_FUNCTIONS[String(indexConfig['vector.similarity_function']).toUpperCase()];
    const dimensions = indexConfig['vector.dimensions'];
    if (!similarity || (dimensions != null && Number(dimensions) !== vector.length)) {
      throw searchError('Vector search: no such index for this vector', 'NoUsableIndex');
    }
    // The functions refuse a vector of another size, and cosine one of zeros only,
    // and one would fail the query. The index leaves those out, and so does this.
    const isUsable =
      similarity === SIMILARITY_FUNCTIONS['COSINE']
        ? 'size(stored) = $dimensions AND any(x IN stored WHERE x <> 0)'
        : 'size(stored) = $dimensions';
    return { similarity, isUsable };
  };
  let scoring: ReturnType<typeof readScoring> | undefined;

  /** Exact scores of every match, or of those that wait for an embedding. */
  const compare = async (which: 'all' | 'waiting'): Promise<NearestEntity[]> => {
    scoring ??= readScoring();
    const { similarity, isUsable } = await scoring;
    const records = await run(
      `
      MATCH (node:Entity)
      WHERE ${isMatch} ${which === 'waiting' ? 'AND node.embedding IS NULL' : ''}
      WITH node, ${STORED} AS stored
      WITH node, CASE WHEN ${isUsable} THEN ${similarity}(stored, $embedding) END AS score
      WHERE score >= $minScore
      ${BEST_PER_NAME}
      `,
      { dimensions: neo4j.int(vector.length) },
      COMPARE_TIMEOUT_MS
    );
    return records.map(toNearestEntity);
  };

  const askIndex = async (candidates: number): Promise<NearestEntity[]> => {
    const records = await run(
      `
      CALL db.index.vector.queryNodes($indexName, $candidates, $embedding)
      YIELD node, score
      WHERE node:Entity AND score >= $minScore AND ${isMatch}
      ${BEST_PER_NAME}
      `,
      { indexName, candidates: neo4j.int(candidates) }
    );
    return records.map(toNearestEntity);
  };

  /** How many entities match, and how many of them can be compared with the query. */
  const countUsable = async (): Promise<{ matches: number; usable: number }> => {
    scoring ??= readScoring();
    const { isUsable } = await scoring;
    const [counted] = await run(
      `
      MATCH (node:Entity)
      WHERE ${isMatch}
      WITH ${STORED} AS stored
      RETURN count(*) AS matches, count(CASE WHEN ${isUsable} THEN 1 END) AS usable
      `,
      { dimensions: neo4j.int(vector.length) },
      COMPARE_TIMEOUT_MS
    );
    return {
      matches: Number(counted?.get('matches') ?? 0),
      usable: Number(counted?.get('usable') ?? 0),
    };
  };

  /** What to do when a step fails: go on, with less. */
  const without =
    (step: string) =>
    (error: unknown): null => {
      logger.warn(`Vector search: could not ${step}`, errorCode(error));
      complete = false;
      return null;
    };

  const matches = await run(
    `
    MATCH (node:Entity)
    WHERE ${isMatch}
    WITH node LIMIT ${MAX_COMPARED + 1}
    RETURN count(node) AS matches
    `,
    {},
    COMPARE_TIMEOUT_MS
  ).then(records => Number(records[0]?.get('matches')), without('count the matching entities'));
  const fewMatches = matches !== null && matches <= MAX_COMPARED;

  const search = async (): Promise<NearestEntity[]> => {
    const compareAll = () => compare('all').catch(without('compare the matching entities'));
    if (fewMatches) {
      const compared = await compareAll();
      if (compared) {
        return compared;
      }
    }

    // The index can only offer entities that have an embedding of their own.
    const waiting = fewMatches
      ? null
      : await compare('waiting').catch(without('compare the entities that wait for an embedding'));
    const byName = new Map<unknown, NearestEntity>();
    const keepBetter = (entity: NearestEntity): void => {
      const other = byName.get(entity.properties['name']);
      if (!other || byBest(entity, other) < 0) {
        byName.set(entity.properties['name'], entity);
      }
    };
    const best = () => [...byName.values()].sort(byBest).slice(0, limit);
    waiting?.forEach(keepBetter);

    const offered = new Set<unknown>();
    for (const candidates of INDEX_STEPS.filter(size => size >= limit)) {
      const entities = await askIndex(candidates).catch(without('ask the vector index'));
      if (!entities) {
        break;
      }
      for (const entity of entities) {
        offered.add(entity.properties['name']);
        keepBetter(entity);
      }
      if (offered.size >= limit) {
        return best();
      }
    }

    const compared = fewMatches ? null : await compareAll();
    if (compared) {
      return compared;
    }
    complete = false;
    logger.warn(`Vector search: found ${byName.size} of ${limit}; there may be more matches`);
    return best();
  };

  const found = await search();
  if (found.length === 0 && matches !== 0) {
    // Is that an answer, or was there nothing to compare, or no time or way to do it?
    const counted = complete ? await countUsable() : null;
    if (!complete || !counted?.usable) {
      throw searchError('Vector search: nothing found, and not everything compared', 'NoAnswer');
    }
    if (counted.usable < counted.matches) {
      complete = false;
    }
  }
  return { found, complete };
}

/** The order of `BEST_PER_NAME`: by score, then the newest, then by element id. */
function byBest(a: NearestEntity, b: NearestEntity): number {
  const validFrom = ({ properties }: NearestEntity) => Number(properties['validFrom'] ?? 0);
  return b.score - a.score || validFrom(b) - validFrom(a) || (a.nodeId > b.nodeId ? -1 : 1);
}

function searchError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

function toNearestEntity(record: Neo4jRecord): NearestEntity {
  return {
    properties: record.get('properties'),
    nodeId: record.get('nodeId'),
    score: record.get('score'),
  };
}
