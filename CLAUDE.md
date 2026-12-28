# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**@henrychong-ai/mcp-neo4j-knowledge-graph** is a Model Context Protocol (MCP) server implementing a Neo4j-based knowledge graph with temporal versioning and semantic search capabilities. Maintained by Henry Chong, built on foundational work by Gannon Hall.

**Key Features:**

- Temporal versioning for entities and relations (track historical changes)
- Neo4j graph database as primary storage backend
- Vector embeddings and semantic search via OpenAI
- MCP server for Claude Desktop and Claude Code integration
- Full test coverage with Vitest

## Public Repository

This repository is public. Maintainer-only operational notes, when present, are in the untracked `CLAUDE.local.md`.

**Public-content gate:** `pnpm run public:check` (`scripts/check-public-sanitization.mjs`) reads every git-tracked file, and every tracked file name, and fails on:

| Rule | Fails on | Passes |
| ---- | -------- | ------ |
| Personal home path | a home directory under `/Users` with a real name | a placeholder name (`you`, `username`, `<name>`) |
| Secret reference | an `op://` reference that names a real vault | the bare scheme in prose; a placeholder vault (`your-…`, `example…`, `vault`) |
| Account host | a named 1Password account host | the shared sign-in hosts; `your-…` and `example…` names |
| Tailnet host | any `*.ts.net` name | a `your-…`, `example…` or `tailnet…` label |
| Private server name | the `vps-<n>` form | nothing |
| Server deployment path | the two server directories under `/opt` that hold deployment backups and scripts | any other `/opt` path |
| Email address | any address | reserved example domains, GitHub no-reply addresses, the contact published in `package.json` |
| Known private identifier | a 32-character hexadecimal token whose SHA-256 is on the list in the script | every other token |

- **Where it runs:** `pnpm run check`; the last step of `.husky/pre-commit` (with `--staged`, which reads the staged content the commit will contain rather than the files on disk); its own CI step. On a public repository CI reports a leak only after the push, so the pre-commit step is the one that prevents it. Never commit with `--no-verify`.
- **Never write a private value into the script, its tests or any doc.** An exact identifier goes in as its SHA-256 only (hash the lowercase value with no trailing newline). Everything else is matched by shape.
- **The script and its tests are scanned too.** Describe a forbidden shape in words; in tests, build it from fragments at runtime.
- **A finding is fixed, not allow-listed.** Replace the value with a placeholder, or move the note to `CLAUDE.local.md`. Widening an allow list is the owner's decision.
- **A finding names the file, line and rule, never the matched text.** CI logs of a public repository are public.
- **Out of reach:** untracked and git-ignored files, commit messages, git history, and text that is not UTF-8.

## Tech Stack

| Layer           | Technology                         |
| --------------- | ---------------------------------- |
| Runtime         | Node.js >=24 LTS                   |
| Language        | TypeScript 7.1 (`typescript@~7.1`), ES2024 target |
| Package Manager | pnpm 12 (pinned in `packageManager`; settings in `pnpm-workspace.yaml`) |
| Database        | Neo4j 5.13+ (Community/Enterprise) |
| Protocol        | MCP SDK                            |
| Validation      | Zod                                |
| Embeddings      | OpenAI-compatible (OpenAI / Cloudflare Workers AI / any); default text-embedding-3-small; optional bge reranker (v2.5.0+) |
| Testing         | Vitest + @vitest/coverage-v8       |
| Linting         | Oxlint (typescript, unicorn, oxc, import, promise, node, vitest plugins) |
| Formatting      | Biome (formatter-only, linter disabled)         |
| Git Hooks       | Husky: gitleaks, lint-staged, public-content gate |

**Lint exception:** `.oxlintrc.json` turns `preserve-caught-error` off for `src/embeddings/OpenAIEmbeddingService.ts`. The caught value there can be an AxiosError whose request config holds the `Authorization: Bearer` header, so it must never be attached as `cause` to a rethrown error.

**Tests are linted.** There is no `.eslintignore` (Oxlint honours that file, and it used to exclude every test). Build and coverage ignores live in `.oxlintrc.json` `ignorePatterns`. An `overrides` entry for test files (`**/__vitest__/**`, `**/__test-utils__/**`, `*.test.ts`, `*.spec.ts`, `vitest.setup.ts`) relaxes four rules; counts are from the first run with tests included (1166 diagnostics):

| Rule | Hits | Setting for tests | Reason |
| ---- | ---- | ----------------- | ------ |
| `vitest/require-mock-type-parameters` | 869 | off | Opinionated. Tests are excluded from `tsc` (`tsconfig.json`), so a type parameter on each `vi.fn()` would never be checked. |
| `typescript/no-explicit-any` | 172 | off | Same reason. `any` is how tests build partial mocks and reach private members. |
| `no-new` | 7 | off | A constructor run for its effect (it warns, throws, or calls `ensureSchema`) is the thing under test. |
| `vitest/no-standalone-expect` | 18 | on, with `additionalTestBlockFunctions` | Two OpenAI test files alias `it` / `it.skip` as `conditionalTest` and `skipIfNoKeyOrMockEnabled`; the rule has to be told those are test blocks. |

Inline disables, each with its reason: `vitest/require-to-throw-message` on one refused-connection assertion in `PrometheusMetrics.comprehensive.test.ts`. In source, `no-unused-private-class-members` (which covers TypeScript `private` members since Oxlint 1.98) on `KnowledgeGraphManager.updateEntityEmbedding`, which only a test calls. Everything else the first run reported (100 diagnostics) was fixed in the tests. Do not weaken an assertion to satisfy a lint rule.

### TypeScript and tsconfig

**The compiler is pinned to the 7.1 line: `typescript@~7.1`.** Add `typescript` only with the range: without it, npm's `latest` decides, and that moves to the next minor on its own. If `pnpm add` writes a caret into `package.json`, put the tilde back by hand and run `pnpm install`. At the move from 6.0.3 to 7.1.2 (2026-12-28) the emitted `.js` and `.d.ts` files were the same, apart from one empty `{}` that 7.1 drops from an import.

**`tsconfig.json` follows the team standard for a Node package emitted with `tsc`.** `strict` plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noImplicitReturns`, `noImplicitOverride`, `noFallthroughCasesInSwitch` and `useUnknownInCatchVariables`; `verbatimModuleSyntax` with `isolatedModules`; `module` and `moduleResolution` `NodeNext`; `target` and `lib` `ES2024` (no DOM types); `types: ["node"]` (since TypeScript 6 no `@types` package loads by default); `rootDir` `src`, `outDir` `dist`; `declaration` and `sourceMap`. There is no `paths` alias, because `tsc` does not rewrite an alias in the emitted imports. Tests and the test helpers under `src/**/__test-utils__/` stay excluded from `tsc`, so neither is emitted into `dist/`.

**`declarationMap` stays off, against the template.** A `.d.ts.map` points at the `.ts` file under `src/`, and the package publishes only `dist/` (`files` in `package.json`), so the maps would resolve to nothing for a consumer. Turning the flag on adds one map per source file to the package (66 files as of v2.10.1: 268 packed files against 202). Check `npm pack --dry-run` after any change to the emit options.

Three flags were turned on with the TypeScript 6 move. What each asks of new code:

| Flag | Rule |
| ---- | ---- |
| `verbatimModuleSyntax` | A name used only as a type is imported with `import type` (or an inline `type`). A plain import is kept in the emitted JavaScript and loads that module at runtime. |
| `noPropertyAccessFromIndexSignature` | Keys that come from an index signature are read with brackets: `process.env['NEO4J_URI']`, `args['query']`, `node['observations']`. Same property read as the dot form. |
| `exactOptionalPropertyTypes` | `x?: T` no longer accepts an explicit `undefined`. Where the code passes one, declare the property `x?: T \| undefined`. |

- **Do not satisfy `exactOptionalPropertyTypes` by leaving a key out in storage or versioning code.** A key that is present with the value `undefined` and a key that is absent are different inputs to Neo4j query parameters and to `versionEntities`, which inherits a field only when its key is absent. Widen the type instead; changing what is passed is a behaviour change and needs its own tests.
- **Merge a Neo4j config over its defaults with `resolveNeo4jConfig` (`src/storage/neo4j/Neo4jConfig.ts`), never with a spread.** `{ ...DEFAULT_NEO4J_CONFIG, ...config }` copies an explicit `undefined` over the default, and `StorageProviderFactory.createProvider` passes one for every option its caller left out. The helper keeps the default for a key that is absent or `undefined` and takes every other value as a spread would. `Neo4jStorageProvider`, `Neo4jConnectionManager` and `Neo4jSchemaManager` all use it, and their config parameter is typed `Neo4jConfigInput` (each key optional and `| undefined`). Pinned by `src/storage/__vitest__/neo4j/Neo4jConfigDefaults.test.ts`, which also pins the start-up path's resolved configuration as a JSON string.

## Getting Started

See **[README.md](README.md)** for complete setup instructions covering installation, Neo4j setup, MCP client configuration, and testing.

## Development Commands

### Build & Development

```bash
pnpm run build              # TypeScript compilation + executable permissions
pnpm run dev               # Watch mode for development
pnpm run prepare           # Installs the Husky git hooks (runs after pnpm install); does not build
```

### Testing

```bash
pnpm test                  # Run all tests
pnpm run test:watch        # Watch mode
pnpm run test:verbose      # Detailed output
pnpm run test:coverage     # Coverage report
pnpm run test:integration  # Integration tests (requires Neo4j)
```

### Code Quality

```bash
pnpm run lint              # Oxlint check
pnpm run lint:fix          # Oxlint auto-fix
pnpm run format            # Biome formatting
pnpm run format:check      # Biome format check (CI)
pnpm run public:check      # Public-content gate (see "Public Repository")
pnpm run check             # lint + format:check + typecheck + public:check
pnpm run fix               # lint:fix + format
```

### Neo4j Setup & Maintenance

```bash
pnpm run neo4j:init        # Initialize Neo4j schema
pnpm run neo4j:test        # Test Neo4j connection
pnpm run kg:oversized      # Report entities near the open_nodes cap
pnpm run kg:repair         # Repair duplicated relations / duplicate live versions (DRY RUN)
pnpm run kg:repair -- --apply   # ...and execute it
```

### Running Single Tests

```bash
# Run specific test file
npx vitest run src/storage/__vitest__/Neo4jStorageProvider.test.ts

# Run tests matching pattern
npx vitest run --grep "temporal versioning"
```

## Architecture

### Core Components

**KnowledgeGraphManager** (`src/KnowledgeGraphManager.ts`)

- Central orchestrator for all graph operations
- Manages entities, relations, and observations via Neo4j storage provider
- Coordinates between storage provider, vector store, and embedding service

**Neo4j Storage Layer** (`src/storage/neo4j/`)

- **Neo4jStorageProvider**: Main storage implementation with temporal versioning
- **Neo4jConnectionManager**: Connection pooling and session management
- **Neo4jSchemaManager**: Constraint and index management
- **Neo4jVectorStore**: Vector similarity search with Neo4j vector indexes
- **nearestEntities**: The vector search behind `semantic_search`, with its filters
- **Neo4jConfig**: Configuration defaults and types

**MCP Server** (`src/server/`)

- **setup.ts**: Server initialization and tool registration
- **handlers/**: Tool handlers for MCP protocol (create_entities, add_observations, etc.)
- Standard input/output transport for Claude integration

**Embedding System** (`src/embeddings/`)

- **EmbeddingServiceFactory**: Creates OpenAI or mock embedding services
- **EmbeddingJobManager**: Async job queue for entity embedding generation. Backed by `Neo4jJobStore` (v2.4.0+) — jobs are stored as `:EmbeddingJob` nodes with atomic claim semantics suitable for multi-worker deployments. The previous SQLite-backed queue (v2.x) was a silent no-op against Neo4j storage and has been removed.
- **EmbeddingRateLimiter**: Token bucket rate limiting for OpenAI API

### Data Model

**Entities**: Nodes with name, type, domain, observations, and optional embeddings

```typescript
{
  name: string;           // Unique identifier
  entityType: string;     // Category/classification (lowercase-kebab-case)
  domain?: string | null; // Optional user-defined namespace for organization
  observations: string[]; // Knowledge fragments
  embedding?: EntityEmbedding;
}
```

**EntityType Convention**: Use `lowercase-kebab-case` format (e.g., `person`, `medical-condition`, `claude-code-skill`). No uppercase, spaces, or underscores.

**Domain Property**: Optional user-defined string for logical organization of entities:

- **Type**: Any string value (user-defined, e.g., `medical`, `work`, `personal`)
- **Default**: `null` (uncategorized)
- **Query behavior**: Omit domain parameter to query across all domains; specify domain to filter
- **Migration**: Existing entities without domain continue to work unchanged

**Relations**: Directed edges between entities with temporal metadata

```typescript
{
  from: string;
  to: string;
  relationType: string;
  strength?: number;      // 0.0-1.0
  confidence?: number;    // 0.0-1.0
  metadata?: Record<string, unknown>;
}
```

**Temporal Versioning**: All entities and relations have temporal fields

```typescript
{
  id: string; // UUID for version
  version: number; // Incrementing version number
  validFrom: number; // Timestamp when version became active
  validTo: number | null; // Timestamp when version was superseded (NULL = current)
  createdAt: number; // Original creation timestamp
  updatedAt: number; // Last modification timestamp
  changedBy: string | null;
}
```

### Critical Implementation Details

**BigInt Conversion (v1.0.5 Fix)**
Neo4j driver returns integers as BigInt. Always convert before arithmetic:

```typescript
// CORRECT
const newVersion = (currentNode.version ? Number(currentNode.version) : 0) + 1;

// WRONG - throws "Cannot mix BigInt and other types"
const newVersion = (currentNode.version || 0) + 1;
```

**Affected locations:**

- `Neo4jStorageProvider.ts:902` - addObservations entity versioning
- `Neo4jStorageProvider.ts:1211` - deleteObservations entity versioning
- `Neo4jStorageProvider.ts:1432` - updateRelation relation versioning

**Temporal Versioning Workflow**
When updating an entity/relation:

1. Query current version (WHERE validTo IS NULL)
2. Calculate newVersion with BigInt conversion
3. Mark old version as invalid (SET validTo = now)
4. Create new version with incremented version number
5. Recreate all relationships for new entity version

**Schema Constraint Requirement**
Neo4j database MUST have composite constraint for temporal versioning:

```cypher
CREATE CONSTRAINT entity_name
FOR (e:Entity)
REQUIRE (e.name, e.validTo) IS UNIQUE;
```

If database has old single-field constraint on `name` only, temporal versioning will fail with "Node already exists" error. See `docs/SCHEMA_CONSTRAINT_FIX.md` for diagnosis and fix instructions.

## Known Issues & Solutions

### Schema Constraint Issue

**Symptom**: `Node(X) already exists with label 'Entity' and property 'name' = '...'`
**Cause**: Database has single-field `Entity.name` constraint instead of composite `(name, validTo)`
**Fix**: See `docs/SCHEMA_CONSTRAINT_FIX.md` for complete instructions

### Integration Tests Require Neo4j

`pnpm test:integration` runs the suites that need a live Neo4j (`*ntegration*` files); plain `pnpm test` skips them, and CI runs both. They write, delete and repair data, so they connect only to `TEST_NEO4J_URI`, never to `NEO4J_URI`, and refuse any database that is not on this machine (`src/__test-utils__/liveDatabase.ts`). Use that file for every new live-database test. A change to a write path needs one: mocks check the Cypher text, not what it does.

### Environment Variables

Required for full functionality:

```bash
NEO4J_URI=bolt://localhost:7687
NEO4J_USERNAME=neo4j
NEO4J_PASSWORD=your_password
OPENAI_API_KEY=sk-...              # Optional: for real embeddings
OPENAI_EMBEDDING_MODEL=text-embedding-3-small  # Optional

# v2.3.0+ — Server/client topology for fleet deployments
WRITE_EMBEDDINGS_LOCALLY=true      # Default true. Set to "false" on thin-client hosts to skip
                                    # queueing embedding jobs on entity writes; entities persisted
                                    # with NULL embedding for a server-side backfiller to handle.
EMBEDDING_BACKFILL_CRON='0 19 * * *' # Cron for scheduleIncrementalRegeneration. Tighten to
                                    # '*/1 * * * *' on the server-side instance for ~1-min latency.
EMBEDDING_STALE_CLAIM_MS=300000      # v2.4.0+. Claimed jobs older than this auto-release back
                                    # to 'pending' on the next processJobs tick. Default 5 min.

# v2.9.0+ — temporal-versioning safety
NEO4J_TX_TIMEOUT_MS=60000            # Transaction timeout on EVERY transaction + auto-commit query.
NEO4J_MAX_LIVE_RELATIONSHIPS=5000    # Pre-flight ceiling; over it, versioning is refused with the
                                    # entity name + `pnpm kg:repair`, instead of OOMing the database.
```

## Testing Strategy

**Unit Tests**: Mock storage providers and services
**Integration Tests**: Require live Neo4j instance
**Test Location**: `src/**/__vitest__/*.test.ts`

Test files use Vitest with comprehensive mocking:

- Storage providers can be mocked or use real Neo4j
- Embedding service has mock implementation for testing

## CI/CD Pipeline

### GitHub Actions (`ci-cd.yml`)

| Job                                             | Runs on                                                    | Node |
| ----------------------------------------------- | ---------------------------------------------------------- | ---- |
| **Gitleaks & Lint-Format-Typecheck-Test-Build** | Every push (branches and `v*` tags), PRs to `main`, manual | 24.x |
| **Tag is on main**                              | `v*` tags only                                             | n/a  |
| **Publish to npm**                              | `v*` tags whose commit is on `main`, after both jobs above | 24.x |

**Build Job Steps:**

1. Checkout code (full history)
2. Secret scan (gitleaks)
3. Install pnpm (from packageManager field)
4. Setup Node.js 24.x with pnpm cache
5. Install dependencies (`--frozen-lockfile`)
6. Public-content gate (`pnpm public:check`)
7. Lint (`pnpm lint`)
8. Format check (`pnpm format:check`)
9. Type check (`pnpm typecheck`)
10. Build project
11. Create a mock `.env` for the tests
12. Initialize Neo4j schema (service container)
13. Run tests
14. Run the live-database tests (`pnpm test:integration`)

**Tag-on-main Job:** a tag is not tied to a branch, so this job checks that the tagged commit is an ancestor of `origin/main` and reports `on_main`. When it is not, the run ends with a notice and nothing is published.

**Publish Job:**

- **Trigger**: a `v*` tag (e.g., `v2.2.0`) whose commit is on `main`. It needs the build job and the tag-on-main job, and runs only when `on_main` is `true`.
- **Authentication**: OIDC Trusted Publishing + `--provenance` (no token secret; trusted publisher configured on npmjs.org for this repo + ci-cd.yml)
- **Install**: `pnpm install --frozen-lockfile --ignore-scripts`, with no dependency cache (the job holds `id-token: write`), then `pnpm build`
- **Version Check**: Tag must match `package.json` version, or the job fails before publishing
- **Dist-tag**: `npm publish --access public --provenance`; a version containing `-` is published with `--tag next`

## Version History & Recent Bugfixes

### v2.12.3 (2026-12-25) - Search Filters

`semantic_search` applies `domain`, `entity_types` and `min_similarity` in the search. Past versions of an entity no longer take places. Up to 10,000 matching entities are compared one by one. Read path only. Full detail in CHANGELOG.md.

### v2.12.2 (2026-12-24) - Embedding Command, Basic Search, Vector Store Fallback

`embeddings:generate` embeds what the background jobs embed and checks the version before it saves. A basic `search()` honours `limit` and `entityTypes`. `Neo4jVectorStore.search` returns nothing or throws instead of returning unrelated entities. `create_entities_batch` sizes entities from the call. Search finds observations that are stored as a list. `semantic_search` searches by text when the vector index query fails. New entities are embedded from the same text everywhere. Full detail in CHANGELOG.md.

### v2.12.1 (2026-12-24) - Stale Embeddings, Plain-Text Search, Number Settings

An embedding is no longer saved on a version newer than the text it was made from. `search_nodes` and the keyword fallback treat the query as plain text. A mistyped number setting gives a warning and the default. Full detail in CHANGELOG.md.

### v2.11.0 (2026-10-21) - Dependency Majors, prom-client Rename

`prom-client` (deprecated on npm) replaced by its renamed successor `@prometheus-io/client` 0.16.1; the histogram field now names its label set (`Histogram<'cache_status' | 'operation'>`), because the new typings default to no labels. `dotenv` 18 (the "injected env" line moves from stdout to stderr; preloading and `.env.vault` removed, neither used here). `vitest`/`@vitest/coverage-v8` 5 (`vite` stays on 7, which Vitest 5 accepts). `src/**/__test-utils__/` is excluded from `tsc`: Vitest 5's mock types cannot be named in a declaration file, and the helpers had been published in `dist/` (8 files, importing the dev-only `vitest`). `@types/node` stays on 24 to match the runtime; Dependabot now ignores its majors. Full detail in CHANGELOG.md.

### v2.10.2 (2026-10-15) - Dependency Maintenance

In-range bumps: MCP SDK 1.32.1, zod 4.6.7, uuid 14.0.3, oxlint 1.88.0, vite 7.3.7, `@types/node` 24.19.2, plus transitive patches (express 5.3.0, hono, rollup, postcss, nanoid, ip-address and others). No release under a day old taken. `pnpm audit` leaves one unpatchable dev-only `braces` advisory (via `shx`); `pnpm audit --prod` is clean. No source changes. Full detail in CHANGELOG.md.

### v2.10.1 (2026-10-02) - Re-create Data-Loss Fixes, Boolean Inputs, TypeScript 6

Re-creating an existing entity keeps its stored observations and domain when the call does not supply them (see "Entity Temporal Versioning"). Boolean tool inputs accept `true`/`false` and the strings `"true"`/`"false"`; any other value is now rejected by the gate. A partial Neo4j config keeps its defaults (`resolveNeo4jConfig`). TypeScript 6.0 with `verbatimModuleSyntax`, `noPropertyAccessFromIndexSignature` and `exactOptionalPropertyTypes`; published declarations widen with `| undefined`. Also: 3 moderate advisories cleared, the public-content gate, tests linted, lint-staged 17. Full detail in CHANGELOG.md.

### v2.10.0 (2026-10-02) - Tool Input Validation Gate

Every tool call is validated against a per-tool Zod schema before dispatch (see "Tool Input Validation Gate" below). Handlers still receive the original arguments. Calls that were silent no-ops (a missing top-level required key), a missing `query`/`entity_name`, and a negative `config.maxBatchSize` (previously an infinite loop) are now rejected with a clear error. Also: `noUncheckedIndexedAccess` on, Oxlint config actually loaded (`.oxlintrc.json`), `@types/node` on 24, gitleaks pre-commit. Full detail in CHANGELOG.md.

### v2.9.2 (2026-09-11) - Dependency Security Sweep

Cleared 12 advisories (5 high, 7 moderate) — `fast-uri` 3.1.7 (runtime-reachable via `ajv`), `nanoid` 3.3.19, `qs` 6.16.0, `hono` 4.13.7, `vitest`/`@vitest/mocker` 4.1.11. Raised the `hono`, `qs`, and `fast-uri` override floors, added a `nanoid` floor, removed the dead `@isaacs/brace-expansion` override, and ran the in-range sweep (oxlint 1.82.0, biome 2.5.13, tsx 4.23.13, axios 1.20.0, zod 4.6.2, uuid 14.0.2). No source changes. Full detail in CHANGELOG.md.

### v2.9.1 (2026-09-02) - `kg:repair` Step 4 Constraint Abort

`kg:repair` step 4 stamped every duplicate live version of a name with the same `validTo`, violating the `(name, validTo)` uniqueness constraint whenever a name had three or more live versions and rolling the step back. Losers now close at `$now - i` (newest first). Apply mode now re-counts after every pass and repeats while work remains (`--passes`, default 3), because step 5's re-pointing can leave step-1 duplicates behind.

### v2.9.0 (2026-09-02) - Versioning Relationship Duplication & Duplicate Live Versions

Two production data-corruption defects fixed by consolidating every entity-versioning path into one `versionEntities` helper (see "Entity Temporal Versioning" above). Adds `NEO4J_TX_TIMEOUT_MS`, `NEO4J_MAX_LIVE_RELATIONSHIPS`, and the `kg:repair` CLI (dry run by default, `--apply` to execute). Full detail in CHANGELOG.md.

---

### v2.2.0 (2026-03-04) - Public Release Preparation

**Public Release:**

- Git history sanitised (author emails normalised)
- Infrastructure references generalised (no private IPs/hostnames)
- Private deployment config moved to `CLAUDE.local.md` (gitignored)

**CI/CD Alignment:**

- Updated actions/checkout and actions/setup-node to v6
- Added concurrency group, timeout, workflow_dispatch, top-level permissions
- Added format:check step, removed duplicate test:coverage step
- Frozen lockfile for CI installs

**Dependency Updates:**

- uuid 11→13 (built-in TypeScript types, removed @types/uuid)
- node-cron 3→4 (ESM-only, zero code changes needed)
- dotenv 16→17, lru-cache 11.2.6, MCP SDK 1.27.1, axios 1.13.6
- biome 2.4.2, oxlint 1.48.0, lint-staged 16.3.2
- pnpm 10.28.2→10.30.0

**Community Files:**

- Added LICENSE (MIT dual copyright), SECURITY.md, CODE_OF_CONDUCT.md
- Updated CONTRIBUTING.md with current lint stack
- Added GitHub issue/PR templates, dependabot.yml

**Fixes:**

- lint-staged: Removed unsupported yml/yaml/md globs from biome format

---

### v2.1.1 (2026-02-13) - Lint Stack Migration: ESLint/Prettier to Oxlint/Biome

**Lint Stack Replacement:**

- Replaced ESLint 9 (strictTypeChecked) with Oxlint for linting (native Rust, ~100x faster)
- Replaced Prettier with Biome formatter (linter disabled, formatter-only mode)
- Oxlint plugins: import, promise, node, vitest
- Biome config matches previous Prettier settings (single quotes, trailing commas, 100 line width)
- `.eslintignore` for test file exclusions (oxlint reads this by default)

**Dependency Reduction:**

- Removed 14 ESLint/Prettier packages (eslint, prettier, @typescript-eslint/*, @stylistic/*, eslint-plugin-sonarjs, etc.)
- Added 2 packages: oxlint, @biomejs/biome
- Net reduction: 12 dev dependencies

**Code Quality Fixes:**

- Removed useless try/catch wrappers in `setup.ts` and `callToolHandler.ts`
- Replaced `new Array(n)` with `Array.from({ length: n })` in `DefaultEmbeddingService.ts`

---

### v1.13.0 (2026-02-02) - Tech Stack Modernization

**Major Tech Stack Updates:**

- Zod 4.x for runtime validation with comprehensive schemas (`src/schemas/index.ts`)
- ESLint 9 with strictTypeChecked configuration
- Vitest 4.x testing framework
- pnpm 10.28.2 package manager
- TypeScript ES2022 target with isolatedModules

**Dependency Updates:**

- @modelcontextprotocol/sdk 1.25.3
- @typescript-eslint/\* 8.54.0
- prettier 3.8.1
- All packages updated to latest minor/patch versions

**CI/CD Improvements:**

- Fixed flaky rate limiter timing test
- Adjusted coverage thresholds for CI environment variance

---

### v1.12.5 (2026-02-02) - Dependency Updates

**Updated to Latest Minor/Patch Versions:**

- @modelcontextprotocol/sdk: 1.25.2 → 1.25.3
- @stylistic/eslint-plugin: 5.7.0 → 5.7.1
- @typescript-eslint/\*: 8.53.0 → 8.54.0
- @vitest/coverage-v8: 4.0.17 → 4.0.18
- axios: 1.13.2 → 1.13.4
- eslint-plugin-sonarjs: 3.0.5 → 3.0.6
- lru-cache: 11.2.4 → 11.2.5
- prettier: 3.7.4 → 3.8.1
- typescript-eslint: 8.53.0 → 8.54.0
- vitest: 4.0.17 → 4.0.18

---

### v1.12.4 (2026-02-02) - Zod 4, ESLint strictTypeChecked, Dependency Updates

**Validation & Type Safety:**

- Added Zod 4.x for runtime input validation (`src/schemas/index.ts`)
- Comprehensive schemas for all MCP tool inputs (entities, relations, observations, search)
- Type-safe validation helpers with error handling

**ESLint strictTypeChecked Compliance:**

- Upgraded from `recommendedTypeChecked` to `strictTypeChecked`
- 13 rules set to 'warn' for gradual adoption (no-unsafe-\*, restrict-template-expressions, etc.)
- 6 rules disabled with documented justifications (no-unnecessary-condition, no-extraneous-class, etc.)
- Build passes with 0 errors, 1068 warnings for incremental improvement

**Dependency Updates:**

- Updated pnpm from 10.0.0 to 10.28.2 (latest stable)
- Updated TypeScript target from ES2020 to ES2022
- Updated Node.js engines from >=24 to >=18 (broader compatibility)
- Removed dead dependencies: hono, openai, ts-node, glob, rimraf, semver

**Security:**

- Resolved 5 Dependabot alerts by removing unused dependencies with vulnerabilities

---

### v1.12.3 (2026-01-31) - Lint Stack & Ironclad Stack Alignment

**Lint Stack Alignment:**

- Added `format:check` script for CI format validation
- Added `check` script combining lint + format:check + typecheck
- Created `.prettierignore` with comprehensive exclusion patterns
- Created `.vscode/settings.json` for format-on-save integration
- Added format:check step to CI/CD workflow
- Fixed pre-commit hook executable permissions
- Fixed Prettier formatting in 4 config files

**Ironclad Stack Compliance:**

- Updated `.nvmrc` to explicit version `24.13.0`
- Added `engine-strict=true` to `.npmrc`
- Added `packageManager` field to package.json (now pnpm@10.28.2)
- Added `isolatedModules: true` to tsconfig.json (ESM compatibility)
- Added `useUnknownInCatchVariables: true` to tsconfig.json (type safety)

**Coverage Thresholds:** Current thresholds (40-45%) are intentionally lower than ironclad standard (80%) as this is an existing codebase with incremental improvement planned. See vitest.config.ts for details.

---

### v1.12.2 (2026-01-31) - CI/CD Improvements

**Changes:**

- Expanded test matrix to Node 20.x, 22.x, 24.x
- Added lint and typecheck steps before build
- Publish uses Node 24.x (current LTS)
- Renamed workflow from `mcp-neo4j-knowledge-graph.yml` to `ci-cd.yml`

---

### v1.0.5 (2025-10-17) - BigInt Version Arithmetic Fix

**Problem**: `Cannot mix BigInt and other types, use explicit conversions` error when using `add_observations`, `delete_observations`, or `update_relation` with migrated entities.

**Root Cause**: Neo4j driver returns integer fields (`version`, `createdAt`, `updatedAt`, `validFrom`, `validTo`) as JavaScript BigInt, not Number. Arithmetic operations like `(version || 0) + 1` fail because `||` doesn't convert BigInt to Number.

**Solution**: Applied explicit `Number()` conversion before arithmetic in 3 locations:

1. `Neo4jStorageProvider.ts:902` - `addObservations` entity version increment
2. `Neo4jStorageProvider.ts:1211` - `deleteObservations` entity version increment
3. `Neo4jStorageProvider.ts:1432` - `updateRelation` relation version increment

**Pattern Used**:

```typescript
// CORRECT - converts BigInt before arithmetic
const newVersion = (currentNode.version ? Number(currentNode.version) : 0) + 1;

// WRONG - throws error with BigInt values
const newVersion = (currentNode.version || 0) + 1;
```

**Testing**: 287 unit tests passing, BigInt arithmetic errors resolved.

**Status**: ✅ Published to npm, fully functional with temporal versioning

### v1.0.4 (2025-10-17) - BigInt CreatedAt Field Fix

**Problem**: Same BigInt conversion error, but only affecting `createdAt` field assignments.

**Solution**: Applied `Number()` conversion to 3 `createdAt` assignments:

1. Line 985: Entity creation with existing createdAt
2. Line 1026: Outgoing relation recreation during entity update
3. Line 1065: Incoming relation recreation during entity update

**Status**: ✅ Published to npm, but incomplete (missed version field arithmetic)

### Known Issue: Neo4j Schema Constraint

**Problem**: After fixing v1.0.5 BigInt issues, discovered separate schema constraint problem:

```
Neo4jError: Node(636) already exists with label 'Entity' and property 'name' = '...'
```

**Root Cause**: Database has old **single-field UNIQUE constraint** on `Entity.name` instead of required **composite constraint** on `(name, validTo)`.

**Why This Matters**:

- Temporal versioning creates multiple entity nodes with same name but different validTo timestamps
- Single-field constraint: Blocks all duplicate names (prevents temporal versioning)
- Composite constraint: Allows same name with different validTo values (enables temporal versioning)

**Example Valid State with Composite Constraint**:

```
Entity 1: name="Framework", validTo=NULL,        version=2  ← Current
Entity 2: name="Framework", validTo=1760713600,  version=1  ← Historical
```

**Solution**: Database-level constraint fix (NOT a code issue):

```cypher
DROP CONSTRAINT entity_name IF EXISTS;
CREATE CONSTRAINT entity_name
FOR (e:Entity)
REQUIRE (e.name, e.validTo) IS UNIQUE;
```

**Documentation**: Complete diagnosis and fix guide in `docs/SCHEMA_CONSTRAINT_FIX.md`

**Status**: ⚠️ Requires manual database update per installation

### Historical Context

**Original Implementation Issues**: Earlier versions of the codebase had JSON parsing errors and subprocess-based Neo4j operations causing failures.

**Key Improvements Made**:

- ✅ Direct `neo4j-driver` usage (no subprocess)
- ✅ Proper transaction management
- ✅ Parameterized queries
- ✅ Professional error handling
- ✅ Connection pooling

See `INVESTIGATION.md` for detailed technical analysis.

## Deployment

### Docker Compose Example

```yaml
services:
  neo4j:
    image: neo4j:5.26-community
    container_name: neo4j-kg
    environment:
      NEO4J_AUTH: neo4j/${NEO4J_PASSWORD}
      NEO4J_PLUGINS: '["apoc"]'
      NEO4J_server_memory_heap_initial__size: 2G
      NEO4J_server_memory_heap_max__size: 2G
      NEO4J_server_memory_pagecache_size: 1G
      NEO4J_db_memory_transaction_max: 512M
    ports:
      - '7474:7474' # HTTP
      - '7687:7687' # Bolt
    volumes:
      - neo4j_data:/data
      - neo4j_logs:/logs
    restart: unless-stopped
```

**For upgrade procedures**, see [docs/UPGRADE.md](docs/UPGRADE.md).

### Vector Embeddings

- Provider-agnostic (OpenAI-compatible). Defaults: OpenAI text-embedding-3-small (1536d). Cloudflare Workers AI example: @cf/qwen/qwen3-embedding-0.6b (1024d) + @cf/baai/bge-reranker-base reranker
- INVARIANT: `EMBEDDING_DIMENSIONS` == `NEO4J_VECTOR_DIMENSIONS` == model native output dim. Model switch with a different dim = index rebuild + full re-embed (runbook: README "Switching models")
- Setup walkthroughs (OpenAI / Cloudflare free plan / self-hosted) + multi-surface MCP client topology: README "Embeddings & Reranking Setup" + "Multi-Surface MCP Client Setup"
- Semantic search defaults (v2.7.0, reranker-aware): vector recall is always `limit ?? 10`; default return is 10 (no reranker) or the top 5 reranked (`RERANK_TOP_K`, default 5) when a reranker is configured; explicit `limit` honoured up to 10,000. `min_similarity` default 0 (disabled — Neo4j `(cos+1)/2` normalised scale; see README)

**Automated Maintenance (v1.3.0+):**

- **Daily Cron**: Automatic incremental embedding generation at configurable schedule
- **Method**: `EmbeddingJobManager.scheduleIncrementalRegeneration()`
- **Behavior**: Checks all entities, schedules jobs only for those missing embeddings

**Manual Maintenance:**

- On-demand generation: `pnpm run embeddings:generate`. It applies the server's provider and production checks, and refuses an unknown option or a mistyped number: ignoring one could embed the whole graph
- Test subset: `pnpm run embeddings:test` (processes 5 entities)
- Regenerate all: `pnpm run embeddings:generate -- --force`
- Cost per run: ~$0.02 per 1M tokens

## Critical Implementation Patterns

### Tool Input Validation Gate

- **Every tool call is checked before dispatch.** `handleCallToolRequest` calls `assertValidToolInput` (`src/server/handlers/validateToolInput.ts`), which looks the tool up in the `toolInputSchemas` table in `src/schemas/index.ts`. A tool with no entry is rejected as `Unknown tool`.
- **Gate, not transform.** Handlers receive the original arguments object: no defaults, no coercion, no stripped keys. Schemas use `z.looseObject` at every level.
- **Boolean inputs are the one normalised type.** A key that means a boolean (`include_null_domain`, `hybrid_search`, `enable_hybrid_retrieval`, `hybrid_config.enable_score_debug`, `include_ok`, `config.enableParallel`) accepts `true`/`false` and the strings `"true"`/`"false"` in any letter case; the gate rejects anything else. The handler, not the gate, converts the string with `normaliseBooleanInput` (`src/schemas/index.ts`; batch `config` via `toolHandlers/batchConfig.ts`) before reading it — read raw, `"false"` is truthy and `"true" === true` is false. A new boolean input needs `booleanLike` in its schema AND the `normaliseBooleanInput` call in its handler.
- **Rule: never turn a call that succeeds and does something meaningful today into a failure.** A schema is as lenient as the code that reads the value (`whenTruthy`, `anyValue`, `unless` in `src/schemas/index.ts`). Reject only what already throws deeper in the stack, silently does nothing, or stores a wrong-typed value.
- **Change a tool = change both.** Adding a tool, or changing its arguments, means updating the advertised `inputSchema` in `listToolsHandler.ts` AND its schema in `src/schemas/index.ts` together.
- **Parity tests enforce it.** `src/server/handlers/__vitest__/toolInputValidation.test.ts` is generated from the advertised tool list: one schema per tool, advertised required keys rejected when missing or wrong-typed, advertised optional keys never required. A required key the code tolerates when absent needs an entry, with the reason, in that file's `TOLERATED_WHEN_ABSENT` list.
- **Failure shape.** A plain `Error` (JSON-RPC `-32603`): `Invalid arguments for tool <name>: <path>: <problem>`. Never put argument values in the message.

### Embedding Write Guards (v2.6.0)

- **Dimension guard**: `Neo4jStorageProvider.assertEmbeddingDimension` rejects any vector whose length != `config.vectorDimensions` — on `updateEntityEmbedding` (throws, job fails loudly) and `createEntities` (entity persists with NULL embedding). Wrong-dimension vectors are NEVER written.
- **Production mock-guard**: `EmbeddingServiceFactory.hasEmbeddingProvider(env)` rejects `MOCK_EMBEDDINGS` under `NODE_ENV=production`; `shouldWriteEmbeddings(service, env)` refuses a `DefaultEmbeddingService` (mock OR silent fallback) in production — index.ts then runs keyword-only. Random vectors never drive a production store.
- **Number settings**: read every one with `src/config/numberEnv.ts`, never `parseInt`. A mistyped value gives a warning and the default.
- **Startup consistency check**: `checkDimensionConsistency(env)` warns at boot when `EMBEDDING_DIMENSIONS` != `NEO4J_VECTOR_DIMENSIONS`.
- **Version source of truth**: `setup.ts getPackageVersion()` reads package.json via `createRequire` — never hardcode the MCP serverInfo version.

### Entity Temporal Versioning (v2.9.0) — LANDMINE

**One helper owns versioning: `Neo4jStorageProvider.versionEntities(txc, inputs)`.** Every path that supersedes an existing entity version routes through it — `addObservations`, `addObservationsBatch`, `deleteObservations`, `updateEntitiesBatch`, and the upsert case of `createEntities`/`createEntitiesBatch`. Never hand-roll the close-old / create-new / recreate-relationships sequence again; four divergent copies of it caused two production data-corruption incidents.

- **Every write transaction in the provider starts with `beginWrite(session)` (v2.12.0), never `session.beginTransaction()`.** It takes the graph-wide write lock before anything is read. Without it, concurrent writers each create a live version and observations are lost. All other writers wait for it, so send one query per list and keep network calls, such as embeddings, outside the transaction. Not locked: the job store, the vector store and `kg:repair`. Run `kg:repair -- --apply` with no other writer active. It keeps only the newest live version's observations, whereas `versionEntities` merges them, so write to a multi-live name before repairing it.
- **An embedding is saved only while the version it was made from is live (v2.12.1).** `updateEntityEmbedding` takes the id of the version that was read and throws when another has replaced it. The new version has no embedding, so the job retries (three attempts in all) and then the backfill finds it. The backfill looks only for a missing embedding, never a wrong one: pass the id whenever text is read, embedded and saved. `embeddings:generate` does too (v2.12.2), but does not retry: it reports the entity as failed.
- **Several live versions of one name close at different milliseconds,** because `(name, validTo)` is unique.
- **Match entities with `validTo IS NULL` when creating a relationship,** or it is attached to every past version.
- **Copy relationships with `MERGE (newE)-[r:RELATES_TO {id: rel.id}]->(to) ON CREATE SET r += $props`, never `CREATE`.** A batch holding BOTH ends of a relationship copies it twice (outgoing for one entity, incoming for the other); `CREATE` doubled the count on every joint batch, reaching 39,382 physical edges for 15 logical ones and exhausting `db.memory.transaction.max` (512 MiB).
- **Close EVERY live version of the name, not just the id you read.** The composite `(name, validTo)` UNIQUE constraint does **not** prevent multiple live versions — Neo4j exempts rows with a NULL in the constrained property set. This is why 48 names ended up multi-live.
- **Resolve counterparts to their newest live version AFTER creating the new versions,** so a counterpart versioned in the same call resolves to its new version and a dead counterpart is dropped rather than re-attached to a stale one.
- **Never `collect()` a relationship group.** Both the helper and `kg:repair` carry `min(elementId(r))` + `count(r)` and re-match; a `collect()` over a 39k-edge group blows the 512 MiB cap on its own.
- **Re-creating an existing entity changes only what the call supplies.** The upsert case of `createEntities`/`createEntitiesBatch` leaves a field out of the new version's fields, so the new version inherits it from the live one, when the caller did not supply it:
  - **Observations:** omitted or `[]` keeps the stored observations and leaves the embedding NULL for the backfill. A non-empty list replaces them (it does not merge) — use `add_observations` to append.
  - **Domain:** omitted (or `undefined`) keeps the stored domain. An explicit `null` or `''` clears it; a non-empty string sets it. The batch path normalises `domain` to null on its rows for the fresh `CREATE`, so "was it supplied" is recorded from the raw input (`domainSuppliedRows`) — never infer it from the normalised row.
  - **entityType** is a required input and is always written.
  - Through v2.10.0 such a call wrote `[]` over the stored observations and reset the domain to null. A NEW name is unaffected: no observations is stored as `[]`, no domain as null.
- **Write observations as a JSON string; read both formats.** Early versions, imports and, before v2.12.2, updates of entities without an `id` stored a native Neo4j list, and nothing migrates it: an entity changes format at its next write. In TypeScript read them through `nodeToEntity` or `toCurrentEntityVersion`. In Cypher check the type first, inside a `CASE`: `=~` against a list silently matches nothing. A search query is plain text: it is JSON-escaped for a JSON string (not for a list), then escaped for the regular expression (`containsText`).
- **Every `beginTransaction()` takes `this.txConfig`** (`NEO4J_TX_TIMEOUT_MS`, default 60 s). An untimed transaction holds write locks until the server kills it, and the production server had no `db.transaction.timeout`.

### Reranker & Ordering (v2.7.0)

- **keepAlive:false transport agents**: `RerankerService` and `OpenAIEmbeddingService` each create their own axios instance with `keepAlive: false` `node:http`/`node:https` agents (inline per file, deliberately no shared util) — the shared default keep-alive agent's half-open socket made every rerank call after a multi-second recall gap time out and silently fail open.
- **Full-ordering rerank + caller-side trim**: `RerankerService.rerank()` returns the complete defensively score-sorted ordering (no topK early-break); `KnowledgeGraphManager.maybeRerank` owns the trim to the return count and appends any unscored tail (candidates beyond `RERANK_TOP_N`) in recall order.
- **Provider returns ranked order**: `Neo4jStorageProvider.semanticSearch` returns the entities that `findNearestEntities` found, best first or in hybrid order (v2.12.3; before, it read them again by name). Recall order is meaningful, and fail-open returns hybrid-ordered results sliced to the return count.
- **Never filter the rows of `db.index.vector.queryNodes` without asking for more (v2.12.3).** The index knows no filter, and closed versions keep their embedding, so its nearest `limit` nodes can hold no usable entity. `findNearestEntities` (`src/storage/neo4j/nearestEntities.ts`) owns this. Up to 10,000 matching entities, it compares the query with each; above that it widens the index query up to 10,000 candidates, then compares. Keep every step bounded in rows and time, and return `complete: false` when one fails or ends late, so that the result is not cached. An empty result is an answer only if everything was compared that can be. Otherwise it throws, and the search goes by text.
- **A past version only stands in for its live entity (v2.12.3).** A live version without an embedding is compared by the embedding of its latest past version that has one. It takes one place, and the filters look at the live version. This depends on closed versions keeping their embedding.
- **Aggregate before you sort, when a row has carried an embedding (v2.12.3).** `WITH node, score ORDER BY score LIMIT n` keeps the 12 KB vector of every row: 126 MB for 9,900 entities, so parallel searches made writes fail. `max([score, validFrom, elementId(node)])` per name takes 1 MB. A live test bounds it with PROFILE.
- **A search can overlap a write (v2.12.3).** `semanticSearch` and `findSimilarEntities` read the found versions again at the end (`readAgain`): only live ones are returned, with their text of that moment, because an entity without an `id` changes in place. `searchNodes` reads the graph once: a second pass can miss an entity that is replaced between the two. `semanticSearch` stores its result only if `searchCache.clears` has not changed since it started. Clear the cache with `searchCache.clear()`, so that the counter rises.
- **Log `errorCode(error)` in the search, not the error**, and show no more in the diagnostics. Its message and description can quote stored text.
- **Tests of the search call `stubSearchSettings()`** before they make a provider. CI sets `MOCK_EMBEDDINGS`, which gives entities random embeddings.
- **`vector.similarity.cosine` gives the index's score, `(cos+1)/2`, but needs Neo4j 5.18.** Take the function from the index options, not from the config. It accepts only vectors of the same size, and cosine none of zeros only. One bad stored vector would fail the whole query, so test for both inside a `CASE`.
- **`MATCH (e:Entity {name: ...}) WHERE e.validTo IS NULL` scans every entity.** The `(name, validTo)` index leaves out nodes without a `validTo`. It does serve past versions (`validTo IS NOT NULL`). Do not look up live entities one by one inside a search.
- **`min_similarity` default 0** (disabled): threshold applies to Neo4j's `(cos+1)/2` normalised score; defaults resolve with `??` so an explicit `0` works.

### BigInt Handling in Neo4j Operations

**All temporal fields from Neo4j are BigInt and require conversion**:

```typescript
// Temporal fields that are BigInt from Neo4j:
// - version, createdAt, updatedAt, validFrom, validTo

// ALWAYS convert before arithmetic or assignment
const version = currentNode.version ? Number(currentNode.version) : 0;
const createdAt = Number(currentNode.createdAt);
const validFrom = props.validFrom ? Number(props.validFrom) : null;
```

**Where to Apply Conversions**:

- Before arithmetic: `(value ? Number(value) : default) + 1`
- In assignments: `createdAt: Number(node.createdAt)`
- In comparisons: `timestamp > Number(node.validFrom)`

### Temporal Versioning Update Workflow

When any entity/relation changes (via `addObservations`, `deleteObservations`, `updateRelation`):

1. **Query current version** (WHERE validTo IS NULL)
2. **Calculate new version** with BigInt conversion
3. **Mark old version invalid** (SET validTo = now)
4. **Create new version** with incremented version
5. **Recreate relationships** pointing to new entity version

**Transaction boundaries are critical** - all 5 steps must succeed or rollback together.

See `CHANGELOG.md` for complete history.

## Dependency Maintenance

**pnpm settings live in `pnpm-workspace.yaml`.** From version 11, pnpm ignores the `pnpm` field in `package.json` and reads only registry and authentication settings from `.npmrc`, so an override or setting added in either place does nothing. pnpm 12 fails on a key that it does not recognise in `pnpm-workspace.yaml`.

- **Version pin:** pnpm stays on 12.22.0, the version in Dependabot's image, because Dependabot's npm jobs fail on any other pnpm 12 version ([dependabot-core#17187](https://github.com/dependabot/dependabot-core/issues/17187)). Move the pin when that image moves, or freely once the issue is fixed.
- **Install scripts:** a dependency with an install script fails the install until `allowBuilds` lists it. `esbuild` is `false`: its script is not needed.
- **Release age:** pnpm avoids resolving a version published in the last 24 hours (its default `minimumReleaseAge`).
- **`pnpm-lock.yaml` holds two YAML documents.** The first pins pnpm's own binaries; the project's dependencies are in the last. A tool that reads the file must load every document.

**pnpm 10 overrides did NOT apply to auto-installed peers (v2.8.1 landmine; pnpm 12.22.0 applies them).** `vite` arrives only as an auto-installed peer of `vitest` (`autoInstallPeers: true`), so a `pnpm.overrides.vite` entry is silently ignored — resolution stays put even after deleting `pnpm-lock.yaml` and purging the pnpm metadata cache. Any transitive that reaches the tree only as an auto-installed peer must be declared as a **direct devDependency** for its override to bind. Symptom: an override that "does nothing" while every other override in the same block applies correctly.

**Transitive advisories are mostly unreachable here.** `hono`, `@hono/node-server`, `express`, and `body-parser` come via the MCP SDK's HTTP stack; `src/index.ts` uses `StdioServerTransport` only and never loads them. Patch them to keep the Dependabot list actionable, but they are not runtime exposure. `axios` (embeddings + reranker) and `fast-uri` (via `ajv`, schema validation) **are** runtime-reachable — treat those advisories as material.

**Overrides pinning a transitive major need the parent's range checked first.** `@hono/node-server >=2.0.5` is only legitimate from MCP SDK 1.30.0, which widened its declared range to `^1.19.9 || ^2.0.5`; on 1.29.0 the same override violates the SDK's constraint.

**An override FLOOR goes stale and then actively holds a package back.** `postcss: ">=8.5.10"` (written for an earlier advisory) left resolution pinned at 8.5.15 while sibling repos with no override floated freely to 8.5.23 — so when a new postcss advisory landed (`<= 8.5.17`, patched 8.5.18) this repo was the only one exposed. An override is a *pin*, not a *minimum guarantee*: pnpm will not float past whatever the lockfile already holds. When a new advisory names a package you already override, raise the floor — don't assume the existing override covers it. Corollary to the upper-bound rule above: bound the top, but keep the bottom current.

**Bound the top of EVERY override, not just the ones that bit you.** As of v2.8.2 every entry in the block carries a `<MAJOR+1` ceiling. An unbounded `>=X` floor is a standing invitation for `pnpm update` to float a transitive across a major boundary with no error (the sibling-repo `undici` 7→8 incident). Floor for the advisory, ceiling for the blast radius.

**An override that rewrites a DIRECT dependency's specifier desyncs the lockfile importer under `pnpm update` (v2.8.2 landmine; seen on pnpm 10, not on 12.22.0).** `vite` is both a direct devDependency (`^7.3.6`, declared so its override binds) and an override target (`>=7.3.6 <8`). `pnpm update` refreshed the resolved versions but left the importer specifier recorded as `^7.3.6`, so the very next `pnpm install --frozen-lockfile` failed with `specifiers in the lockfile don't match specifiers in package.json: vite (lockfile: ^7.3.6, manifest: >=7.3.6 <8)` — i.e. green locally, red in CI. A plain `pnpm install` reconciles it. This is the concrete mechanism behind the rule below; it only shows up when a package is simultaneously a direct dep and an override target.

After any override change, regenerate the lockfile and confirm with `pnpm install --frozen-lockfile` — `pnpm update` alone leaves drift that `pnpm run check` does not catch.

## Publishing

Package is published to npm as `@henrychong-ai/mcp-neo4j-knowledge-graph`. **CI publishes it. Never run `pnpm publish` or `npm publish` by hand.** The publish job in `ci-cd.yml` runs when a `v*` tag is pushed and the tagged commit is on `main`, and it authenticates to npm through OIDC Trusted Publishing, so there is no token to publish with locally.

```bash
# On main, with the release commit (version in package.json, CHANGELOG.md) made:
git push origin main        # The tagged commit must be on main
git tag v2.10.1             # Must equal the version in package.json
git push origin v2.10.1     # Push this one tag by name
```

- **Push the one tag by name, never `git push --tags`.** `--tags` pushes every local tag, and each `v*` tag among them starts its own publish run.
- A tag that does not match `package.json` fails the publish job. A tag whose commit is not on `main` publishes nothing.
- A version containing `-` (a pre-release) is published under the `next` dist-tag, not `latest`.

**Pre-publish checklist:**

1. `pnpm check`, `pnpm build` and `pnpm test` pass
2. BigInt conversions verified
3. Schema constraints documented
4. CHANGELOG.md updated
5. `npm pack --dry-run` lists the files you expect
6. Clear npx cache after publishing: `rm -rf ~/.npm/_npx/*/node_modules/@henrychong-ai`
