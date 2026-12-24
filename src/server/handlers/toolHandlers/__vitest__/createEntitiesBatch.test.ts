import { afterEach, describe, it, expect, vi } from 'vitest';
import { handleCreateEntitiesBatch } from '../createEntitiesBatch.js';

describe('handleCreateEntitiesBatch', () => {
  it('should call createEntitiesBatch with the correct arguments', async () => {
    // Arrange
    const mockResult = {
      successful: [{ name: 'Entity1' }, { name: 'Entity2' }],
      failed: [],
      totalTimeMs: 100,
      avgTimePerItemMs: 50,
    };
    const mockCreateEntitiesBatch = vi.fn().mockResolvedValue(mockResult);

    const mockKnowledgeGraphManager = {
      createEntitiesBatch: mockCreateEntitiesBatch,
    };

    const args = {
      entities: [
        { name: 'Entity1', entityType: 'Person', observations: ['Observation 1'] },
        { name: 'Entity2', entityType: 'Thing', observations: ['Observation 2'] },
      ],
      config: { maxBatchSize: 50 },
    };

    // Act
    const result = await handleCreateEntitiesBatch(args, mockKnowledgeGraphManager);

    // Assert
    expect(mockCreateEntitiesBatch).toHaveBeenCalledWith(args.entities, args.config);
    expect(result.content[0].type).toBe('text');
    expect(JSON.parse(result.content[0].text)).toEqual(mockResult);
  });

  it('should handle batch without config parameter', async () => {
    // Arrange
    const mockResult = {
      successful: [{ name: 'Entity1' }],
      failed: [],
      totalTimeMs: 50,
      avgTimePerItemMs: 50,
    };
    const mockCreateEntitiesBatch = vi.fn().mockResolvedValue(mockResult);

    const mockKnowledgeGraphManager = {
      createEntitiesBatch: mockCreateEntitiesBatch,
    };

    const args = {
      entities: [{ name: 'Entity1', entityType: 'Person', observations: ['Test'] }],
    };

    // Act
    const result = await handleCreateEntitiesBatch(args, mockKnowledgeGraphManager);

    // Assert
    expect(mockCreateEntitiesBatch).toHaveBeenCalledWith(args.entities, undefined);
    expect(result.content[0].type).toBe('text');
    expect(JSON.parse(result.content[0].text)).toEqual(mockResult);
  });

  describe('size warnings', () => {
    const big = (name: string) => ({
      name,
      entityType: 'note',
      observations: ['z'.repeat(800)],
    });
    /** A manager over a graph that already holds `stored`. */
    const managerWith = (
      result: { successful: unknown[]; failed: unknown[] },
      ...stored: { name: string }[]
    ) => ({
      createEntitiesBatch: vi.fn().mockResolvedValue(result),
      openNodes: vi.fn(async (names: string[]) => ({
        entities: stored.filter(entity => names.includes(entity.name)),
        relations: [],
      })),
    });
    const warnedNames = async (entities: unknown[], manager: unknown) => {
      vi.stubEnv('MAX_MCP_OUTPUT_TOKENS', '300');
      const response = await handleCreateEntitiesBatch({ entities }, manager);
      const { warnings = [] } = JSON.parse(response.content[0].text);
      return warnings.map((warning: { name: string }) => warning.name);
    };

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it('sizes what it wrote without reading it back', async () => {
      const entities = [big('Big'), { name: 'Small', entityType: 'note', observations: ['x'] }];
      const manager = managerWith({ successful: entities, failed: [] }, ...entities);

      expect(await warnedNames(entities, manager)).toEqual(['Big']);
      expect(manager.openNodes).not.toHaveBeenCalled();
    });

    it('reads back an entity whose stored observations the call left alone', async () => {
      const bare = { name: 'Kept', entityType: 'note', observations: [] };
      const entities = [big('Big'), bare];
      const manager = managerWith({ successful: entities, failed: [] }, big('Kept'));

      expect(await warnedNames(entities, manager)).toEqual(['Big', 'Kept']);
      expect(manager.openNodes).toHaveBeenCalledExactlyOnceWith(['Kept']);
    });

    it('reads back an entity that was not written', async () => {
      const small = { name: 'Failed', entityType: 'note', observations: ['x'] };
      const manager = managerWith(
        { successful: [], failed: [{ item: small, error: 'no' }] },
        big('Failed')
      );

      expect(await warnedNames([small], manager)).toEqual(['Failed']);
    });
  });
});
