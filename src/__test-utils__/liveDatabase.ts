import { randomUUID } from 'node:crypto';

import { Neo4jConnectionManager } from '../storage/neo4j/Neo4jConnectionManager.js';

/** Live-database suites run only when this is on: `pnpm test:integration`. */
export const liveDatabaseEnabled = process.env.TEST_INTEGRATION === 'true';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Connection settings for the throwaway test database.
 *
 * The suites write, delete and repair data across the whole database. They read
 * only `TEST_NEO4J_*`, never the `NEO4J_*` settings a real graph uses (`.env`
 * included), and refuse anything but a direct connection to this machine.
 */
export function liveDatabaseConfig(env: NodeJS.ProcessEnv = process.env) {
  const uri = env.TEST_NEO4J_URI;
  if (!uri) {
    throw new Error('Set TEST_NEO4J_URI to a throwaway database: these tests delete data');
  }
  const { hostname, protocol } = new URL(uri);
  if (protocol !== 'bolt:' || !LOOPBACK_HOSTS.has(hostname)) {
    throw new Error('Live-database tests only run over bolt:// against this machine');
  }
  return {
    uri,
    username: 'neo4j',
    password: env.TEST_NEO4J_PASSWORD ?? 'memento_password',
    database: 'neo4j',
    vectorIndexName: 'entity_embeddings',
    vectorDimensions: 1536,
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
