<p align="center">
  <img src="https://assets.henrychong.com/mcp-neo4j-knowledge-graph/logo-readme.png" alt="Neo4j Knowledge Graph MCP Server" width="800">
</p>

<h1 align="center">Neo4j Knowledge Graph MCP Server</h1>

<p align="center">
Scalable, high-performance knowledge graph memory system with semantic retrieval, contextual recall, and temporal awareness. Provides any LLM client supporting MCP (e.g., Claude Desktop, Cursor, GitHub Copilot) with resilient, adaptive, and persistent long-term ontological memory.
</p>

<p align="center">
<strong>Maintained by</strong> <a href="https://github.com/henrychong-ai">Henry Chong</a>
</p>

<p align="center">
<a href="https://www.npmjs.com/package/@henrychong-ai/mcp-neo4j-knowledge-graph"><img src="https://img.shields.io/npm/v/@henrychong-ai/mcp-neo4j-knowledge-graph" alt="npm version"></a>
<a href="https://github.com/henrychong-ai/mcp-neo4j-knowledge-graph/actions/workflows/ci-cd.yml"><img src="https://github.com/henrychong-ai/mcp-neo4j-knowledge-graph/actions/workflows/ci-cd.yml/badge.svg" alt="CI"></a>
<a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT"></a>
<a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%3E%3D24-green" alt="Node.js"></a>
</p>

---

## Quick Start

Get up and running in ~10 minutes:

1. [Install Node.js](#installation) (v24+) and [start Neo4j](#storage-backend) (Docker or Desktop)
2. [Configure your MCP client](#configuration) (Claude Desktop, Claude Code, Cursor, etc.)
3. [Test the setup](#testing-your-setup) by creating your first entity

**Sections:**

- [Installation](#installation) - npm/npx setup
- [Neo4j Setup](#storage-backend) - Docker or local database
- [Configuration](#configuration) - Environment variables
- [Claude Desktop](#integration-with-claude-desktop) - MCP client setup
- [Claude Code](#integration-with-claude-code) - CLI client setup
- [Testing](#testing-your-setup) - Verification steps

---

## Installation

### Global Installation with npx (Recommended)

You can run this Neo4j Knowledge Graph MCP server directly using npx:

```bash
npx @henrychong-ai/mcp-neo4j-knowledge-graph
```

This method is recommended for use with Claude Desktop and other MCP-compatible clients.

### npm Installation

For local use or development:

```bash
# Install the package
pnpm add -g @henrychong-ai/mcp-neo4j-knowledge-graph

# Or use locally in your project
pnpm add @henrychong-ai/mcp-neo4j-knowledge-graph
```

> **Note**: The source is in the public [GitHub repository](https://github.com/henrychong-ai/mcp-neo4j-knowledge-graph). The npm package holds the compiled code.

---

## Core Concepts

### Entities

Entities are the primary nodes in the knowledge graph. Each entity has:

- A unique name (identifier)
- An entity type (e.g., "person", "organization", "event")
- A list of observations
- Vector embeddings (for semantic search)
- Complete version history

Example:

```json
{
  "name": "John_Smith",
  "entityType": "person",
  "observations": ["Speaks fluent Spanish"]
}
```

**EntityType Convention:** Use `lowercase-kebab-case` for entityType values (e.g., `person`, `medical-condition`, `claude-code-skill`). Avoid uppercase, spaces, or underscores.

### Relations

Relations define directed connections between entities with enhanced properties:

- Strength indicators (0.0-1.0)
- Confidence levels (0.0-1.0)
- Rich metadata (source, timestamps, tags)
- Temporal awareness with version history
- Time-based confidence decay

Example:

```json
{
  "from": "John_Smith",
  "to": "Anthropic",
  "relationType": "works_at",
  "strength": 0.9,
  "confidence": 0.95,
  "metadata": {
    "source": "linkedin_profile",
    "last_verified": "2025-03-21"
  }
}
```

## Storage Backend

This MCP server uses Neo4j as its storage backend, providing a unified solution for both graph storage and vector search capabilities.

### Why Neo4j?

- **Unified Storage**: Consolidates both graph and vector storage into a single database
- **Native Graph Operations**: Built specifically for graph traversal and queries
- **Integrated Vector Search**: Vector similarity search for embeddings built directly into Neo4j
- **Scalability**: Better performance with large knowledge graphs
- **Simplified Architecture**: Clean design with a single database for all operations

### Prerequisites

- Neo4j 5.13+ (required for vector search capabilities). 5.18+ is recommended: before that, `semantic_search` has [limits](#result-counts-ordering--min_similarity)

### Neo4j Desktop Setup (Recommended)

The easiest way to get started with Neo4j is to use [Neo4j Desktop](https://neo4j.com/download/):

1. Download and install Neo4j Desktop from <https://neo4j.com/download/>
2. Create a new project
3. Add a new database
4. Set password to `memento_password` (or your preferred password)
5. Start the database

The Neo4j database will be available at:

- **Bolt URI**: `bolt://127.0.0.1:7687` (for driver connections)
- **HTTP**: `http://127.0.0.1:7474` (for Neo4j Browser UI)
- **Default credentials**: username: `neo4j`, password: `your_password` (or whatever you configured)

### Neo4j Setup with Docker (Alternative)

Alternatively, you can use Docker to run Neo4j:

```bash
# Start Neo4j container
docker run -d \
  --name neo4j-kg \
  --restart unless-stopped \
  -p 7474:7474 \
  -p 7687:7687 \
  -v neo4j-kg_data:/data \
  -v neo4j-kg_logs:/logs \
  -e NEO4J_AUTH=neo4j/your_password \
  neo4j:5.26-community

# Stop Neo4j container
docker stop neo4j-kg

# Start existing container
docker start neo4j-kg

# Remove Neo4j container (preserves data in volumes)
docker rm neo4j-kg
```

When using Docker, the Neo4j database will be available at:

- **Bolt URI**: `bolt://127.0.0.1:7687` (for driver connections)
- **HTTP**: `http://127.0.0.1:7474` (for Neo4j Browser UI)
- **Default credentials**: username: `neo4j`, password: `your_password`

#### Data Persistence and Management

Neo4j data persists across container restarts and even version upgrades due to Docker named volumes:

- `neo4j-kg_data` - Database files
- `neo4j-kg_logs` - Log files

To backup your data:

```bash
# Create a backup of the data volume
docker run --rm -v neo4j-kg_data:/data -v $(pwd):/backup alpine tar czf /backup/neo4j-backup-$(date +%Y%m%d).tar.gz -C /data .
```

To restore from backup:

```bash
# Restore data from backup
docker run --rm -v neo4j-kg_data:/data -v $(pwd):/backup alpine tar xzf /backup/neo4j-backup-YYYYMMDD.tar.gz -C /data
```

##### Upgrading Neo4j Version

For comprehensive Neo4j upgrade procedures, see **[docs/UPGRADE.md](docs/UPGRADE.md)**.

This guide covers:

- When and why to upgrade (LTS vs Latest)
- Complete 5-phase upgrade procedure with go/no-go checkpoints
- Configuration management (deprecated settings)
- Troubleshooting and rollback procedures
- Real-world upgrade examples with verified commands
- 48-hour monitoring schedule

**Quick Reference for Docker:**

```bash
# Basic upgrade (for development/testing)
1. Stop current container: docker stop neo4j-kg
2. Remove container: docker rm neo4j-kg
3. Start new version: docker run -d --name neo4j-kg ... neo4j:5.XX-community
4. Reinitialize schema: pnpm run neo4j:init
```

> **Production Warning**: For production deployments with valuable data, always follow the complete procedure in docs/UPGRADE.md, which includes backup verification, data integrity checks, and rollback procedures.

##### Complete Database Reset

If you need to completely reset your Neo4j database:

```bash
# Stop and remove the container
docker stop neo4j-kg
docker rm neo4j-kg

# Remove the data volume
docker volume rm neo4j-kg_data

# Restart with fresh container
docker run -d \
  --name neo4j-kg \
  --restart unless-stopped \
  -p 7474:7474 \
  -p 7687:7687 \
  -v neo4j-kg_data:/data \
  -v neo4j-kg_logs:/logs \
  -e NEO4J_AUTH=neo4j/your_password \
  neo4j:5.26-community

# Reinitialize the schema
pnpm run neo4j:init
```

### Neo4j CLI Utilities

This MCP server includes command-line utilities for managing Neo4j operations:

#### Testing Connection

Test the connection to your Neo4j database:

```bash
# Test with default settings
pnpm run neo4j:test

# Test with custom settings
pnpm run neo4j:test -- --uri bolt://127.0.0.1:7687 --username myuser --password mypass --database neo4j
```

#### Initializing Schema

For normal operation, Neo4j schema initialization happens automatically when the MCP server connects to the database. You don't need to run any manual commands for regular usage.

The following commands are only necessary for development, testing, or advanced customization scenarios:

```bash
# Initialize with default settings (only needed for development or troubleshooting)
pnpm run neo4j:init

# Initialize with custom vector dimensions
pnpm run neo4j:init -- --dimensions 768 --similarity euclidean

# Force recreation of all constraints and indexes
pnpm run neo4j:init -- --recreate

# Combine multiple options
pnpm run neo4j:init -- --vector-index custom_index --dimensions 384 --recreate
```

## Advanced Features

### Semantic Search

Find semantically related entities based on meaning rather than just keywords:

- **Vector Embeddings**: Entities are automatically encoded into high-dimensional vector space using OpenAI's embedding models
- **Cosine Similarity**: Find related concepts even when they use different terminology
- **Configurable Thresholds**: Set minimum similarity scores to control result relevance
- **Cross-Modal Search**: Query with text to find relevant entities regardless of how they were described
- **Multi-Model Support**: Compatible with multiple embedding models (OpenAI text-embedding-3-small/large)
- **Contextual Retrieval**: Retrieve information based on semantic meaning rather than exact keyword matches
- **Optimized Defaults**: Tuned parameters for balance between precision and recall (0.6 similarity threshold, hybrid search enabled)
- **Hybrid Search**: Combines semantic and keyword search for more comprehensive results
- **Adaptive Search**: System intelligently chooses between vector-only, keyword-only, or hybrid search based on query characteristics and available data
- **Performance Optimization**: Prioritizes vector search for semantic understanding while maintaining fallback mechanisms for resilience
- **Query-Aware Processing**: Adjusts search strategy based on query complexity and available entity embeddings

### Temporal Awareness

Track complete history of entities and relations with point-in-time graph retrieval:

- **Full Version History**: Every change to an entity or relation is preserved with timestamps
- **Point-in-Time Queries**: Retrieve the exact state of the knowledge graph at any moment in the past
- **Change Tracking**: Automatically records createdAt, updatedAt, validFrom, and validTo timestamps
- **Temporal Consistency**: Maintain a historically accurate view of how knowledge evolved
- **Non-Destructive Updates**: Updates create new versions rather than overwriting existing data
- **Time-Based Filtering**: Filter graph elements based on temporal criteria
- **History Exploration**: Investigate how specific information changed over time

### Confidence Decay

Relations automatically decay in confidence over time based on configurable half-life:

- **Time-Based Decay**: Confidence in relations naturally decreases over time if not reinforced
- **Configurable Half-Life**: Define how quickly information becomes less certain (default: 30 days)
- **Minimum Confidence Floors**: Set thresholds to prevent over-decay of important information
- **Decay Metadata**: Each relation includes detailed decay calculation information
- **Non-Destructive**: Original confidence values are preserved alongside decayed values
- **Reinforcement Learning**: Relations regain confidence when reinforced by new observations
- **Reference Time Flexibility**: Calculate decay based on arbitrary reference times for historical analysis

### Advanced Metadata

Rich metadata support for both entities and relations with custom fields:

- **Source Tracking**: Record where information originated (user input, analysis, external sources)
- **Confidence Levels**: Assign confidence scores (0.0-1.0) to relations based on certainty
- **Relation Strength**: Indicate importance or strength of relationships (0.0-1.0)
- **Temporal Metadata**: Track when information was added, modified, or verified
- **Custom Tags**: Add arbitrary tags for classification and filtering
- **Structured Data**: Store complex structured data within metadata fields
- **Query Support**: Search and filter based on metadata properties
- **Extensible Schema**: Add custom fields as needed without modifying the core data model

### Batch Operations

Optimized bulk operations providing 10-50x performance improvement over individual operations:

- **High-Performance Bulk Processing**: Batch operations use Neo4j's UNWIND clause for dramatic performance gains
- **Automatic Chunking**: Large batches are automatically split into optimal chunk sizes (default: 100 items)
- **Parallel Processing**: Independent operations (like embedding generation) can run concurrently
- **Progress Tracking**: Optional callbacks provide real-time progress updates for long-running operations
- **Partial Failure Handling**: Continue processing on failures with detailed error reports per item
- **Performance Metrics**: Each batch operation returns total time and per-item average timing
- **Transaction Safety**: Automatic rollback on failures ensures data consistency

**Available Batch Tools**:

- `create_entities_batch`: Create multiple entities in single operation
- `create_relations_batch`: Create multiple relations in single operation
- `add_observations_batch`: Add observations to multiple entities in single operation
- `update_entities_batch`: Update multiple entities in single operation

**Performance Comparison**:

```typescript
// Individual operations: ~50 seconds for 100 entities
for (const entity of entities) {
  await createEntities([entity]);
}

// Batch operation: ~1.5 seconds for 100 entities (33x faster)
await createEntitiesBatch(entities, {
  maxBatchSize: 100,
  enableParallel: true,
});
```

**Configuration Options**:

- `maxBatchSize`: Control chunk size (default: 100)
- `enableParallel`: Reserved for future parallel chunk processing (embeddings always generated if service available)
- `onProgress`: Callback for progress tracking

**Cost Management:**

- Incremental approach minimizes API calls
- Only processes entities without embeddings
- Typical cost: ~$0.02 per 1M tokens
- Production cost: ~$0.0025 per daily run (for typical workloads)

This automation ensures semantic search remains highly effective as your knowledge graph grows, without requiring manual embedding regeneration.

### Query Result Caching (v1.5.0+)

Semantic search queries are automatically cached for improved performance:

**Cache Configuration:**

- **LRU (Least Recently Used) Strategy**: Automatically evicts oldest entries when full
- **Capacity**: 500 unique queries cached simultaneously
- **TTL (Time-To-Live)**: 5 minutes per cache entry
- **Size Limit**: 10,000 entities maximum across all cached results
- **Size Calculation**: Entity count + relation count

**Cache Behavior:**

- **Cache Hits**: Sub-millisecond response for repeated queries
- **Automatic Invalidation**: A write clears the cache of the server that made it (create_entities, add_observations, delete_entities, etc.). Known limit: `add_observations_batch` does not, nor `saveGraph` of the storage provider, which no tool calls, nor a write by another client, so a repeated search can show the state before such a write for up to 5 minutes
- **Intelligent Keying**: Considers query text, limit, similarity threshold, entity types, domain, and hybrid config
- **Incomplete results**, and those of a search by text, are not cached (v2.12.3+)
- **Metrics Integration**: Cache hits/misses tracked via Prometheus (when enabled)

**Performance Impact:**

- **First Query**: Normal latency (~100-500ms depending on graph size)
- **Cached Query**: <1ms response time
- **Memory Usage**: Minimal - automatically bounded by size limits
- **Cache Miss Rate**: Typically <10% for conversational workloads

**Example Scenarios:**

- User asks "What programming languages do you know?" → Cache miss (~300ms)
- User asks "What programming languages do you know?" again → Cache hit (<1ms)
- User creates new entity → Cache cleared for consistency
- User asks "What programming languages do you know?" → Cache miss (~300ms, fresh results)

This caching layer provides significant performance improvements for repeated or similar queries without any configuration needed.

## Oversized-entity flagging (v2.8.0+)

`open_nodes` returns pretty-printed JSON, and the MCP client/harness caps a tool
response at `MAX_MCP_OUTPUT_TOKENS` (default **25,000 tokens**). If a single
entity's own serialized form grows past that cap, `open_nodes(["Name"])` fails
**closed** — the entity can no longer be fetched or deduped by exact name. This
feature flags entities approaching the cap so you can restructure them first.

**How size is estimated.** Per entity, the server measures the characters of the
entity as `open_nodes` actually serializes it — nested in the `{ entities: [ … ] }`
response envelope with its temporal/identity fields, but without the embedding
vector (which `open_nodes` does not return), so observations dominate — and
estimates tokens at `chars / 2.8`. That divisor is calibrated against the
documented failure (an entity at ~73k serialized chars that exceeded the
25k-token cap ⇒ <2.93 chars/token for dense technical/JSON content) and
deliberately errs toward over-estimating tokens: a false WARN is cheap, a missed
over-cap entity is the catastrophe the feature prevents. Combined with a sub-1.0
warn ratio it is a conservative early warning, not a reproduction of the harness
tokenizer. Three states: **OK** (`< warn_ratio`), **WARN**
(`warn_ratio`–`critical_ratio`: restructure soon), **CRITICAL** (`>= critical_ratio`:
at/over the cap — split now).

Three ways you find out:

1. **On demand — `flag_oversized_entities` tool.** Returns a ranked, size-only
   list (never full entity bodies, so the scan can't itself breach the cap). The
   ranking is computed in the storage layer; the largest candidates are then
   sized precisely.
2. **At the moment of growth — write warnings.** When `create_entities_batch`,
   `add_observations_batch`, or `update_entities_batch` push a touched entity
   into WARN/CRITICAL, the result gains an additive, non-fatal `warnings[]` field
   naming it. Strictly fail-open (never blocks or fails the write); disable with
   `ENTITY_SIZE_WARN_ON_WRITE=false`.
3. **On an ongoing basis — the CLI + a cron.** Run a recurring digest:

   ```bash
   pnpm run kg:oversized                 # table of WARN/CRITICAL entities
   pnpm run kg:oversized -- --include-ok # include OK entities too
   pnpm run kg:oversized:json            # machine-readable JSON
   pnpm run kg:oversized -- --limit 100  # scan the 100 largest
   ```

   The CLI exits non-zero when any CRITICAL entity exists, so a weekly cron
   (alongside the embedding backfill) can alert. Sizing is pure Cypher — no
   embedding provider is needed.

**Restructuring stays a judgement call** (the tool informs, it does not
auto-split): group an oversized entity's observations by theme into new, more
specific sibling entities, then link them with `create_relations`. Dedup with
`open_nodes` before creating. A CRITICAL entity may already be unretrievable
whole — split it from its source before it grows further.

Thresholds and scan size are configurable via the `MAX_MCP_OUTPUT_TOKENS` /
`ENTITY_SIZE_*` environment variables (see [Configuration](#environment-variables)).

## Versioning safety & graph repair (v2.9.0+)

Every write path that supersedes an existing entity version — `add_observations`,
`add_observations_batch`, `delete_observations`, `update_entities_batch`, and the
upsert case of `create_entities` / `create_entities_batch` — goes through one
shared versioning helper. It closes **every** live version of the name, creates
the new version, and copies the old version's live relationships onto it with
`MERGE (newE)-[r:RELATES_TO {id: rel.id}]->(to)`, resolved against the
counterpart's single newest live version.

Before v2.9.0 each path carried its own copy of that logic and they disagreed,
which corrupted graphs in two ways:

- **Duplicated relationships.** Relationship copies used `CREATE`, once as the
  source's outgoing edge and once as the target's incoming edge. Any batch
  holding *both* endpoints of a relationship therefore copied it twice, and the
  count doubled again on every subsequent joint batch. One production node
  reached 39,382 physical live relationships for 15 logical ones, after which
  every write exhausted `db.memory.transaction.max` (512 MiB).
- **Multiple live versions and stranded edges.** Some paths opened a new live
  version without closing the previous one — the composite `(name, validTo)`
  constraint does not catch this, because Neo4j exempts rows with a NULL in the
  constrained property set — and `delete_observations` versioned the node
  without closing or copying its relationships at all. 48 names ended up with
  more than one live version and 358 live relationships were left attached to
  stale versions.

Two guards now bound the damage, both configurable (see
[Environment Variables](#environment-variables)):

| Variable | Default | What it does |
| --- | --- | --- |
| `NEO4J_TX_TIMEOUT_MS` | `60000` | Transaction timeout on every transaction and auto-commit query |
| `NEO4J_MAX_LIVE_RELATIONSHIPS` | `5000` | Refuses to version an entity whose live-relationship count is already above the ceiling, naming the entity and the repair command instead of loading the graph into transaction memory |

### Repairing an already-damaged graph — `kg:repair`

```bash
pnpm run kg:repair                      # DRY RUN (default) — reports, writes nothing
pnpm run kg:repair -- --apply           # execute the repair
pnpm run kg:repair -- --json            # machine-readable output
pnpm run kg:repair -- --batch-size 2000 # rows per inner transaction (default 5000)
pnpm run kg:repair -- --apply --passes 5 # max full passes; repeats while work remains (default 3)
```

Five idempotent steps, run in order, each as its own implicit transaction
(required by `CALL … IN TRANSACTIONS`):

1. Delete duplicate **live** relationships, keeping one per
   `(startNode, endNode, relationType)` between live versions.
2. Delete live relationships attached to a stale version that already have a
   live-to-live equivalent.
3. Delete duplicate **historical** relationships the same way.
4. Close duplicate live versions per name — keep the greatest `validFrom`, carry
   the losers' live relationships onto the survivor with `MERGE`, then stamp the
   originals (loser `i` closes at `now - i` ms, because `(name, validTo)` is
   unique).
5. Re-point any remaining stale-attached live relationship onto the live version
   of the same name, then delete the original.

Exit code is `1` when a dry run finds work to do (so a cron can alert), `0` when
the graph is clean or `--apply` completed, `2` on failure. Grouping stages carry
`min(elementId(r))` and `count(r)` only and never `collect()` a relationship
group — a `collect()` over a 39k-edge group exceeds the 512 MiB transaction cap
on its own, even with batched deletes.

Running the repair twice is a no-op the second time.

## MCP API Tools

The following tools are available to LLM client hosts through the Model Context Protocol:

### Entity Management

- **create_entities**
  - Create multiple new entities in the knowledge graph
  - Input: `entities` (array of objects)
    - Each object contains:
      - `name` (string): Entity identifier
      - `entityType` (string): Type classification
      - `domain` (string, optional): User-defined namespace for organization. Default: `null` (uncategorized)
      - `observations` (string[]): Associated observations

- **add_observations**
  - Add new observations to existing entities
  - Input: `observations` (array of objects)
    - Each object contains:
      - `entityName` (string): Target entity
      - `contents` (string[]): New observations to add

- **delete_entities**
  - Remove entities and their relations
  - Input: `entityNames` (string[])

- **delete_observations**
  - Remove specific observations from entities
  - Input: `deletions` (array of objects)
    - Each object contains:
      - `entityName` (string): Target entity
      - `observations` (string[]): Observations to remove

### Relation Management

- **create_relations**
  - Create multiple new relations between entities with enhanced properties
  - Input: `relations` (array of objects)
    - Each object contains:
      - `from` (string): Source entity name
      - `to` (string): Target entity name
      - `relationType` (string): Relationship type
      - `strength` (number, optional): Relation strength (0.0-1.0)
      - `confidence` (number, optional): Confidence level (0.0-1.0)
      - `metadata` (object, optional): Custom metadata fields

- **get_relation**
  - Get a specific relation with its enhanced properties
  - Input:
    - `from` (string): Source entity name
    - `to` (string): Target entity name
    - `relationType` (string): Relationship type

- **update_relation**
  - Update an existing relation with enhanced properties
  - Input: `relation` (object):
    - Contains:
      - `from` (string): Source entity name
      - `to` (string): Target entity name
      - `relationType` (string): Relationship type
      - `strength` (number, optional): Relation strength (0.0-1.0)
      - `confidence` (number, optional): Confidence level (0.0-1.0)
      - `metadata` (object, optional): Custom metadata fields

- **delete_relations**
  - Remove specific relations from the graph
  - Input: `relations` (array of objects)
    - Each object contains:
      - `from` (string): Source entity name
      - `to` (string): Target entity name
      - `relationType` (string): Relationship type

### Graph Operations

- **read_graph**
  - Read the entire knowledge graph
  - No input required

- **search_nodes**
  - Search for nodes whose name, type or observations contain the query
  - Input:
    - `query` (string): Plain text to find, in any letter case. It is not a pattern: `.`, `*`, `|` and brackets stand for themselves (v2.12.1+)
    - `domain` (string, optional): Filter by user-defined domain. Omit to search all domains
  - Known limit: an entity that another client changes or deletes during the search can be returned as it was just before or, in rare cases when it is changed, be missing

- **open_nodes**
  - Retrieve specific nodes by name
  - Input: `names` (string[])

- **flag_oversized_entities** (v2.8.0+)
  - List entities whose serialized size approaches or exceeds the MCP `open_nodes` output cap (default 25,000 tokens), ranked largest-first, so they can be split before they become unretrievable. Read-only; returns size metrics only (`est_tokens`, `ratio`, `state` of `OK`/`WARN`/`CRITICAL`, observation counts) — never full entity bodies, so the call can never itself breach the cap.
  - Input (all optional):
    - `limit` (number): number of largest entities to scan/rank (default: 50)
    - `warn_ratio` (number): fraction of the cap (0.0-1.0) for the WARN threshold (default: 0.8)
    - `include_ok` (boolean): include entities below the warn threshold (default: false)
  - See [Oversized-entity flagging](#oversized-entity-flagging-v280).

### Semantic Search

- **semantic_search**
  - Search for entities semantically using vector embeddings and similarity
  - Input:
    - `query` (string): The text query to search for semantically
    - `limit` (number, optional): Maximum results to return (default: 10; with a reranker configured, default: 5 reranked best-first; maximum: 10,000)
    - `min_similarity` (number, optional): Minimum similarity threshold on Neo4j's normalised cosine scale (0.0-1.0, where 0.5 ≈ unrelated; default: 0 = disabled — see [Result counts, ordering & `min_similarity`](#result-counts-ordering--min_similarity))
    - `entity_types` (string[], optional): Return only entities of these types
    - `domain` (string, optional): Filter by user-defined domain. Omit to search all domains
    - `hybrid_search` (boolean, optional): Combine keyword and semantic search (default: true)
    - `semantic_weight` (number, optional): Weight of semantic results in hybrid search (0.0-1.0, default: 0.6)
  - Features:
    - Intelligently selects optimal search method (vector, keyword, or hybrid) based on query context
    - Searches by text when the query cannot be embedded or the vector index query fails; returns an empty list when nothing is similar enough
    - Maintains high performance with automatic optimization decisions

- **get_entity_embedding**
  - Get the vector embedding for a specific entity
  - Input:
    - `entity_name` (string): The name of the entity to get the embedding for

### Temporal Features

- **get_entity_history**
  - Get complete version history of an entity
  - Input: `entityName` (string)

- **get_relation_history**
  - Get complete version history of a relation
  - Input:
    - `from` (string): Source entity name
    - `to` (string): Target entity name
    - `relationType` (string): Relationship type

- **get_graph_at_time**
  - Get the state of the graph at a specific timestamp
  - Input: `timestamp` (number): Unix timestamp (milliseconds since epoch)

- **get_decayed_graph**
  - Get graph with time-decayed confidence values
  - Input: `options` (object, optional):
    - `reference_time` (number): Reference timestamp for decay calculation (milliseconds since epoch)
    - `decay_factor` (number): Optional decay factor override

## Embeddings & Reranking Setup

Semantic search needs an embedding provider. The server speaks the **OpenAI-compatible `/embeddings` API**, so it works with OpenAI, Cloudflare Workers AI, or any self-hosted OpenAI-compatible endpoint (Ollama, LM Studio, vLLM). An optional **cross-encoder reranker** re-scores semantic search candidates for better precision.

### The one rule that matters: dimensions must match

```
EMBEDDING_DIMENSIONS  ==  NEO4J_VECTOR_DIMENSIONS  ==  the model's NATIVE output dimension
```

The Neo4j vector index is created at a fixed dimension. A vector of any other length can never be indexed — and as of v2.6.0 the server **refuses to write it** (see [Graceful degradation](#graceful-degradation--failure-behaviour)). The dimension is a property of the *model*, so pick the model first, then set both variables to its native output size.

### The other thing to know: input context windows

Each model also has a **maximum input length**, and text past it is truncated *before* it is vectorised — so a very long entity is embedded from its **head only**, and anything beyond the cutoff becomes unreachable by `semantic_search`. Keep entities reasonably sized (split oversized ones) for good recall.

| Model | Role | Max input | Truncation |
|---|---|---|---|
| `@cf/qwen/qwen3-embedding-0.6b` | embedding | **8,192 tokens** | full text is sent; Cloudflare truncates the overflow server-side |
| `text-embedding-3-small` / `-large` | embedding | 8,191 tokens | OpenAI truncates server-side |
| `@cf/baai/bge-reranker-base` | reranker | **512 tokens** (query + passage) | each passage is truncated client-side to `RERANK_MAX_PASSAGE_CHARS` (default 2,000 chars ≈ this window) before scoring |

> Cloudflare's docs are currently inconsistent on the qwen3 embedding limit — the [model page](https://developers.cloudflare.com/workers-ai/models/qwen3-embedding-0.6b/) and [AI Search table](https://developers.cloudflare.com/ai-search/configuration/models/supported-models/) say 8,192 tokens; the launch changelog says 4,096. Treat ~4K as a conservative floor if a single entity sits near the limit.

### Option A — OpenAI (default)

```bash
OPENAI_API_KEY=sk-...
OPENAI_EMBEDDING_MODEL=text-embedding-3-small   # 1536 dimensions (default)
NEO4J_VECTOR_DIMENSIONS=1536
```

Nothing else needed — the OpenAI endpoint is the built-in default.

### Option B — Cloudflare Workers AI (free plan works)

Cloudflare's free Workers AI allocation (**10,000 neurons/day**) comfortably covers a personal knowledge graph — a full re-embed of ~2,000 entities fits inside a single day's free quota, and steady-state usage (query embeddings + incremental backfill) is a tiny fraction of that.

1. **Create a token**: Cloudflare dashboard → My Profile → **API Tokens** → Create Token → use the **Workers AI** template (or a custom token with `Account → Workers AI → Read`). This single permission covers both embeddings and the reranker.
2. **Find your account ID**: dashboard → any zone → right sidebar, or **Workers & Pages** overview.
3. **Configure:**

```bash
EMBEDDING_API_KEY=<your-cf-workers-ai-token>
EMBEDDING_API_ENDPOINT=https://api.cloudflare.com/client/v4/accounts/<your-account-id>/ai/v1/embeddings
EMBEDDING_MODEL=@cf/qwen/qwen3-embedding-0.6b   # native 1024 dimensions
EMBEDDING_DIMENSIONS=1024
NEO4J_VECTOR_DIMENSIONS=1024

# Optional but recommended: cross-encoder reranker (same token)
RERANK_ENABLED=true
RERANK_ACCOUNT_ID=<your-account-id>
RERANK_MODEL=@cf/baai/bge-reranker-base
RERANK_API_KEY=<your-cf-workers-ai-token>
```

### Option C — Any OpenAI-compatible endpoint (Ollama, LM Studio, vLLM)

```bash
EMBEDDING_API_KEY=anything-non-empty            # some local servers ignore auth but the key must be set
EMBEDDING_API_BASE_URL=http://localhost:11434/v1  # /embeddings is appended automatically
EMBEDDING_MODEL=nomic-embed-text                # check your model's native dimension!
EMBEDDING_DIMENSIONS=768
NEO4J_VECTOR_DIMENSIONS=768
```

### Result counts, ordering & `min_similarity`

Defaults are **reranker-aware** (v2.7.0+). Vector recall is always `limit ?? 10`; the reranker only re-orders *within* that recalled set and trims the default return:

| Scenario | Vector recall | Returned | Final order |
|---|---|---|---|
| No reranker, default | 10 | **10** | hybrid score, best-first |
| Reranker configured, default | 10 | **5** (`RERANK_TOP_K`) | cross-encoder, best-first |
| Explicit `limit: N` (either mode) | N | **N** (10,000 at most) | as above |
| Reranker fails → fail-open | 10 / N | **5 / N** | hybrid score, sliced to the return count |

Two env knobs govern the reranker, and they mean different things:

- **`RERANK_TOP_K`** (default **5**) — the default *return count* when a reranker is configured. Only applies when no explicit `limit` is given.
- **`RERANK_TOP_N`** (default **20**) — the *scoring-payload cap*: how many recall candidates are sent to the cross-encoder for scoring. It is **not** a return count. With an explicit `limit` larger than `RERANK_TOP_N`, the first `RERANK_TOP_N` candidates are cross-encoder-ordered and the unscored remainder is appended in recall order, so the `limit` contract always holds.

**Ordering guarantees:** with a reranker, results are cross-encoder best-first (the response is defensively score-sorted server-side). Without a reranker — and on any reranker failure (fail-open) — results follow the hybrid-score order (v2.7.0+).

**Filters:** `domain`, `include_null_domain`, `entity_types` and `min_similarity` are part of the vector search, not applied to its result (v2.12.3+). Past versions of an entity take no places, and each name is returned once. The vector search picks the entities; the hybrid score and the reranker only order them.

- **Up to 10,000 live entities match the domain and types** (without a filter: are in the graph): the query is compared with each of them. You get the best `limit` matches, exactly. This takes about 0.1 seconds for 2,500 entities and 0.5 seconds for 10,000 (1,536 dimensions, on a laptop).
- **More than that:** the vector index offers candidates. It is approximate, and so are its scores, so a better match can be missed, and one very close to `min_similarity` can fall on either side. When too few candidates can be used, the search asks for more, up to 10,000, and then compares the query with every match, which needs about 150 bytes of database memory for each name. An entity that changes during such a search can be missing from that one result.
- **Limit:** 10,000 at most. A higher `limit` is lowered to that.
- **An entity that changed and waits for its new embedding** is found by its last one. The vector search then ranks it by its earlier text, but the filters look at its current version, and that is what you get and what the reranker reads.
- **An entity that never had an embedding** takes no part in a vector search. When that is so for every matching entity, the search goes by text instead.
- **An entity that is deleted or changed during the search** is left out of that result, which is then not cached. In rare cases the search does not notice that another client changes an entity: it is missing, and the result can be cached. An entity without an `id`, from before versioning, is returned with its new text, or left out if its type or domain changed. The reranker works after that check.
- **Time:** the queries of the vector search share `NEO4J_TX_TIMEOUT_MS` as their time limit in the database, and counting and comparing have at most 15 seconds each. Waiting for a connection comes on top. The steps after it, which read relations and compute the hybrid score, have that limit for each of their queries.
- **When a step fails or ends late**, the result can miss matches or be short. It is not cached, so the next search tries again. If nothing was found either, that is no answer: the search goes by text instead, which knows the filters but not `min_similarity`.
- **Neo4j before 5.18** cannot compare. Only the index is asked, for up to 10,000 candidates, so a filtered search can miss matches, an entity that waits for its embedding is not found, results are not cached, and a search that finds nothing goes by text.

**`min_similarity`:** the threshold applies to **Neo4j's normalised cosine score** — `(cosine + 1) / 2`, so 0.5 ≈ unrelated and 1.0 = identical. The default is **0 (disabled)**. Absolute floors are not meaningful on this scale for typical embedding models: measured with qwen3 embeddings, top-20 scores cluster around 0.71–0.90 for relevant *and* irrelevant queries alike, so any floor that blocks junk also blocks real queries. The parameter is retained per-call for power users (an explicit `0` works).

### Switching models (dimension migration)

Changing to a model with a **different native dimension** requires rebuilding the vector index and re-embedding — vectors of the old dimension cannot coexist with the new index. With the server stopped:

```cypher
DROP INDEX entity_embeddings IF EXISTS;

MATCH (e:Entity) WHERE e.embedding IS NOT NULL
SET e.embedding = NULL, e.embeddingModel = NULL, e.embeddingGeneratedAt = NULL;

CREATE VECTOR INDEX entity_embeddings IF NOT EXISTS
FOR (n:Entity) ON (n.embedding)
OPTIONS { indexConfig: {
  `vector.dimensions`: 1024,            // the NEW dimension
  `vector.similarity_function`: 'cosine'
} };
```

Then update the `EMBEDDING_*` / `NEO4J_VECTOR_DIMENSIONS` variables and restart. The backfill cron (`EMBEDDING_BACKFILL_CRON`) re-embeds every entity automatically — tighten it to `*/1 * * * *` for the duration of the migration if you want it done in minutes rather than at the next daily tick.

### Graceful degradation / failure behaviour

The embedding pipeline is designed to fail **loudly into a safe state**, never silently corrupt:

| Condition | Behaviour |
|---|---|
| No provider configured (no `EMBEDDING_API_KEY`/`OPENAI_API_KEY`) | Server runs in **keyword-only mode**: BM25/keyword search works, `semantic_search` falls back, nothing is ever embedded. Random/mock vectors are never generated implicitly. |
| Entity changes while its embedding is being generated (v2.12.1+) | The embedding is **not saved**, because it describes the old text. The job runs again with the new text, up to three attempts in all; after that the backfill cron picks the entity up. |
| Embedding API call fails on entity write | Entity is persisted with `embedding = NULL`; the backfill cron retries later. Writes never block on the embedding provider. |
| Reranker errors (timeout, bad response, quota) | **Fail-open**: `semantic_search` returns the hybrid-ordered recall sliced to the return count (v2.7.0+; previously the full widened recall, unordered). Reranking is strictly additive. |
| Vector length ≠ `NEO4J_VECTOR_DIMENSIONS` (v2.6.0+) | Write is **rejected with a loud error** — a mismatched vector can never be indexed, so persisting it would silently corrupt search. The startup log also warns if `EMBEDDING_DIMENSIONS` ≠ `NEO4J_VECTOR_DIMENSIONS`. |
| `NODE_ENV=production` with a mock/fallback embedding service (v2.6.0+) | Embedding **writes are refused** (keyword-only mode + hard error log). `MOCK_EMBEDDINGS=true` is for tests and never counts as a provider in production. |

## Multi-Surface MCP Client Setup

When several MCP clients (Claude Code, Claude Desktop, Codex, etc.) share one knowledge graph, use a **hub-and-spoke topology**:

- **One server-side instance** owns all embedding writes: `WRITE_EMBEDDINGS_LOCALLY=true` (the default) plus a tight backfill cron (`EMBEDDING_BACKFILL_CRON='*/1 * * * *'`).
- **Every interactive client** runs as a **thin client**: `WRITE_EMBEDDINGS_LOCALLY=false`. Thin clients embed *queries* (so `semantic_search` works) but never write embeddings — a misconfigured laptop can therefore never pollute the shared store.

The canonical thin-client environment (substitute your own values):

```bash
NEO4J_URI=bolt://<your-neo4j-host>:7687
NEO4J_USERNAME=neo4j                  # NOTE: NEO4J_USERNAME — "NEO4J_USER" is silently ignored
NEO4J_PASSWORD=<password>
NEO4J_DATABASE=neo4j
NEO4J_VECTOR_DIMENSIONS=1024
EMBEDDING_API_KEY=<token>
EMBEDDING_API_ENDPOINT=https://api.cloudflare.com/client/v4/accounts/<account-id>/ai/v1/embeddings
EMBEDDING_MODEL=@cf/qwen/qwen3-embedding-0.6b
EMBEDDING_DIMENSIONS=1024
RERANK_ENABLED=true
RERANK_ACCOUNT_ID=<account-id>
RERANK_MODEL=@cf/baai/bge-reranker-base
RERANK_API_KEY=<token>
WRITE_EMBEDDINGS_LOCALLY=false
```

**Claude Code** (user scope, all projects):

```bash
claude mcp add-json kg -s user '{
  "command": "npx",
  "args": ["-y", "@henrychong-ai/mcp-neo4j-knowledge-graph"],
  "env": { /* canonical thin-client env above */ }
}'
```

**Claude Desktop** (`~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

```json
{
  "mcpServers": {
    "kg": {
      "command": "npx",
      "args": ["-y", "@henrychong-ai/mcp-neo4j-knowledge-graph"],
      "env": { "...": "canonical thin-client env above" }
    }
  }
}
```

**Codex** (`~/.codex/config.toml`):

```toml
[mcp_servers.kg]
command = "npx"
args = ["-y", "@henrychong-ai/mcp-neo4j-knowledge-graph"]

[mcp_servers.kg.env]
NEO4J_URI = "bolt://<your-neo4j-host>:7687"
# ... canonical thin-client env above, TOML syntax
```

Tips:

- **Secrets**: prefer a secret-manager wrapper (e.g. 1Password: `command: "op"`, `args: ["run", "--", "npx", "-y", "@henrychong-ai/mcp-neo4j-knowledge-graph"]` with `op://` references in `env`) over literal tokens in config files.
- **Query embeddings must match the index**: every client embeds its own queries, so all clients must use the same model/dimension as the server's index. A client on a different model returns no semantic hits.
- **After upgrading**: clear the npx cache so clients pick up the new version — `rm -rf ~/.npm/_npx/*/node_modules/@henrychong-ai` — then restart the client app. Long-lived apps (Claude Desktop) keep old server processes alive until restarted.

## Configuration

### Environment Variables

Configure the MCP server with these environment variables:

```bash
# Neo4j Connection Settings
NEO4J_URI=bolt://127.0.0.1:7687
NEO4J_USERNAME=neo4j
NEO4J_PASSWORD=your_password
NEO4J_DATABASE=neo4j

# Vector Search Configuration
NEO4J_VECTOR_INDEX=entity_embeddings   # Must name an existing index: otherwise semantic_search goes by text
NEO4J_VECTOR_DIMENSIONS=1536
NEO4J_SIMILARITY_FUNCTION=cosine

# Embedding Service Configuration
OPENAI_API_KEY=your-openai-api-key
OPENAI_EMBEDDING_MODEL=text-embedding-3-small

# Provider-neutral embedding config (v2.5.0+) — ANY OpenAI-compatible endpoint.
# These fall back to the OPENAI_* names above, so existing setups are unaffected.
# Example: Cloudflare Workers AI qwen3-embedding-0.6b (1024-dim):
#   EMBEDDING_API_KEY=<cf-workers-ai-token>
#   EMBEDDING_API_BASE_URL=https://api.cloudflare.com/client/v4/accounts/<id>/ai/v1
#   EMBEDDING_MODEL=@cf/qwen/qwen3-embedding-0.6b
#   EMBEDDING_DIMENSIONS=1024     # MUST match NEO4J_VECTOR_DIMENSIONS and the model's NATIVE output
#                                 # dim. Sets the reported/index dimension only — it is NOT sent in
#                                 # the embeddings request (not all OpenAI-compatible endpoints accept
#                                 # a `dimensions` param), so it cannot truncate an OpenAI vector;
#                                 # choose a model whose native output dim already matches.
# With NO provider configured (and MOCK_EMBEDDINGS unset) the server runs keyword-only
# (no random-vector mock). Set MOCK_EMBEDDINGS=true for deterministic test vectors.

# Optional cross-encoder reranker (v2.5.0+) — re-scores semantic_search candidates.
# Disabled unless RERANK_ENABLED=true AND an endpoint + key resolve. Fail-open on any error
# (v2.7.0+: fail-open returns the hybrid-ordered recall sliced to the return count).
RERANK_ENABLED=false
# RERANK_MODEL=@cf/baai/bge-reranker-base
# RERANK_ENDPOINT=https://api.cloudflare.com/client/v4/accounts/<id>/ai/run/@cf/baai/bge-reranker-base
# RERANK_ACCOUNT_ID=<id>          # alternative to RERANK_ENDPOINT (derives the URL from model)
# RERANK_API_KEY=<token>          # falls back to EMBEDDING_API_KEY
# RERANK_TOP_N=20                 # scoring-payload cap (candidates sent to the cross-encoder) — NOT a return count
# RERANK_TOP_K=5                  # default return count with a reranker (explicit `limit` always wins; v2.7.0: was 10)
# RERANK_MAX_PASSAGE_CHARS=2000  RERANK_TIMEOUT_MS=5000

# Embedding Pipeline Topology (v2.3.0+)
WRITE_EMBEDDINGS_LOCALLY=true       # Default true. Set to "false" on thin-client hosts (e.g. laptops)
                                     # to skip queueing embedding jobs on entity writes; entities are
                                     # persisted with embedding=NULL and a server-side instance is
                                     # responsible for backfilling. Read paths still use the embedding
                                     # service for query embeddings, so OPENAI_API_KEY is still
                                     # required for semantic_search unless you accept BM25-only fallback.
EMBEDDING_BACKFILL_CRON='0 19 * * *' # Cron schedule for scheduleIncrementalRegeneration. Default
                                     # 19:00 UTC daily (= 03:00 SGT). Server-side instances may
                                     # tighten to '*/1 * * * *' for ~1-minute backfill latency.
EMBEDDING_STALE_CLAIM_MS=300000      # (v2.4.0+) Claims older than this age are auto-released back
                                     # to 'pending' on the next processJobs tick. Default 5 minutes.
                                     # Increase if your worker's batch processing time can exceed
                                     # this; decrease for faster recovery from worker crashes.

# Oversized-Entity Flagging (v2.8.0+) — early-warning before an entity outgrows
# the open_nodes cap. All advisory; sizing is a conservative chars-per-token estimate.
MAX_MCP_OUTPUT_TOKENS=25000          # Assumed open_nodes output cap (tokens) the sizes are measured against.
                                     # Set to match your client/harness cap if it differs from the 25k default.
ENTITY_SIZE_WARN_RATIO=0.8           # Fraction of the cap at/above which an entity is flagged WARN.
ENTITY_SIZE_CRITICAL_RATIO=1.0       # Fraction of the cap at/above which an entity is flagged CRITICAL
                                     # (>= warn ratio; already at/over the cap → may be unretrievable whole).
ENTITY_SIZE_WARN_ON_WRITE=true       # When true, write tools (create/add/update batch) append a non-fatal
                                     # warnings[] field naming any touched entity that crosses WARN/CRITICAL.
ENTITY_SIZE_SCAN_LIMIT=50            # Default number of largest entities scanned/ranked per pass.

# Embedding rate limit: at most this many requests per interval, in milliseconds.
EMBEDDING_RATE_LIMIT_TOKENS=20
EMBEDDING_RATE_LIMIT_INTERVAL=60000

# A number setting that is mistyped, zero or negative is ignored: the server logs a
# warning that names it and uses the default (v2.12.1+).

# Temporal Versioning Safety (v2.9.0+) — see "Versioning safety & graph repair".
NEO4J_TX_TIMEOUT_MS=60000            # Transaction timeout (ms) applied to EVERY transaction and
                                     # auto-commit query. Without it an abandoned transaction holds
                                     # its write locks until the server kills the connection, which on
                                     # a server with no db.transaction.timeout configured is never.
NEO4J_MAX_LIVE_RELATIONSHIPS=5000    # Pre-flight ceiling on the live relationships one entity version
                                     # may carry. Versioning has to read them all into transaction
                                     # memory; past a few thousand that alone exhausts
                                     # db.memory.transaction.max and every write on the database fails.
                                     # Over the limit the write is refused with an error naming the
                                     # entity, its count, and `pnpm kg:repair`.

# Logging Configuration
LOG_LEVEL=warn              # Log level: debug, info, warn, error, silent (default: warn)
DEBUG=true                  # Enable debug mode (enables additional diagnostic tools)

# Prometheus Metrics (Optional - Production Monitoring)
ENABLE_PROMETHEUS_METRICS=true  # Enable metrics collection and HTTP endpoint
```

### Prometheus Metrics

The MCP server includes built-in Prometheus metrics for production observability. Metrics are **disabled by default** to minimize local machine overhead and only enabled when explicitly configured.

#### Enabling Metrics

Set the environment variable to enable metrics collection:

```bash
export ENABLE_PROMETHEUS_METRICS=true
```

When enabled, the metrics server starts on **port 9091** and exposes a `/metrics` endpoint in Prometheus exposition format.

#### Available Metrics

**Query Performance:**

- `mcp_query_duration_seconds` - Histogram tracking query execution time
  - Labels: `operation` (loadGraph, searchNodes, openNodes, semanticSearch), `cache_status` (hit, miss, disabled)
  - Buckets: 1ms, 5ms, 10ms, 50ms, 100ms, 500ms, 1s, 5s

**Cache Performance (ready for future cache integration):**

- `mcp_cache_hits_total` - Counter for cache hits
- `mcp_cache_misses_total` - Counter for cache misses
- `mcp_cache_invalidations_total` - Counter for cache invalidations
- `mcp_cache_size_current` - Gauge for current cache size

**Process Metrics:**

- Default Node.js process metrics (CPU, memory, event loop, garbage collection)

#### Accessing Metrics

Once enabled, metrics are available at:

```bash
curl http://localhost:9091/metrics
```

#### Production Deployment

For production deployments, configure Prometheus to scrape the metrics endpoint:

```yaml
scrape_configs:
  - job_name: 'mcp-kg-server'
    scrape_interval: 30s
    static_configs:
      - targets: ['localhost:9091']
        labels:
          instance: 'mcp-neo4j-knowledge-graph'
          environment: 'production'
```

Metrics can then be visualized in Grafana with custom dashboards showing:

- Query performance trends
- Cache hit/miss ratios
- System resource utilization
- Operation latency distributions

#### Port Selection

Port 9091 is chosen to avoid conflicts with common Prometheus exporters:

- 9090: Prometheus server
- 9099: neo4j-exporter
- 9100: node-exporter

### Command Line Options

The Neo4j CLI tools support the following options:

```
--uri <uri>              Neo4j server URI (default: bolt://127.0.0.1:7687)
--username <username>    Neo4j username (default: neo4j)
--password <password>    Neo4j password (default: memento_password)
--database <n>           Neo4j database name (default: neo4j)
--vector-index <n>       Vector index name (default: entity_embeddings)
--dimensions <number>    Vector dimensions (default: 1536)
--similarity <function>  Similarity function (cosine|euclidean) (default: cosine)
--recreate               Force recreation of constraints and indexes
--no-debug               Disable detailed output (debug is ON by default)
```

### Embedding Models

Available OpenAI embedding models:

- `text-embedding-3-small`: Efficient, cost-effective (1536 dimensions)
- `text-embedding-3-large`: Higher accuracy, more expensive (3072 dimensions)
- `text-embedding-ada-002`: Legacy model (1536 dimensions)

#### OpenAI API Configuration

To use semantic search, you'll need to configure OpenAI API credentials:

1. Obtain an API key from [OpenAI](https://platform.openai.com/api-keys)
2. Configure your environment with:

```bash
# OpenAI API Key for embeddings
OPENAI_API_KEY=your-openai-api-key
# Default embedding model
OPENAI_EMBEDDING_MODEL=text-embedding-3-small
```

> **Note**: For testing environments, the system will mock embedding generation if no API key is provided. However, using real embeddings is recommended for integration testing.

## Integration with Claude Desktop

### Configuration

Add this to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "neo4j-kg": {
      "command": "npx",
      "args": ["-y", "@henrychong-ai/mcp-neo4j-knowledge-graph"],
      "env": {
        "NEO4J_URI": "bolt://127.0.0.1:7687",
        "NEO4J_USERNAME": "neo4j",
        "NEO4J_PASSWORD": "your_password",
        "NEO4J_DATABASE": "neo4j",
        "NEO4J_VECTOR_INDEX": "entity_embeddings",
        "NEO4J_VECTOR_DIMENSIONS": "1536",
        "NEO4J_SIMILARITY_FUNCTION": "cosine",
        "OPENAI_API_KEY": "your-openai-api-key",
        "OPENAI_EMBEDDING_MODEL": "text-embedding-3-small",
        "DEBUG": "true"
      }
    }
  }
}
```

Alternatively, for local development, you can use:

```json
{
  "mcpServers": {
    "neo4j-kg": {
      "command": "/path/to/node",
      "args": ["/path/to/mcp-neo4j-knowledge-graph/dist/index.js"],
      "env": {
        "NEO4J_URI": "bolt://127.0.0.1:7687",
        "NEO4J_USERNAME": "neo4j",
        "NEO4J_PASSWORD": "your_password",
        "NEO4J_DATABASE": "neo4j",
        "NEO4J_VECTOR_INDEX": "entity_embeddings",
        "NEO4J_VECTOR_DIMENSIONS": "1536",
        "NEO4J_SIMILARITY_FUNCTION": "cosine",
        "OPENAI_API_KEY": "your-openai-api-key",
        "OPENAI_EMBEDDING_MODEL": "text-embedding-3-small",
        "DEBUG": "true"
      }
    }
  }
}
```

> **Important**: Always explicitly specify the embedding model in your Claude Desktop configuration to ensure consistent behavior.

### Recommended System Prompts

For optimal integration with Claude, add these statements to your system prompt:

```
You have access to a Neo4j knowledge graph memory system, which provides you with persistent memory capabilities.
Your memory tools are provided by a sophisticated knowledge graph implementation.
When asked about past conversations or user information, always check the knowledge graph first.
You should use semantic_search to find relevant information in your memory when answering questions.
```

### Testing Semantic Search

Once configured, Claude can access the semantic search capabilities through natural language:

1. To create entities with semantic embeddings:

   ```
   User: "Remember that Python is a high-level programming language known for its readability and JavaScript is primarily used for web development."
   ```

2. To search semantically:

   ```
   User: "What programming languages do you know about that are good for web development?"
   ```

3. To retrieve specific information:

   ```
   User: "Tell me everything you know about Python."
   ```

The power of this approach is that users can interact naturally, while the LLM handles the complexity of selecting and using the appropriate memory tools.

### Real-World Applications

The adaptive search capabilities provide practical benefits:

1. **Query Versatility**: Users don't need to worry about how to phrase questions - the system adapts to different query types automatically

2. **Failure Resilience**: When the vector search fails and finds nothing, or no matching entity has an embedding yet, the system searches by text without user intervention

3. **Performance Efficiency**: By intelligently selecting the optimal search method, the system balances performance and relevance for each query

4. **Improved Context Retrieval**: LLM conversations benefit from better context retrieval as the system can find relevant information across complex knowledge graphs

For example, when a user asks "What do you know about machine learning?", the system can retrieve conceptually related entities even if they don't explicitly mention "machine learning" - perhaps entities about neural networks, data science, or specific algorithms. A semantic search that works and finds nothing above `min_similarity` returns nothing.

## Integration with Claude Code

### Configuration

Add this to your `~/.claude.json`:

```json
{
  "mcpServers": {
    "neo4j-kg": {
      "command": "npx",
      "args": ["-y", "@henrychong-ai/mcp-neo4j-knowledge-graph"],
      "env": {
        "NEO4J_URI": "bolt://127.0.0.1:7687",
        "NEO4J_USERNAME": "neo4j",
        "NEO4J_PASSWORD": "your_password",
        "NEO4J_DATABASE": "neo4j",
        "NEO4J_VECTOR_INDEX": "entity_embeddings",
        "NEO4J_VECTOR_DIMENSIONS": "1536",
        "NEO4J_SIMILARITY_FUNCTION": "cosine",
        "OPENAI_API_KEY": "your-openai-api-key",
        "OPENAI_EMBEDDING_MODEL": "text-embedding-3-small"
      }
    }
  }
}
```

### Verify MCP Tools Available

In a Claude Code session, the MCP tools will be automatically available. You can verify by asking:

```
Show me the available MCP tools for the knowledge graph
```

You should see tools like:

- `mcp__kg__create_entities`
- `mcp__kg__create_relations`
- `mcp__kg__add_observations`
- `mcp__kg__search_nodes`
- `mcp__kg__semantic_search`
- And more...

## Testing Your Setup

### Step 1: Create Your First Entity

In Claude Desktop or Claude Code, say:

```
Use the knowledge graph to create an entity named "Python"
of type "Programming Language" with the observation
"General-purpose, high-level programming language known for readability"
```

### Step 2: Search for the Entity

```
Search the knowledge graph for "Python"
```

Claude should find your entity using the `mcp__kg__search_nodes` tool.

### Step 3: Add More Observations

```
Add these observations to the Python entity:
- Created by Guido van Rossum in 1991
- Popular for data science, web development, and automation
- Dynamic typing with interpreted execution
```

### Step 4: Verify in Neo4j Browser

Open `http://localhost:7474` and run:

```cypher
MATCH (e:Entity {name: "Python"})
WHERE e.validTo IS NULL
RETURN e
```

You should see your entity with all observations.

### Step 5: Test Semantic Search (If OpenAI API Key Configured)

```
Perform a semantic search for "programming languages for beginners"
```

The Python entity should appear in results based on semantic similarity.

## Troubleshooting

### Schema Constraint Configuration

Temporal versioning requires a **composite uniqueness constraint** in your Neo4j database:

```cypher
CREATE CONSTRAINT entity_name
FOR (e:Entity)
REQUIRE (e.name, e.validTo) IS UNIQUE;
```

If you see `Node already exists` errors, your database has an old single-field constraint. See `docs/SCHEMA_CONSTRAINT_FIX.md` for diagnosis and fix instructions.

### Vector Search Diagnostics

The MCP server includes built-in diagnostic capabilities to help troubleshoot vector search issues:

- **Embedding Verification**: The system checks if entities have valid embeddings and automatically generates them if missing
- **Vector Index Status**: Verifies that the vector index exists and is in the ONLINE state
- **Fallback Search**: If the query cannot be embedded, the vector search fails, or no matching entity has an embedding, `semantic_search` searches by text instead and logs why. A vector search that works and finds nothing returns an empty list
- **Detailed Logging**: Comprehensive logging of vector search operations for troubleshooting

### Debug Tools (when DEBUG=true)

Additional diagnostic tools become available when debug mode is enabled:

- **diagnose_vector_search**: Information about the Neo4j vector index, embedding counts, and search functionality
- **force_generate_embedding**: Forces the generation of an embedding for a specific entity
- **debug_embedding_config**: Information about the current embedding service configuration

### Developer Reset

To completely reset your Neo4j database during development:

```bash
# Stop the container (if using Docker)
docker stop neo4j-kg

# Remove the container (if using Docker)
docker rm neo4j-kg

# Delete the data volume (if using Docker)
docker volume rm neo4j-kg_data

# For Neo4j Desktop, right-click your database and select "Drop database"

# Restart the database
# For Docker:
docker run -d \
  --name neo4j-kg \
  --restart unless-stopped \
  -p 7474:7474 \
  -p 7687:7687 \
  -v neo4j-kg_data:/data \
  -v neo4j-kg_logs:/logs \
  -e NEO4J_AUTH=neo4j/your_password \
  neo4j:5.26-community

# For Neo4j Desktop:
# Click the "Start" button for your database

# Reinitialize the schema
pnpm run neo4j:init
```

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## License

[MIT](LICENSE) - See the LICENSE file for details.

## Acknowledgments

Built on foundational work by [Gannon Hall](https://github.com/gannonh). For the original implementation, see [@gannonh/memento-mcp](https://github.com/gannonh/memento-mcp).
