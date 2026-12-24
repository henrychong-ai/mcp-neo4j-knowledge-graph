import neo4j, { type Session } from 'neo4j-driver';

import { logger } from '../../utils/logger.js';

export const VECTOR_INDEX_NAME = 'entity_embeddings';

/** Up to this many entities, a filtered search compares every one instead of asking the index. */
const MAX_COMPARED_FIRST = 10_000;

/** The most candidates the index is asked for, unless the limit itself is higher. */
const MAX_INDEX_CANDIDATES = 10_000;

/** Counting and comparing read the matching entities, so a huge graph needs a time limit. */
const COMPARE_TIMEOUT_MS = 15_000;

const SIMILARITY_FUNCTIONS: Record<string, string> = {
  COSINE: 'vector.similarity.cosine',
  EUCLIDEAN: 'vector.similarity.euclidean',
};

export interface NearestEntitiesQuery {
  vector: number[];
  limit: number;
  minSimilarity?: number | undefined;
  entityTypes?: string[] | undefined;
  domain?: string | undefined;
  /** Only entities without a domain; `domain` is then ignored. */
  includeNullDomain?: boolean | undefined;
}

export interface NearestEntity {
  name: string;
  entityType: string;
  /** Id of the version that matched; null on an entity from before versioning. */
  id: string | null;
  score: number;
}

/**
 * Find the live entities nearest to a vector that match every filter, best first,
 * each name once.
 *
 * The vector index knows no filter, and it also holds the past versions of each
 * entity, so its nearest `limit` nodes can contain few usable ones, or none.
 *
 * - A filter that matches few entities: compare the vector with each. This is exact.
 * - Otherwise: ask the index, and ask for ten times more while too few are usable.
 * - If the index runs out, or reaches its cap: compare with every match after all.
 *
 * Every step is bounded. When the last one fails, on a huge graph or on Neo4j
 * before 5.18, which has no similarity functions, the result can be short.
 *
 * @throws When the index query fails
 */
export async function findNearestEntities(
  session: Session,
  query: NearestEntitiesQuery,
  timeout: number
): Promise<NearestEntity[]> {
  const { vector, limit } = query;
  const minScore = query.minSimilarity ?? 0;
  const parameters: Record<string, unknown> = { embedding: vector, minScore };

  const conditions = ['node.validTo IS NULL'];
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
  const filtered = conditions.length > 1;
  const compareTimeout = { timeout: Math.min(COMPARE_TIMEOUT_MS, timeout) };

  const matchesFewEntities = async (): Promise<boolean> => {
    try {
      const result = await session.run(
        `
        MATCH (node:Entity)
        WHERE ${isMatch} AND node.embedding IS NOT NULL
        WITH node LIMIT $most
        RETURN count(node) AS matches
        `,
        { ...parameters, most: neo4j.int(MAX_COMPARED_FIRST + 1) },
        compareTimeout
      );
      return Number(result.records[0]?.get('matches')) <= MAX_COMPARED_FIRST;
    } catch (error) {
      logger.warn('Vector search: could not count the matching entities', error);
      return false;
    }
  };

  /** Exact, with the function the index uses, so scores mean the same. Null when not possible. */
  const compareWithEveryMatch = async (): Promise<NearestEntity[] | null> => {
    try {
      const index = await session.run(
        'SHOW VECTOR INDEXES YIELD name, options WHERE name = $name',
        { name: VECTOR_INDEX_NAME },
        compareTimeout
      );
      const indexConfig = index.records[0]?.get('options')?.indexConfig ?? {};
      const similarity =
        SIMILARITY_FUNCTIONS[String(indexConfig['vector.similarity_function']).toUpperCase()];
      const dimensions = indexConfig['vector.dimensions'];
      // A vector that does not fit the index is for the index query to refuse.
      if (!similarity || (dimensions != null && Number(dimensions) !== vector.length)) {
        return null;
      }

      // The similarity functions refuse a vector of another size, or of zeros only,
      // and one would fail the query. The index leaves it out, and so does this.
      const result = await session.run(
        `
        MATCH (node:Entity)
        WHERE ${isMatch} AND node.embedding IS NOT NULL
        WITH node, node.embedding AS stored
        WITH node, CASE
            WHEN size(stored) = $dimensions AND any(x IN stored WHERE x <> 0)
              THEN ${similarity}(stored, $embedding)
          END AS score
        WHERE score >= $minScore
        WITH node, score ORDER BY score DESC
        WITH node.name AS name,
          head(collect({ id: node.id, entityType: node.entityType, score: score })) AS best
        RETURN name, best.entityType AS entityType, best.id AS id, best.score AS score
        ORDER BY score DESC
        LIMIT $limit
        `,
        { ...parameters, dimensions: neo4j.int(vector.length), limit: neo4j.int(limit) },
        compareTimeout
      );
      return result.records.map(toNearestEntity);
    } catch (error) {
      logger.warn('Vector search: could not compare with every matching entity', error);
      return null;
    }
  };

  const compareFirst = filtered && (await matchesFewEntities());
  if (compareFirst) {
    const compared = await compareWithEveryMatch();
    if (compared) {
      return compared;
    }
  }

  let found: NearestEntity[] = [];
  let candidates = filtered ? Math.max(limit, Math.min(limit * 10, MAX_INDEX_CANDIDATES)) : limit;
  for (;;) {
    const { records } = await session.run(
      `
      CALL db.index.vector.queryNodes('${VECTOR_INDEX_NAME}', $candidates, $embedding)
      YIELD node, score
      RETURN node.name AS name, node.entityType AS entityType, node.id AS id, score,
        score >= $minScore AND ${isMatch} AS matches
      ORDER BY score DESC
      `,
      { ...parameters, candidates: neo4j.int(candidates) },
      { timeout }
    );

    const byName = new Map<string, NearestEntity>();
    for (const record of records) {
      if (record.get('matches') === true && !byName.has(record.get('name'))) {
        byName.set(record.get('name'), toNearestEntity(record));
      }
    }
    found = [...byName.values()].slice(0, limit);

    const lowestScore = records.at(-1)?.get('score');
    if (found.length >= limit || lowestScore < minScore) {
      return found;
    }
    if (records.length < candidates || !(candidates < MAX_INDEX_CANDIDATES)) {
      break;
    }
    candidates = Math.min(candidates * 10, MAX_INDEX_CANDIDATES);
  }

  // Fewer rows than asked for does not prove that the index holds no more: its
  // search is approximate. It does mean a small index, which is quick to compare.
  const compared = compareFirst ? null : await compareWithEveryMatch();
  if (compared) {
    return compared;
  }
  logger.warn(`Vector search: found ${found.length} of ${limit}; there may be more matches`);
  return found;
}

function toNearestEntity(record: { get: (key: string) => unknown }): NearestEntity {
  return {
    name: record.get('name') as string,
    entityType: record.get('entityType') as string,
    id: (record.get('id') as string | null) ?? null,
    score: record.get('score') as number,
  };
}
