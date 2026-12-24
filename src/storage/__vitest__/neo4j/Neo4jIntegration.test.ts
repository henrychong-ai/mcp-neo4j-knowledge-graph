/**
 * @vitest-environment node
 */
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { connectLiveDatabase, liveDatabaseEnabled } from '../../../__test-utils__/liveDatabase.js';
import type { Neo4jConnectionManager } from '../../neo4j/Neo4jConnectionManager';
import { Neo4jSchemaManager } from '../../neo4j/Neo4jSchemaManager';

// Skip integration tests unless TEST_INTEGRATION=true
const describeIntegration = liveDatabaseEnabled ? describe : describe.skip;

describeIntegration('Neo4j Integration Test', () => {
  let connectionManager: Neo4jConnectionManager;
  let schemaManager: Neo4jSchemaManager;

  beforeAll(() => {
    connectionManager = connectLiveDatabase();
    schemaManager = new Neo4jSchemaManager(connectionManager);
  });

  afterAll(async () => {
    await connectionManager.close();
  });

  it('should connect to Neo4j database', async () => {
    const session = await connectionManager.getSession();
    const result = await session.run('RETURN 1 as value');
    await session.close();

    expect(result.records[0].get('value').toNumber()).toBe(1);
  });

  it('should execute schema operations', async () => {
    // Should not throw an exception
    await expect(schemaManager.createEntityConstraints()).resolves.not.toThrow();

    // Verify constraint exists
    const session = await connectionManager.getSession();
    const result = await session.run('SHOW CONSTRAINTS WHERE name = $name', {
      name: 'entity_name',
    });
    await session.close();

    expect(result.records.length).toBeGreaterThan(0);
  });

  it('should create vector index', async () => {
    // Create a test vector index
    await expect(
      schemaManager.createVectorIndex('test_vector_index', 'TestEntity', 'embedding', 128)
    ).resolves.not.toThrow();

    // It reads as existing once it is ONLINE, shortly after it is created
    await expect
      .poll(() => schemaManager.vectorIndexExists('test_vector_index'), { timeout: 10_000 })
      .toBe(true);
    await schemaManager.dropIndexIfExists('test_vector_index');
  });
});
