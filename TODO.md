# TODO

Open work only. Finished items are in [`docs/archive/2026-todo-history.md`](docs/archive/2026-todo-history.md), and releases are in [`CHANGELOG.md`](CHANGELOG.md).

**Last reviewed:** 2026-12-24, for v2.12.2.

## Open

- [ ] **`RerankerService.topN` getter has no caller** since v2.7.0. Removing it changes the public API, so it waits for the next major version.
- [ ] **Observation text that is not valid JSON.** A read that returns such an entity throws, and a write treats its observations as empty. No version of this server writes such text. If it turns up, treat the text as a single observation.
- [ ] **Entities without an `id`** (from before versioning) are updated in place by name, which would also match past versions of that name, and they keep their old embedding. Writes since versioning always set an `id`.
- [ ] **`semantic_search` ignores `entity_types` when the vector search works.** Only the text path applies it. Filtering after the vector query can return fewer results than `limit`, so the query has to fetch more candidates first. The domain filter already runs after the vector query without fetching more, so it can also return fewer results than `limit`; fix both together.

## Closed without a change

Reviewed on 2026-12-24. Reopen one only if its reason no longer holds.

- **Rewrite the production guard in `src/index.ts` as if/else.** Style only: the behaviour is correct and documented.
- **Share one dimension check between `Neo4jVectorStore.addVector` and `Neo4jStorageProvider.assertEmbeddingDimension`.** No gain in behaviour: each guards its own write path.
- **Document that a library caller can pass a mock embedding service to `EmbeddingJobManager`.** By design: the guard protects the server, and a library caller chooses its own service.
- **Scope `flag_oversized_entities` and the write warnings by caller** (v2.8.0 findings, item 2). The graph has no per-caller access rules, and these return sizes only.
- **Limit the in-memory fallback of `flagOversizedEntities`** (v2.8.0 findings, item 3). The built-in storage provider never reaches it.
- **Survive the write-lock nodes being deleted during a write.** That takes a manual wipe of the database, or `saveGraph` from a version before 2.12.0. Stop all clients before wiping a database.
- **Correct history dated in the future by a client whose clock was fast.** Writes since v2.12.0 stay in order after such a version, and rewriting stored history would be worse than the wrong date.
