/**
 * Handles the ListTools request.
 * Returns a list of all available tools with their schemas.
 */
export async function handleListToolsRequest(): Promise<{ tools: Record<string, unknown>[] }> {
  // Define the base tools without the temporal-specific ones
  const baseTools = [
    {
      name: 'create_entities',
      description: 'Create multiple new entities in your knowledge graph system',
      inputSchema: {
        type: 'object',
        properties: {
          entities: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: {
                  type: 'string',
                  description: 'The name of the entity',
                },
                entityType: {
                  type: 'string',
                  description: 'The type of the entity',
                },
                domain: {
                  type: 'string',
                  description: 'Optional domain for namespace scoping (user-defined)',
                },
                observations: {
                  type: 'array',
                  items: {
                    type: 'string',
                  },
                  description: 'An array of observation contents associated with the entity',
                },
                // Temporal fields - optional
                id: { type: 'string', description: 'Optional entity ID' },
                version: { type: 'number', description: 'Optional entity version' },
                createdAt: { type: 'number', description: 'Optional creation timestamp' },
                updatedAt: { type: 'number', description: 'Optional update timestamp' },
                validFrom: { type: 'number', description: 'Optional validity start timestamp' },
                validTo: { type: 'number', description: 'Optional validity end timestamp' },
                changedBy: { type: 'string', description: 'Optional user/system identifier' },
              },
              required: ['name', 'entityType', 'observations'],
            },
          },
        },
        required: ['entities'],
      },
    },
    {
      name: 'create_relations',
      description:
        'Create multiple new relations between entities in your knowledge graph. Relations should be in active voice',
      inputSchema: {
        type: 'object',
        properties: {
          relations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                from: {
                  type: 'string',
                  description: 'The name of the entity where the relation starts',
                },
                to: {
                  type: 'string',
                  description: 'The name of the entity where the relation ends',
                },
                relationType: {
                  type: 'string',
                  description: 'The type of the relation',
                },
                strength: {
                  type: 'number',
                  description: 'Optional strength of relation (0.0 to 1.0)',
                },
                confidence: {
                  type: 'number',
                  description: 'Optional confidence level in relation accuracy (0.0 to 1.0)',
                },
                metadata: {
                  type: 'object',
                  description:
                    'Optional metadata about the relation (source, timestamps, tags, etc.)',
                  additionalProperties: true,
                },
                // Temporal fields - optional
                id: { type: 'string', description: 'Optional relation ID' },
                version: { type: 'number', description: 'Optional relation version' },
                createdAt: { type: 'number', description: 'Optional creation timestamp' },
                updatedAt: { type: 'number', description: 'Optional update timestamp' },
                validFrom: { type: 'number', description: 'Optional validity start timestamp' },
                validTo: { type: 'number', description: 'Optional validity end timestamp' },
                changedBy: { type: 'string', description: 'Optional user/system identifier' },
              },
              required: ['from', 'to', 'relationType'],
            },
          },
        },
        required: ['relations'],
      },
    },
    {
      name: 'add_observations',
      description: 'Add new observations to existing entities in your knowledge graph',
      inputSchema: {
        type: 'object',
        properties: {
          observations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                entityName: {
                  type: 'string',
                  description: 'The name of the entity to add the observations to',
                },
                contents: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'An array of observation contents to add',
                },
                // Optional parameters at the observation level
                strength: {
                  type: 'number',
                  description: 'Strength value (0.0 to 1.0) for this specific observation',
                },
                confidence: {
                  type: 'number',
                  description: 'Confidence level (0.0 to 1.0) for this specific observation',
                },
                metadata: {
                  type: 'object',
                  description: 'Metadata for this specific observation',
                  additionalProperties: true,
                },
              },
              required: ['entityName', 'contents'],
            },
          },
          // Optional parameters at the top level (apply to all observations)
          strength: {
            type: 'number',
            description: 'Default strength value (0.0 to 1.0) for all observations',
          },
          confidence: {
            type: 'number',
            description: 'Default confidence level (0.0 to 1.0) for all observations',
          },
          metadata: {
            type: 'object',
            description: 'Default metadata for all observations',
            additionalProperties: true,
          },
        },
        required: ['observations'],
      },
    },
    {
      name: 'delete_entities',
      description:
        'Delete multiple entities and their associated relations from your knowledge graph',
      inputSchema: {
        type: 'object',
        properties: {
          entityNames: {
            type: 'array',
            items: { type: 'string' },
            description: 'An array of entity names to delete',
          },
        },
        required: ['entityNames'],
      },
    },
    {
      name: 'delete_observations',
      description: 'Delete specific observations from entities in your knowledge graph',
      inputSchema: {
        type: 'object',
        properties: {
          deletions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                entityName: {
                  type: 'string',
                  description: 'The name of the entity containing the observations',
                },
                observations: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'An array of observations to delete',
                },
              },
              required: ['entityName', 'observations'],
            },
          },
        },
        required: ['deletions'],
      },
    },
    {
      name: 'delete_relations',
      description: 'Delete multiple relations from your knowledge graph',
      inputSchema: {
        type: 'object',
        properties: {
          relations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                from: {
                  type: 'string',
                  description: 'The name of the entity where the relation starts',
                },
                to: {
                  type: 'string',
                  description: 'The name of the entity where the relation ends',
                },
                relationType: { type: 'string', description: 'The type of the relation' },
              },
              required: ['from', 'to', 'relationType'],
            },
            description: 'An array of relations to delete',
          },
        },
        required: ['relations'],
      },
    },
    {
      name: 'get_relation',
      description: 'Get a specific relation with its enhanced properties from your knowledge graph',
      inputSchema: {
        type: 'object',
        properties: {
          from: {
            type: 'string',
            description: 'The name of the entity where the relation starts',
          },
          to: {
            type: 'string',
            description: 'The name of the entity where the relation ends',
          },
          relationType: {
            type: 'string',
            description: 'The type of the relation',
          },
        },
        required: ['from', 'to', 'relationType'],
      },
    },
    {
      name: 'update_relation',
      description: 'Update an existing relation with enhanced properties in your knowledge graph',
      inputSchema: {
        type: 'object',
        properties: {
          relation: {
            type: 'object',
            properties: {
              from: {
                type: 'string',
                description: 'The name of the entity where the relation starts',
              },
              to: {
                type: 'string',
                description: 'The name of the entity where the relation ends',
              },
              relationType: {
                type: 'string',
                description: 'The type of the relation',
              },
              strength: {
                type: 'number',
                description: 'Optional strength of relation (0.0 to 1.0)',
              },
              confidence: {
                type: 'number',
                description: 'Optional confidence level in relation accuracy (0.0 to 1.0)',
              },
              metadata: {
                type: 'object',
                description:
                  'Optional metadata about the relation (source, timestamps, tags, etc.)',
                additionalProperties: true,
              },
              // Temporal fields - optional
              id: { type: 'string', description: 'Optional relation ID' },
              version: { type: 'number', description: 'Optional relation version' },
              createdAt: { type: 'number', description: 'Optional creation timestamp' },
              updatedAt: { type: 'number', description: 'Optional update timestamp' },
              validFrom: { type: 'number', description: 'Optional validity start timestamp' },
              validTo: { type: 'number', description: 'Optional validity end timestamp' },
              changedBy: { type: 'string', description: 'Optional user/system identifier' },
            },
            required: ['from', 'to', 'relationType'],
          },
        },
        required: ['relation'],
      },
    },
    {
      name: 'read_graph',
      description: 'Read the entire knowledge graph system',
      inputSchema: {
        type: 'object',
        properties: {
          random_string: {
            type: 'string',
            description: 'Dummy parameter for no-parameter tools',
          },
        },
      },
    },
    {
      name: 'search_nodes',
      description: 'Search for nodes in your knowledge graph based on a query',
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'Plain text to find in entity names, types, and observation content, in any letter case (not a pattern)',
          },
          domain: {
            type: 'string',
            description: 'Filter results by domain (user-defined string)',
          },
          include_null_domain: {
            type: 'boolean',
            description:
              'When true, only return entities with null domain (uncategorized). Mutually exclusive with domain parameter.',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'open_nodes',
      description: 'Open specific nodes in your knowledge graph by their names',
      inputSchema: {
        type: 'object',
        properties: {
          names: {
            type: 'array',
            items: { type: 'string' },
            description: 'An array of entity names to retrieve',
          },
        },
        required: ['names'],
      },
    },
    {
      name: 'flag_oversized_entities',
      description:
        'List knowledge-graph entities whose serialized size approaches or exceeds the MCP open_nodes output cap (default 25,000 tokens), ranked largest-first, so they can be split before they become unretrievable. Read-only; returns size metrics only (name, est_tokens, ratio, state OK/WARN/CRITICAL, observation counts) — never full entity bodies.',
      inputSchema: {
        type: 'object',
        properties: {
          limit: {
            type: 'number',
            description: 'Number of largest entities to scan and rank (default: 50)',
          },
          warn_ratio: {
            type: 'number',
            description:
              'Fraction of the cap (0.0-1.0) at/above which an entity is flagged WARN (default: 0.8)',
          },
          include_ok: {
            type: 'boolean',
            description:
              'When true, include entities below the warn threshold too (default: false — only WARN/CRITICAL)',
          },
        },
      },
    },
    {
      name: 'semantic_search',
      description:
        'Search for entities semantically using vector embeddings and similarity in your knowledge graph. The domain, type and similarity filters are part of the search. An entity that changed and has no new embedding yet is ranked by its earlier text.',
      inputSchema: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'The text query to search for semantically',
          },
          limit: {
            type: 'number',
            description:
              'Maximum number of results to return (default: 10; when a reranker is configured, default: 5, reranked best-first; maximum: 10000)',
          },
          min_similarity: {
            type: 'number',
            description:
              "Minimum similarity threshold 0.0-1.0 on Neo4j's normalised cosine scale, where 0.5 means unrelated and 1.0 identical (default: 0 — disabled; absolute floors are not meaningful for high-clustering embedding models)",
          },
          entity_types: {
            type: 'array',
            items: { type: 'string' },
            description: 'Return only entities of these types',
          },
          hybrid_search: {
            type: 'boolean',
            description: 'Whether to combine keyword and semantic search (default: true)',
          },
          semantic_weight: {
            type: 'number',
            description:
              'Weight of semantic results in hybrid search from 0.0 to 1.0 (default: 0.6)',
          },
          domain: {
            type: 'string',
            description: 'Return only entities of this domain (user-defined string)',
          },
          include_null_domain: {
            type: 'boolean',
            description:
              'When true, only return entities with null domain (uncategorized). Mutually exclusive with domain parameter.',
          },
        },
        required: ['query'],
      },
    },
    {
      name: 'get_entity_embedding',
      description: 'Get the vector embedding for a specific entity from your knowledge graph',
      inputSchema: {
        type: 'object',
        properties: {
          entity_name: {
            type: 'string',
            description: 'The name of the entity to get the embedding for',
          },
        },
        required: ['entity_name'],
      },
    },
    {
      name: 'create_entities_batch',
      description:
        'Create multiple entities in a single optimized batch operation (10-50x faster than individual creates)',
      inputSchema: {
        type: 'object',
        properties: {
          entities: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'The name of the entity' },
                entityType: { type: 'string', description: 'The type of the entity' },
                domain: {
                  type: 'string',
                  description: 'Domain for namespace scoping (user-defined)',
                },
                observations: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'An array of observation contents associated with the entity',
                },
              },
              required: ['name', 'entityType', 'observations'],
            },
            description: 'Array of entities to create',
          },
          config: {
            type: 'object',
            properties: {
              maxBatchSize: { type: 'number', description: 'Maximum batch size (default: 100)' },
              enableParallel: {
                type: 'boolean',
                description: 'Enable parallel processing where possible',
              },
            },
            description: 'Optional batch configuration',
          },
        },
        required: ['entities'],
      },
    },
    {
      name: 'create_relations_batch',
      description:
        'Create multiple relations in a single optimized batch operation (10-50x faster than individual creates)',
      inputSchema: {
        type: 'object',
        properties: {
          relations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                from: {
                  type: 'string',
                  description: 'The name of the entity where the relation starts',
                },
                to: {
                  type: 'string',
                  description: 'The name of the entity where the relation ends',
                },
                relationType: { type: 'string', description: 'The type of the relation' },
                strength: {
                  type: 'number',
                  description: 'Optional strength of relation (0.0-1.0)',
                },
                confidence: { type: 'number', description: 'Optional confidence level (0.0-1.0)' },
                metadata: { type: 'object', description: 'Optional metadata about the relation' },
              },
              required: ['from', 'to', 'relationType'],
            },
            description: 'Array of relations to create',
          },
          config: {
            type: 'object',
            properties: {
              maxBatchSize: { type: 'number', description: 'Maximum batch size (default: 100)' },
              enableParallel: {
                type: 'boolean',
                description: 'Enable parallel processing where possible',
              },
            },
            description: 'Optional batch configuration',
          },
        },
        required: ['relations'],
      },
    },
    {
      name: 'add_observations_batch',
      description:
        'Add observations to multiple entities in a single optimized batch operation (10-50x faster than individual adds)',
      inputSchema: {
        type: 'object',
        properties: {
          observations: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                entityName: {
                  type: 'string',
                  description: 'The name of the entity to add observations to',
                },
                observations: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Observations to add to this entity',
                },
                metadata: { type: 'object', description: 'Optional metadata for the observations' },
                confidence: { type: 'number', description: 'Optional confidence level (0.0-1.0)' },
                strength: { type: 'number', description: 'Optional strength value (0.0-1.0)' },
              },
              required: ['entityName', 'observations'],
            },
            description: 'Array of observation batches',
          },
          config: {
            type: 'object',
            properties: {
              maxBatchSize: { type: 'number', description: 'Maximum batch size (default: 100)' },
              enableParallel: {
                type: 'boolean',
                description: 'Enable parallel processing where possible',
              },
            },
            description: 'Optional batch configuration',
          },
        },
        required: ['observations'],
      },
    },
    {
      name: 'update_entities_batch',
      description:
        'Update multiple entities in a single optimized batch operation (10-50x faster than individual updates)',
      inputSchema: {
        type: 'object',
        properties: {
          updates: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Name of the entity to update' },
                entityType: { type: 'string', description: 'New entity type (optional)' },
                domain: {
                  type: 'string',
                  description: 'Domain for namespace scoping (user-defined, optional)',
                },
                addObservations: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Observations to add (optional)',
                },
                removeObservations: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Observations to remove (optional)',
                },
              },
              required: ['name'],
            },
            description: 'Array of entity updates',
          },
          config: {
            type: 'object',
            properties: {
              maxBatchSize: { type: 'number', description: 'Maximum batch size (default: 100)' },
              enableParallel: {
                type: 'boolean',
                description: 'Enable parallel processing where possible',
              },
            },
            description: 'Optional batch configuration',
          },
        },
        required: ['updates'],
      },
    },
  ];

  // Define the temporal-specific tools
  const temporalTools = [
    {
      name: 'get_entity_history',
      description: 'Get the version history of an entity from your knowledge graph',
      inputSchema: {
        type: 'object',
        properties: {
          entityName: {
            type: 'string',
            description: 'The name of the entity to retrieve history for',
          },
        },
        required: ['entityName'],
      },
    },
    {
      name: 'get_relation_history',
      description: 'Get the version history of a relation from your knowledge graph',
      inputSchema: {
        type: 'object',
        properties: {
          from: {
            type: 'string',
            description: 'The name of the entity where the relation starts',
          },
          to: {
            type: 'string',
            description: 'The name of the entity where the relation ends',
          },
          relationType: {
            type: 'string',
            description: 'The type of the relation',
          },
        },
        required: ['from', 'to', 'relationType'],
      },
    },
    {
      name: 'get_graph_at_time',
      description: 'Get your knowledge graph as it existed at a specific point in time',
      inputSchema: {
        type: 'object',
        properties: {
          timestamp: {
            type: 'number',
            description: 'The timestamp (in milliseconds since epoch) to query the graph at',
          },
        },
        required: ['timestamp'],
      },
    },
    {
      name: 'get_decayed_graph',
      description: 'Get your knowledge graph with confidence values decayed based on time',
      inputSchema: {
        type: 'object',
        properties: {
          reference_time: {
            type: 'number',
            description:
              'Optional reference timestamp (in milliseconds since epoch) for decay calculation',
          },
          decay_factor: {
            type: 'number',
            description: 'Optional decay factor override (normally calculated from half-life)',
          },
        },
      },
    },
  ];

  // Add debug tools only when DEBUG is enabled
  const debugTools = [
    {
      name: 'force_generate_embedding',
      description: 'Forcibly generate and store an embedding for an entity in your knowledge graph',
      inputSchema: {
        type: 'object',
        properties: {
          entity_name: {
            type: 'string',
            description: 'Name of the entity to generate embedding for',
          },
        },
        required: ['entity_name'],
      },
    },
    {
      name: 'debug_embedding_config',
      description:
        'Debug tool to check embedding configuration and status of your knowledge graph system',
      inputSchema: {
        type: 'object',
        properties: {
          random_string: {
            type: 'string',
            description: 'Dummy parameter for no-parameter tools',
          },
        },
      },
    },
    {
      name: 'diagnose_vector_search',
      description:
        'Diagnostic tool to directly query Neo4j database for entity embeddings, bypassing application abstractions',
      inputSchema: {
        type: 'object',
        properties: {
          random_string: {
            type: 'string',
            description: 'Dummy parameter for no-parameter tools',
          },
        },
      },
    },
  ];

  // Return the list of tools with debug tools conditionally included
  return {
    tools: [...baseTools, ...temporalTools, ...(process.env['DEBUG'] === 'true' ? debugTools : [])],
  };
}
