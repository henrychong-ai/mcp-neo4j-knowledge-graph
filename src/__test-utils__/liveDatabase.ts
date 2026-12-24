import { randomUUID } from 'node:crypto';

import { Neo4jConnectionManager } from '../storage/neo4j/Neo4jConnectionManager.js';

/** Live-database suites run only when this is on: `pnpm test:integration`. */
export const liveDatabaseEnabled = process.env.TEST_INTEGRATION === 'true';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Connection settings for the throwaway test database.
 *
 * The suites write, delete and repair data, so any host other than this machine
 * is refused. There is no override: use a local container, or a local forward to
 * a database you are willing to lose.
 */
export function liveDatabaseConfig(env: NodeJS.ProcessEnv = process.env) {
  const uri = env.NEO4J_URI ?? 'bolt://localhost:7687';
  const { hostname } = new URL(uri);
  if (!LOOPBACK_HOSTS.has(hostname)) {
    throw new Error('Live-database tests only run against a database on this machine');
  }
  return {
    uri,
    username: env.NEO4J_USERNAME ?? 'neo4j',
    password: env.NEO4J_PASSWORD ?? 'memento_password',
    database: env.NEO4J_DATABASE ?? 'neo4j',
    vectorIndexName: env.NEO4J_VECTOR_INDEX ?? 'entity_embeddings',
    vectorDimensions: Number(env.NEO4J_VECTOR_DIMENSIONS ?? 1536),
    similarityFunction: 'cosine' as const,
  };
}

export function connectLiveDatabase(): Neo4jConnectionManager {
  return new Neo4jConnectionManager(liveDatabaseConfig());
}

/** Names no other test uses, so suites can share one database. */
export function uniqueName(label: string): string {
  return `it-${label}-${randomUUID().slice(0, 8)}`;
}
