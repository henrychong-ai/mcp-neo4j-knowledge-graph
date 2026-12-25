import { vi } from 'vitest';

/**
 * Settings that a search reads from the environment, as the tests expect them: no
 * embedding service, so that only the test itself makes embeddings, and the default
 * time limit. Undo it with `vi.unstubAllEnvs()`.
 */
export function stubSearchSettings(): void {
  vi.stubEnv('MOCK_EMBEDDINGS', '');
  vi.stubEnv('EMBEDDING_API_KEY', '');
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubEnv('NEO4J_TX_TIMEOUT_MS', '60000');
}
