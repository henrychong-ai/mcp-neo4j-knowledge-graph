# TODO

Open work only. Finished items are in [`docs/archive/2026-todo-history.md`](docs/archive/2026-todo-history.md), and releases are in [`CHANGELOG.md`](CHANGELOG.md).

**Last reviewed:** 2026-12-24, for v2.12.1.

## Open

- [ ] **`embeddings:generate` can save an old embedding.** It reads every entity at the start of its run and saves by name, so an entity that changes during the run gets the embedding of its old text. The background jobs check the version (v2.12.1); this command does not. It also embeds the observations without the name and type, unlike the jobs.
- [ ] **Non-semantic `search()` ignores `limit` and `entityTypes`.** `KnowledgeGraphManager.search()` without `semanticSearch` passes only the domain filters to `searchNodes`. Library callers only: the MCP tools never take this path.
- [ ] **`RerankerService.topN` getter has no caller** since v2.7.0. Removing it changes the public API, so it waits for the next major version.
- [ ] **`create_entities_batch` reads entities back only to size them** for its write warning. One extra query per call. See [the v2.8.0 findings](docs/residual-review-findings/20260626-oversized-entity-flagging.md), item 1.

## Closed without a change

Reviewed on 2026-12-24. Reopen one only if its reason no longer holds.

- **Rewrite the production guard in `src/index.ts` as if/else.** Style only: the behaviour is correct and documented.
- **Share one dimension check between `Neo4jVectorStore.addVector` and `Neo4jStorageProvider.assertEmbeddingDimension`.** No gain in behaviour: each guards its own write path.
- **Document that a library caller can pass a mock embedding service to `EmbeddingJobManager`.** By design: the guard protects the server, and a library caller chooses its own service.
- **Scope `flag_oversized_entities` and the write warnings by caller** (v2.8.0 findings, item 2). The graph has no per-caller access rules, and these return sizes only.
- **Limit the in-memory fallback of `flagOversizedEntities`** (v2.8.0 findings, item 3). The built-in storage provider never reaches it.
- **Survive the write-lock nodes being deleted during a write.** That takes a manual wipe of the database, or `saveGraph` from a version before 2.12.0. Stop all clients before wiping a database.
- **Correct history dated in the future by a client whose clock was fast.** Writes since v2.12.0 stay in order after such a version, and rewriting stored history would be worse than the wrong date.
