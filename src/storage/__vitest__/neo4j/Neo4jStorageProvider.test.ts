/**
 * @vitest-environment node
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { Neo4jStorageProvider } from '../../neo4j/Neo4jStorageProvider';
import { Neo4jConfig } from '../../neo4j/Neo4jConfig';
import { KnowledgeGraph, Entity } from '../../../KnowledgeGraphManager';
import { Relation } from '../../../types/relation';

// Mock neo4j driver
vi.mock('neo4j-driver', () => {
  const mockDriverFn = vi.fn();

  // Mock Integer class implementation
  class Integer {
    low: number;
    high: number;

    constructor(low: number, high: number = 0) {
      this.low = low;
      this.high = high;
    }

    toNumber(): number {
      return this.low;
    }

    toString(): string {
      return String(this.low);
    }
  }

  // Mock int function
  const mockInt = (value: number): Integer => {
    return new Integer(value);
  };

  // Mock isInt function
  const mockIsInt = (value: unknown): value is Integer => {
    return value instanceof Integer;
  };

  return {
    default: {
      auth: {
        basic: vi.fn().mockReturnValue('mock-auth'),
      },
      driver: mockDriverFn,
      int: mockInt,
      types: {
        Integer,
      },
    },
    isInt: mockIsInt,
  };
});

// Mock the Neo4jConnectionManager
vi.mock('../../neo4j/Neo4jConnectionManager', () => {
  return {
    Neo4jConnectionManager: vi.fn().mockImplementation(function () {
      return {
        getSession: vi.fn().mockResolvedValue({
          beginTransaction: vi.fn().mockReturnValue({
            run: vi.fn().mockImplementation((query = '') => {
              const text = String(query);
              // v2.9.0 shared versioning helper probes. Answered specifically so
              // the default record below keeps its original meaning for every
              // other query in this fixture.
              if (text.includes('RETURN DISTINCT name AS name')) {
                // No pre-existing live version => createEntities takes the
                // fresh-CREATE path rather than the upsert path.
                return Promise.resolve({ records: [] });
              }
              if (text.includes('count(r) AS relCount')) {
                return Promise.resolve({ records: [] });
              }
              if (text.includes('AS versions')) {
                return Promise.resolve({
                  records: [
                    {
                      get: vi.fn().mockImplementation(key => {
                        if (key === 'name') {
                          return 'test-entity';
                        }
                        if (key === 'versions') {
                          return [
                            {
                              id: 'test-id',
                              entityType: 'test',
                              domain: null,
                              observations: JSON.stringify(['test observation']),
                              version: 1,
                              createdAt: 1234567890,
                              validFrom: 1234567890,
                            },
                          ];
                        }
                        return null;
                      }),
                    },
                  ],
                });
              }
              return Promise.resolve({
                records: [
                  {
                    get: vi.fn().mockImplementation(key => {
                      if (key === 'e') {
                        return {
                          properties: {
                            id: 'test-id',
                            name: 'test-entity',
                            entityType: 'test',
                            observations: JSON.stringify(['test observation']),
                            version: 1,
                            createdAt: 1234567890,
                            updatedAt: 1234567890,
                            validFrom: 1234567890,
                            validTo: null,
                          },
                        };
                      } else if (key === 'r') {
                        return {
                          properties: {
                            id: 'relation-id',
                            relationType: 'test-relation',
                            strength: 0.5,
                            confidence: 0.8,
                            metadata: null,
                            version: 1,
                            createdAt: 1234567890,
                            updatedAt: 1234567890,
                            validFrom: 1234567890,
                            validTo: null,
                          },
                        };
                      } else if (key === 'from') {
                        return {
                          properties: {
                            name: 'entity1',
                            id: 'from-id',
                          },
                        };
                      } else if (key === 'to') {
                        return {
                          properties: {
                            name: 'entity2',
                            id: 'to-id',
                          },
                        };
                      } else if (key === 'fromName') {
                        return 'entity1';
                      } else if (key === 'toName') {
                        return 'entity2';
                      } else if (key === 'score') {
                        return 0.95;
                      } else if (key === 'outgoing') {
                        // Return an empty array by default, or add mock outgoing relationships
                        return [
                          {
                            rel: {
                              properties: {
                                id: 'out-rel-id',
                                relationType: 'test-relation',
                                strength: 0.5,
                                confidence: 0.8,
                                metadata: null,
                                version: 1,
                                createdAt: 1234567890,
                              },
                            },
                            to: {
                              properties: {
                                id: 'to-id',
                                name: 'entity2',
                              },
                            },
                          },
                        ];
                      } else if (key === 'incoming') {
                        // Return an empty array by default, or add mock incoming relationships
                        return [
                          {
                            rel: {
                              properties: {
                                id: 'in-rel-id',
                                relationType: 'test-relation',
                                strength: 0.5,
                                confidence: 0.8,
                                metadata: null,
                                version: 1,
                                createdAt: 1234567890,
                              },
                            },
                            from: {
                              properties: {
                                id: 'from-id',
                                name: 'entity1',
                              },
                            },
                          },
                        ];
                      }
                      return null;
                    }),
                  },
                ],
              });
            }),
            commit: vi.fn().mockResolvedValue(undefined),
            rollback: vi.fn().mockResolvedValue(undefined),
          }),
          close: vi.fn().mockResolvedValue(undefined),
        }),
        executeQuery: vi.fn().mockImplementation(function () {
          return {
            records: [
              {
                get: vi.fn().mockImplementation(key => {
                  if (key === 'e') {
                    return {
                      properties: {
                        id: 'test-id',
                        name: 'test-entity',
                        entityType: 'test',
                        observations: JSON.stringify(['test observation']),
                        version: 1,
                        createdAt: 1234567890,
                        updatedAt: 1234567890,
                        validFrom: 1234567890,
                        validTo: null,
                      },
                    };
                  } else if (key === 'r') {
                    return {
                      properties: {
                        id: 'relation-id',
                        relationType: 'test-relation',
                        strength: 0.5,
                        confidence: 0.8,
                        metadata: null,
                        version: 1,
                        createdAt: 1234567890,
                        updatedAt: 1234567890,
                        validFrom: 1234567890,
                        validTo: null,
                      },
                    };
                  } else if (key === 'from') {
                    return {
                      properties: {
                        name: 'entity1',
                        id: 'from-id',
                      },
                    };
                  } else if (key === 'to') {
                    return {
                      properties: {
                        name: 'entity2',
                        id: 'to-id',
                      },
                    };
                  } else if (key === 'fromName') {
                    return 'entity1';
                  } else if (key === 'toName') {
                    return 'entity2';
                  } else if (key === 'score') {
                    return 0.95;
                  } else if (key === 'outgoing') {
                    // Return an empty array by default, or add mock outgoing relationships
                    return [
                      {
                        rel: {
                          properties: {
                            id: 'out-rel-id',
                            relationType: 'test-relation',
                            strength: 0.5,
                            confidence: 0.8,
                            metadata: null,
                            version: 1,
                            createdAt: 1234567890,
                          },
                        },
                        to: {
                          properties: {
                            id: 'to-id',
                            name: 'entity2',
                          },
                        },
                      },
                    ];
                  } else if (key === 'incoming') {
                    // Return an empty array by default, or add mock incoming relationships
                    return [
                      {
                        rel: {
                          properties: {
                            id: 'in-rel-id',
                            relationType: 'test-relation',
                            strength: 0.5,
                            confidence: 0.8,
                            metadata: null,
                            version: 1,
                            createdAt: 1234567890,
                          },
                        },
                        from: {
                          properties: {
                            id: 'from-id',
                            name: 'entity1',
                          },
                        },
                      },
                    ];
                  }
                  return null;
                }),
              },
            ],
          };
        }),
        close: vi.fn().mockResolvedValue(undefined),
      };
    }),
  };
});

// Mock the Neo4jSchemaManager
vi.mock('../../neo4j/Neo4jSchemaManager', () => {
  return {
    Neo4jSchemaManager: vi.fn().mockImplementation(function () {
      return {
        initializeSchema: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
      };
    }),
  };
});

describe('Neo4jStorageProvider', () => {
  let storageProvider: Neo4jStorageProvider;
  let mockConfig: Neo4jConfig;

  beforeEach(() => {
    vi.clearAllMocks();
    mockConfig = {
      uri: 'bolt://localhost:7687',
      username: 'neo4j',
      password: 'memento_password',
      database: 'neo4j',
      vectorIndexName: 'entity_embeddings',
      vectorDimensions: 1536,
      similarityFunction: 'cosine',
    };

    storageProvider = new Neo4jStorageProvider({ config: mockConfig });
  });

  afterEach(async () => {
    if (storageProvider && typeof storageProvider.close === 'function') {
      await storageProvider.close();
    }
  });

  // Basic tests for the StorageProvider interface methods

  describe('loadGraph', () => {
    it('should load the graph from Neo4j', async () => {
      const graph = await storageProvider.loadGraph();

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().executeQuery).toHaveBeenCalled();

      // Should return a valid graph
      expect(graph).toBeDefined();
      expect(graph.entities).toBeDefined();
      expect(graph.relations).toBeDefined();
    });
  });

  describe('saveGraph', () => {
    it('should save the graph to Neo4j', async () => {
      const mockGraph: KnowledgeGraph = {
        entities: [
          {
            name: 'test-entity',
            entityType: 'test',
            observations: ['test observation'],
          },
        ],
        relations: [],
      };

      await storageProvider.saveGraph(mockGraph);

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();
    });
  });

  describe('searchNodes', () => {
    it('should search for nodes matching a query', async () => {
      const result = await storageProvider.searchNodes('test');

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().executeQuery).toHaveBeenCalled();

      // Should return a valid graph
      expect(result).toBeDefined();
      expect(result.entities).toBeDefined();
    });

    it('matches observations stored as JSON text and as a list, each with its own pattern', async () => {
      await storageProvider.searchNodes('a "b"');

      const { calls } = vi.mocked(storageProvider.getConnectionManager().executeQuery).mock;
      const [query, parameters] = calls.find(([text]) => text.includes('$observationQuery')) ?? [];
      expect(query).toMatch(
        /WHEN e\.observations IS :: STRING NOT NULL\s+THEN e\.observations =~ \$observationQuery/
      );
      expect(query).toMatch(
        /WHEN e\.observations IS :: LIST<STRING>\s+THEN any\(o IN e\.observations WHERE o =~ \$query\)/
      );
      expect(parameters).toMatchObject({
        query: '(?ius).*a "b".*',
        observationQuery: String.raw`(?ius).*a \\"b\\".*`,
      });
    });
  });

  describe('openNodes', () => {
    it('should open nodes by name', async () => {
      const result = await storageProvider.openNodes(['test-entity']);

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().executeQuery).toHaveBeenCalled();

      // Should return a valid graph
      expect(result).toBeDefined();
      expect(result.entities).toBeDefined();
    });
  });

  describe('getEntityNamesMissingEmbeddings (v2.4.1)', () => {
    it('runs the IS NULL predicate Cypher and maps records to plain strings', async () => {
      // Override the connection manager mock for this test so the Cypher
      // hits a fresh executeQuery returning two name records.
      const cm = storageProvider.getConnectionManager();
      const exec = cm.executeQuery as unknown as ReturnType<typeof vi.fn>;
      exec.mockResolvedValueOnce({
        records: [
          { get: (k: string) => (k === 'name' ? 'orphan-A' : null) },
          { get: (k: string) => (k === 'name' ? 'orphan-B' : null) },
        ],
      });

      const names = await storageProvider.getEntityNamesMissingEmbeddings();

      expect(names).toEqual(['orphan-A', 'orphan-B']);
      const lastCall = exec.mock.calls.at(-1);
      expect(lastCall?.[0]).toMatch(/MATCH \(e:Entity\)/);
      expect(lastCall?.[0]).toMatch(/e\.embedding IS NULL/);
      expect(lastCall?.[0]).toMatch(/RETURN e\.name AS name/);
    });

    it('returns an empty array when no entities are missing embeddings', async () => {
      const cm = storageProvider.getConnectionManager();
      const exec = cm.executeQuery as unknown as ReturnType<typeof vi.fn>;
      exec.mockResolvedValueOnce({ records: [] });

      const names = await storageProvider.getEntityNamesMissingEmbeddings();
      expect(names).toEqual([]);
    });
  });

  describe('createEntities', () => {
    it('should create entities in Neo4j', async () => {
      const entities: Entity[] = [
        {
          name: 'test-entity',
          entityType: 'test',
          observations: ['test observation'],
        },
      ];

      const result = await storageProvider.createEntities(entities);

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();

      // Should return created entities with metadata
      expect(result).toHaveLength(1);
      expect(result[0].name).toBe('test-entity');
      // Check the entity has an ID property (we can't assert exact value as it's dynamic)
      expect(result[0]).toHaveProperty('id');
    });
  });

  describe('createRelations', () => {
    it('should create relations in Neo4j', async () => {
      const relations: Relation[] = [
        {
          from: 'entity1',
          to: 'entity2',
          relationType: 'test-relation',
        },
      ];

      const result = await storageProvider.createRelations(relations);

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();

      // Should return created relations with metadata
      expect(result).toHaveLength(1);
      expect(result[0].from).toBe('entity1');
      expect(result[0].to).toBe('entity2');
      // Check the relation has the properties we expect from Neo4j
      expect(result[0]).toHaveProperty('relationType', 'test-relation');
    });
  });

  describe('addObservations', () => {
    it('should add observations to entities', async () => {
      const observations = [
        {
          entityName: 'test-entity',
          contents: ['new observation'],
        },
      ];

      const result = await storageProvider.addObservations(observations);

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();

      // Should return added observations
      expect(result).toHaveLength(1);
      expect(result[0].entityName).toBe('test-entity');
      expect(result[0].addedObservations).toBeDefined();
    });
  });

  describe('deleteEntities', () => {
    it('should delete entities and their relations', async () => {
      await storageProvider.deleteEntities(['test-entity']);

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();
    });
  });

  describe('deleteObservations', () => {
    it('should delete observations from entities', async () => {
      const deletions = [
        {
          entityName: 'test-entity',
          observations: ['test observation'],
        },
      ];

      await storageProvider.deleteObservations(deletions);

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();
    });
  });

  describe('deleteRelations', () => {
    it('should delete relations from the graph', async () => {
      const relations: Relation[] = [
        {
          from: 'entity1',
          to: 'entity2',
          relationType: 'test-relation',
        },
      ];

      await storageProvider.deleteRelations(relations);

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();
    });
  });

  describe('getEntity', () => {
    it('should retrieve an entity by name', async () => {
      const entity = await storageProvider.getEntity('test-entity');

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().executeQuery).toHaveBeenCalled();

      // Should return the entity
      expect(entity).toBeDefined();
      expect(entity?.name).toBe('test-entity');
    });
  });

  // Optional methods tests

  describe('getRelation', () => {
    it('should retrieve a relation by source, target, and type', async () => {
      const relation = await storageProvider.getRelation('entity1', 'entity2', 'test-relation');

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().executeQuery).toHaveBeenCalled();

      // Should return the relation
      expect(relation).toBeDefined();
    });
  });

  describe('updateRelation', () => {
    it('should update an existing relation', async () => {
      const relation: Relation = {
        from: 'entity1',
        to: 'entity2',
        relationType: 'test-relation',
        strength: 0.8,
      };

      await storageProvider.updateRelation(relation);

      // Should have called the correct Cypher query
      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();
    });
  });

  // Temporal methods

  describe('getEntityHistory', () => {
    it('should retrieve entity version history', async () => {
      const history = await storageProvider.getEntityHistory('test-entity');

      expect(storageProvider.getConnectionManager().executeQuery).toHaveBeenCalled();
      expect(Array.isArray(history)).toBe(true);
    });
  });

  describe('getRelationHistory', () => {
    it('should retrieve relation version history', async () => {
      const history = await storageProvider.getRelationHistory(
        'entity1',
        'entity2',
        'test-relation'
      );

      expect(storageProvider.getConnectionManager().executeQuery).toHaveBeenCalled();
      expect(Array.isArray(history)).toBe(true);
    });
  });

  describe('getGraphAtTime', () => {
    it('should retrieve graph state at a specific timestamp', async () => {
      const timestamp = Date.now() - 86400000; // 1 day ago
      const graph = await storageProvider.getGraphAtTime(timestamp);

      expect(storageProvider.getConnectionManager().executeQuery).toHaveBeenCalled();
      expect(graph).toBeDefined();
      expect(graph.entities).toBeDefined();
      expect(graph.relations).toBeDefined();
    });
  });

  describe('getDecayedGraph', () => {
    it('should retrieve graph with confidence decay applied', async () => {
      const graph = await storageProvider.getDecayedGraph();

      expect(storageProvider.getConnectionManager().executeQuery).toHaveBeenCalled();
      expect(graph).toBeDefined();
      expect(graph.entities).toBeDefined();
      expect(graph.relations).toBeDefined();
    });
  });

  // Batch operations

  describe('createEntitiesBatch', () => {
    it('should create multiple entities in a batch', async () => {
      const entities: Entity[] = [
        { name: 'batch-entity-1', entityType: 'test', observations: ['obs1'] },
        { name: 'batch-entity-2', entityType: 'test', observations: ['obs2'] },
      ];

      const result = await storageProvider.createEntitiesBatch(entities);

      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();
      expect(result).toBeDefined();
      expect(result.successful).toBeDefined();
      expect(result.failed).toBeDefined();
    });

    it('should accept batch config options', async () => {
      const entities: Entity[] = [
        { name: 'batch-entity-1', entityType: 'test', observations: ['obs1'] },
      ];
      const config = { maxBatchSize: 50, enableParallel: true };

      const result = await storageProvider.createEntitiesBatch(entities, config);

      expect(result).toBeDefined();
    });
  });

  describe('createRelationsBatch', () => {
    it('should create multiple relations in a batch', async () => {
      const relations: Relation[] = [
        { from: 'entity1', to: 'entity2', relationType: 'KNOWS' },
        { from: 'entity2', to: 'entity3', relationType: 'WORKS_WITH' },
      ];

      const result = await storageProvider.createRelationsBatch(relations);

      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();
      expect(result).toBeDefined();
      expect(result.successful).toBeDefined();
      expect(result.failed).toBeDefined();
    });
  });

  describe('addObservationsBatch', () => {
    it('should add observations to multiple entities in a batch', async () => {
      const observations = [
        { entityName: 'entity1', contents: ['new obs 1'] },
        { entityName: 'entity2', contents: ['new obs 2'] },
      ];

      const result = await storageProvider.addObservationsBatch(observations);

      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();
      expect(result).toBeDefined();
      expect(result.successful).toBeDefined();
    });
  });

  describe('updateEntitiesBatch', () => {
    it('should update multiple entities in a batch', async () => {
      const updates = [
        { name: 'entity1', addObservations: ['added obs'] },
        { name: 'entity2', entityType: 'updated-type' },
      ];

      const result = await storageProvider.updateEntitiesBatch(updates);

      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();
      expect(result).toBeDefined();
      expect(result.successful).toBeDefined();
    });
  });

  // Embedding methods

  describe('getEntityEmbedding', () => {
    it('should retrieve entity embedding', async () => {
      await storageProvider.getEntityEmbedding('test-entity');

      expect(storageProvider.getConnectionManager().executeQuery).toHaveBeenCalled();
      // May return null or embedding object depending on mock
    });
  });

  describe('updateEntityEmbedding', () => {
    it('should update entity embedding', async () => {
      const embedding = {
        vector: new Array(1536).fill(0).map(() => Math.random()),
        model: 'text-embedding-3-small',
        lastUpdated: Date.now(),
      };

      await storageProvider.updateEntityEmbedding('test-entity', embedding);

      expect(storageProvider.getConnectionManager().getSession).toHaveBeenCalled();
    });

    // v2.3.1: provenance metadata stamping
    it('should pass model + generatedAt params to the Cypher write', async () => {
      // Capture the txc.run params on the next updateEntityEmbedding call
      const runSpy = vi.fn().mockResolvedValue({ records: [] });
      const sessionMock = {
        beginTransaction: vi.fn().mockReturnValue({
          run: runSpy,
          commit: vi.fn().mockResolvedValue(undefined),
          rollback: vi.fn().mockResolvedValue(undefined),
        }),
        close: vi.fn().mockResolvedValue(undefined),
      };
      vi.spyOn(storageProvider.getConnectionManager(), 'getSession').mockResolvedValueOnce(
        sessionMock as never
      );

      // 1536-length to satisfy the v2.6.0 dimension guard (config.vectorDimensions = 1536)
      const vector = Array.from({ length: 1536 }, (_, i) => (i === 0 ? 0.1 : 0.001));
      const embedding = {
        vector,
        model: 'text-embedding-3-small',
        lastUpdated: 1_700_000_000_000,
      };

      await storageProvider.updateEntityEmbedding('test-entity', embedding);

      // The write lock, then the write
      expect(runSpy).toHaveBeenCalledTimes(2);
      const [cypher, params] = runSpy.mock.calls[1] as [string, Record<string, unknown>];
      expect(cypher).toContain('e.embeddingModel = $model');
      expect(cypher).toContain('e.embeddingGeneratedAt = $generatedAt');
      expect(params.model).toBe('text-embedding-3-small');
      expect(params.generatedAt).toBe(1_700_000_000_000);
      expect(params.embedding).toEqual(vector);
    });

    it('falls back to current timestamp when embedding.lastUpdated is missing', async () => {
      const runSpy = vi.fn().mockResolvedValue({ records: [] });
      const sessionMock = {
        beginTransaction: vi.fn().mockReturnValue({
          run: runSpy,
          commit: vi.fn().mockResolvedValue(undefined),
          rollback: vi.fn().mockResolvedValue(undefined),
        }),
        close: vi.fn().mockResolvedValue(undefined),
      };
      vi.spyOn(storageProvider.getConnectionManager(), 'getSession').mockResolvedValueOnce(
        sessionMock as never
      );

      const before = Date.now();
      // lastUpdated omitted (cast to fit type, simulating callers passing a partial object).
      // 1536-length to satisfy the v2.6.0 dimension guard.
      const embedding = {
        vector: new Array(1536).fill(0.1) as number[],
        model: 'text-embedding-3-small',
      } as unknown as Parameters<typeof storageProvider.updateEntityEmbedding>[1];

      await storageProvider.updateEntityEmbedding('test-entity', embedding);
      const after = Date.now();

      const [, params] = runSpy.mock.calls[1] as [string, Record<string, unknown>];
      expect(params.generatedAt).toBeGreaterThanOrEqual(before);
      expect(params.generatedAt).toBeLessThanOrEqual(after);
    });

    // v2.6.0: write-path dimension guard — a mismatched vector (e.g. 1536-dim mock
    // into a 1024-dim store) must throw loudly BEFORE any DB work, never corrupt
    // the index silently.
    describe('dimension guard', () => {
      it('rejects a vector whose length != config.vectorDimensions, before any DB call', async () => {
        const getSessionSpy = vi.spyOn(storageProvider.getConnectionManager(), 'getSession');

        const embedding = {
          vector: new Array(1024).fill(0.1) as number[], // config expects 1536
          model: 'wrong-dim-model',
          lastUpdated: Date.now(),
        };

        await expect(
          storageProvider.updateEntityEmbedding('test-entity', embedding)
        ).rejects.toThrow(/dimension mismatch.*1024.*1536/i);
        expect(getSessionSpy).not.toHaveBeenCalled();
      });

      it('is inert when config.vectorDimensions is unset', async () => {
        // Simulate a config without a pinned dimension (runtime mutation; the
        // field is readonly at the type level only)
        (
          storageProvider as unknown as { config: { vectorDimensions?: number } }
        ).config.vectorDimensions = undefined;

        const embedding = {
          vector: [0.1, 0.2, 0.3],
          model: 'any-model',
          lastUpdated: Date.now(),
        };

        // Proceeds past the guard to the normal write path (mocked session)
        await expect(
          storageProvider.updateEntityEmbedding('test-entity', embedding)
        ).resolves.toBeUndefined();
      });
    });
  });

  // v2.7.0: semantic search ordering guarantee + min_similarity default

  describe('semanticSearch ordering (v2.7.0)', () => {
    const makeEntity = (name: string): Entity => ({
      name,
      entityType: 'test',
      observations: [],
    });

    const vectorRecord = (name: string, score: number) => ({
      get: (key: string) => {
        if (key === 'name') return name;
        if (key === 'entityType') return 'test';
        if (key === 'score') return score;
        if (key === 'matches') return true;
        return null;
      },
    });

    /** Session whose run() answers the direct queryNodes Cypher with ranked records */
    const mockSessionWithVectorResults = (records: ReturnType<typeof vectorRecord>[]) => {
      const run = vi.fn().mockImplementation((query: string) => {
        if (typeof query === 'string' && query.includes('db.index.vector.queryNodes')) {
          return Promise.resolve({ records });
        }
        return Promise.resolve({ records: [] });
      });
      vi.spyOn(storageProvider.getConnectionManager(), 'getSession').mockResolvedValue({
        run,
        close: vi.fn().mockResolvedValue(undefined),
      } as never);
      return run;
    };

    describe('reorderEntitiesByRank', () => {
      const reorder = (graph: KnowledgeGraph, rankedNames: string[]): KnowledgeGraph =>
        (
          storageProvider as unknown as {
            reorderEntitiesByRank: (graph: KnowledgeGraph, rankedNames: string[]) => KnowledgeGraph;
          }
        ).reorderEntitiesByRank(graph, rankedNames);

      it('reorders shuffled entities to match the ranked name list', () => {
        const graph: KnowledgeGraph = {
          entities: [makeEntity('b'), makeEntity('c'), makeEntity('a')],
          relations: [],
        };

        const result = reorder(graph, ['a', 'b', 'c']);

        expect(result.entities.map(e => e.name)).toEqual(['a', 'b', 'c']);
      });

      it('places entities missing from the ranked list last, preserving relative order', () => {
        const graph: KnowledgeGraph = {
          entities: [makeEntity('x'), makeEntity('b'), makeEntity('y'), makeEntity('a')],
          relations: [],
        };

        const result = reorder(graph, ['a', 'b']);

        expect(result.entities.map(e => e.name)).toEqual(['a', 'b', 'x', 'y']);
      });

      it('does not mutate the input graph', () => {
        const graph: KnowledgeGraph = {
          entities: [makeEntity('b'), makeEntity('a')],
          relations: [],
        };

        reorder(graph, ['a', 'b']);

        expect(graph.entities.map(e => e.name)).toEqual(['b', 'a']);
      });
    });

    it('returns entities in vector-rank order when openNodes hydrates them shuffled (vector path)', async () => {
      mockSessionWithVectorResults([
        vectorRecord('c', 0.99),
        vectorRecord('a', 0.8),
        vectorRecord('b', 0.7),
      ]);
      vi.spyOn(storageProvider, 'getEntity').mockImplementation(async name => makeEntity(name));
      const openNodesSpy = vi.spyOn(storageProvider, 'openNodes').mockResolvedValue({
        // Hydration returns the entities shuffled relative to the ranked list
        entities: [makeEntity('a'), makeEntity('b'), makeEntity('c')],
        relations: [],
      });

      const result = await storageProvider.semanticSearch('ordering test', {
        queryVector: [0.1, 0.2, 0.3],
        enableHybridRetrieval: false,
        useCache: false,
      });

      expect(openNodesSpy).toHaveBeenCalledWith(['c', 'a', 'b']);
      expect(result.entities.map(e => e.name)).toEqual(['c', 'a', 'b']);
    });

    it('caches the ordered result (reorder happens before searchCache.set)', async () => {
      mockSessionWithVectorResults([
        vectorRecord('c', 0.99),
        vectorRecord('a', 0.8),
        vectorRecord('b', 0.7),
      ]);
      vi.spyOn(storageProvider, 'getEntity').mockImplementation(async name => makeEntity(name));
      const openNodesSpy = vi.spyOn(storageProvider, 'openNodes').mockResolvedValue({
        entities: [makeEntity('a'), makeEntity('b'), makeEntity('c')],
        relations: [],
      });

      const options = {
        queryVector: [0.1, 0.2, 0.3],
        enableHybridRetrieval: false,
      };
      const first = await storageProvider.semanticSearch('cache ordering test', options);
      const second = await storageProvider.semanticSearch('cache ordering test', options);

      // Second call is served from cache — and the cached graph is the ordered one
      expect(openNodesSpy).toHaveBeenCalledTimes(1);
      expect(first.entities.map(e => e.name)).toEqual(['c', 'a', 'b']);
      expect(second.entities.map(e => e.name)).toEqual(['c', 'a', 'b']);
    });

    it('searches by text when the vector index query fails, and does not cache that', async () => {
      vi.spyOn(storageProvider.getConnectionManager(), 'getSession').mockResolvedValue({
        run: vi.fn().mockRejectedValue(new Error('no such vector index')),
        close: vi.fn().mockResolvedValue(undefined),
      } as never);
      const searchNodes = vi
        .spyOn(storageProvider, 'searchNodes')
        .mockResolvedValue({ entities: [makeEntity('by-text')], relations: [] });
      const options = {
        queryVector: [0.1, 0.2, 0.3],
        limit: 4,
        domain: 'work',
        entityTypes: ['note'],
      };

      const result = await storageProvider.semanticSearch('text fallback', options);
      expect(result.entities.map(e => e.name)).toEqual(['by-text']);
      expect(searchNodes).toHaveBeenCalledWith(
        'text fallback',
        expect.objectContaining({ limit: 4, domain: 'work', entityTypes: ['note'] })
      );

      // The index may be back for the next call.
      await storageProvider.semanticSearch('text fallback', options);
      expect(searchNodes).toHaveBeenCalledTimes(2);
    });

    it('does not search by text when the vector search works and finds nothing', async () => {
      mockSessionWithVectorResults([]);
      const searchNodes = vi.spyOn(storageProvider, 'searchNodes');

      const result = await storageProvider.semanticSearch('nothing similar', {
        queryVector: [0.1, 0.2, 0.3],
        useCache: false,
      });

      expect(result.entities).toEqual([]);
      expect(searchNodes).not.toHaveBeenCalled();
    });
  });

  describe('semanticSearch min_similarity default (v2.7.0)', () => {
    /**
     * Run a semantic search with the given options and capture the minScore
     * param passed to the direct queryNodes Cypher.
     */
    const captureMinScore = async (options: { minSimilarity?: number }): Promise<unknown> => {
      const run = vi.fn().mockResolvedValue({ records: [] });
      vi.spyOn(storageProvider.getConnectionManager(), 'getSession').mockResolvedValue({
        run,
        close: vi.fn().mockResolvedValue(undefined),
      } as never);

      await storageProvider.semanticSearch('min similarity probe', {
        queryVector: [0.1, 0.2, 0.3],
        useCache: false,
        ...options,
      });

      const vectorCalls = run.mock.calls.filter(
        ([query]) => typeof query === 'string' && query.includes('db.index.vector.queryNodes')
      );
      expect(vectorCalls.length).toBeGreaterThan(0);
      return (vectorCalls[0][1] as Record<string, unknown>).minScore;
    };

    it('defaults minScore to 0 when minSimilarity is undefined', async () => {
      expect(await captureMinScore({})).toBe(0);
    });

    it('honours an explicit minSimilarity of 0 (no || collapse)', async () => {
      expect(await captureMinScore({ minSimilarity: 0 })).toBe(0);
    });

    it('honours an explicit minSimilarity of 0.4', async () => {
      expect(await captureMinScore({ minSimilarity: 0.4 })).toBe(0.4);
    });

    it('uses 0 (not 0.6) for the minSimilarity slot in the cache key', () => {
      const generateCacheKey = (query: string, options: Record<string, unknown>): string =>
        (
          storageProvider as unknown as {
            generateCacheKey: (query: string, options: Record<string, unknown>) => string;
          }
        ).generateCacheKey(query, options);

      // Cache key parts: query:limit:minSimilarity:...
      expect(generateCacheKey('q', {}).split(':')[2]).toBe('0');
      expect(generateCacheKey('q', { minSimilarity: 0 }).split(':')[2]).toBe('0');
      expect(generateCacheKey('q', { minSimilarity: 0.4 }).split(':')[2]).toBe('0.4');
      // undefined and explicit 0 now produce the same key (both mean "no floor")
      expect(generateCacheKey('q', {})).toBe(generateCacheKey('q', { minSimilarity: 0 }));
    });

    it('keeps an explicit limit of 0 distinct from the default in the cache key', () => {
      const generateCacheKey = (query: string, options: Record<string, unknown>): string =>
        (
          storageProvider as unknown as {
            generateCacheKey: (query: string, options: Record<string, unknown>) => string;
          }
        ).generateCacheKey(query, options);

      // Cache key parts: query:limit:...
      expect(generateCacheKey('q', {}).split(':')[1]).toBe('10');
      expect(generateCacheKey('q', { limit: 0 }).split(':')[1]).toBe('0');
    });

    it('includes includeNullDomain in the cache key (null-domain vs all-domain results never alias)', () => {
      const generateCacheKey = (query: string, options: Record<string, unknown>): string =>
        (
          storageProvider as unknown as {
            generateCacheKey: (query: string, options: Record<string, unknown>) => string;
          }
        ).generateCacheKey(query, options);

      expect(generateCacheKey('q', { includeNullDomain: true })).not.toBe(
        generateCacheKey('q', {})
      );
      expect(generateCacheKey('q', { includeNullDomain: false })).toBe(generateCacheKey('q', {}));
    });
  });

  // Helper methods

  describe('close', () => {
    it('should close the connection manager', async () => {
      await storageProvider.close();

      expect(storageProvider.getConnectionManager().close).toHaveBeenCalled();
    });
  });
});
