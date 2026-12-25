import neo4j, { type Record as Neo4jRecord, type Session } from 'neo4j-driver';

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

/** A name can still have several live versions, from before v2.12.0: keep the best. */
const BEST_PER_NAME = `
  WITH node, score ORDER BY score DESC LIMIT ${MAX_COMPARED}
  WITH node.name AS name, collect({ node: node, score: score })[0] AS best
  WITH best.node AS node, best.score AS score ORDER BY score DESC LIMIT $limit
  RETURN node {.*, embedding: null} AS properties, score`;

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
 * All queries together end within `timeout` ms.
 *
 * @returns The entities, and whether the search did all of the above. It cannot when
 *   a step runs out of time, or before Neo4j 5.18, which has no similarity functions.
 * @throws When the vector index is needed and cannot answer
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

  const deadline = Date.now() + timeout;
  const run = async (
    cypher: string,
    more: Record<string, unknown> = {},
    longest = timeout
  ): Promise<Neo4jRecord[]> => {
    const left = Math.min(longest, deadline - Date.now());
    if (left <= 0) {
      throw new Error('Vector search: out of time');
    }
    return (await session.run(cypher, { ...parameters, ...more }, { timeout: left })).records;
  };

  /** Exact scores of every match, or of those that wait for an embedding. */
  const compare = async (which: 'all' | 'waiting'): Promise<NearestEntity[]> => {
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
      throw new Error(`the index ${indexName} does not exist, or not for this vector`);
    }
    // The functions refuse a vector of another size, and cosine one of zeros only,
    // and one would fail the query. The index leaves those out, and so does this.
    const isUsable =
      similarity === SIMILARITY_FUNCTIONS['COSINE']
        ? 'size(stored) = $dimensions AND any(x IN stored WHERE x <> 0)'
        : 'size(stored) = $dimensions';
    const records = await run(
      `
      MATCH (node:Entity)
      WHERE ${isMatch} ${which === 'waiting' ? 'AND node.embedding IS NULL' : ''}
      WITH node, coalesce(node.embedding, COLLECT {
        MATCH (past:Entity {name: node.name})
        WHERE node.embedding IS NULL AND past.validTo IS NOT NULL AND past.embedding IS NOT NULL
        RETURN past.embedding ORDER BY past.validTo DESC LIMIT 1
      }[0]) AS stored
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
      WHERE score >= $minScore AND ${isMatch}
      ${BEST_PER_NAME}
      `,
      { indexName, candidates: neo4j.int(candidates) }
    );
    return records.map(toNearestEntity);
  };

  let complete = true;
  /** What to do when a step fails: go on, with less. */
  const without =
    (step: string) =>
    (error: unknown): null => {
      logger.warn(`Vector search: could not ${step}`, error);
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
  if (fewMatches) {
    const compared = await compare('all').catch(without('compare the matching entities'));
    if (compared) {
      return { found: compared, complete };
    }
  }

  // The index can only offer entities that have an embedding of their own.
  const waiting = fewMatches
    ? null
    : await compare('waiting').catch(without('compare the entities that wait for an embedding'));
  let offered: NearestEntity[] = [];
  for (const candidates of INDEX_STEPS.filter(size => size >= limit)) {
    try {
      offered = await askIndex(candidates);
    } catch (error) {
      if (offered.length === 0) {
        throw error;
      }
      without('ask the index for more')(error);
      break;
    }
    if (offered.length >= limit) {
      return { found: best(offered, waiting ?? [], limit), complete };
    }
  }

  const compared = fewMatches
    ? null
    : await compare('all').catch(without('compare the matching entities'));
  if (compared) {
    return { found: compared, complete };
  }
  const found = best(offered, waiting ?? [], limit);
  logger.warn(`Vector search: found ${found.length} of ${limit}; there may be more matches`);
  return { found, complete: false };
}

/** Best first, and each name once. */
function best(offered: NearestEntity[], waiting: NearestEntity[], limit: number): NearestEntity[] {
  const byName = new Map<unknown, NearestEntity>();
  for (const entity of [...offered, ...waiting].sort((a, b) => b.score - a.score)) {
    if (!byName.has(entity.properties['name'])) {
      byName.set(entity.properties['name'], entity);
    }
  }
  return [...byName.values()].slice(0, limit);
}

function toNearestEntity(record: Neo4jRecord): NearestEntity {
  return { properties: record.get('properties'), score: record.get('score') };
}
