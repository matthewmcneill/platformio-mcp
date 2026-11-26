# tests

## Invariants & contracts

### [docseed-008eaba7] `tests/upload.test.ts` currently mocks `claimPort`/`releasePort` as no-ops and asserts only that they were called. It must be extended to cover a failing claim.
`invariant · kind: semantic · anchors: tests/upload.test.ts · source_doc: docs/cli-first-adapter-design.md · evidence: doc:docs/cli-first-adapter-design.md`

### [docseed-37bd8289] E2E smoke (`tests/e2e.test.ts`: init → build → upload_fs → run_tests → monitor) still passes.
`invariant · kind: semantic · anchors: tests/e2e.test.ts · source_doc: CHANGELOG.md · evidence: doc:CHANGELOG.md`

### [docseed-9de8f601] Protocol test: [`tests/plugin-ui-resource.test.ts`](../tests/plugin-ui-resource.test.ts).
`invariant · kind: semantic · anchors: tests/plugin-ui-resource.test.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-ac2b139f] `tests/build-cache.test.ts` — hash determinism, env-keyed entries, invalidation on edit/clean, missing-firmware staleness detection.
`invariant · kind: semantic · anchors: tests/build-cache.test.ts · source_doc: CHANGELOG.md · evidence: doc:CHANGELOG.md`

### [docseed-e07bf1ca] Full MCP stdio E2E (`tests/mcp.test.ts`) remains gated behind `RUN_MCP_E2E=1` due to host/runtime transport dependence; non-E2E suites and build/smoke checks are green.
`invariant · kind: semantic · anchors: tests/mcp.test.ts · source_doc: CHANGELOG.md · evidence: doc:CHANGELOG.md`

### [docseed-edbced8b] `tests/lock-manager.test.ts` stays green unchanged; `HardwareLockManager` is not modified.
`invariant · kind: semantic · anchors: tests/lock-manager.test.ts · source_doc: docs/cli-first-adapter-design.md · evidence: doc:docs/cli-first-adapter-design.md`

## Ruled out, failure signatures and gotchas

### [docseed-657db761] `tests/structured-errors.test.ts` — category extraction with file/line metadata, `deriveNextSteps` translation.
`failure-signature · kind: procedural · anchors: tests/structured-errors.test.ts · source_doc: CHANGELOG.md · evidence: doc:CHANGELOG.md`

### [docseed-0f796cc8] `tests/project-context.test.ts` — INI parsing, multi-env warnings, cache warmth detection, graceful malformed-INI handling.
`gotcha · kind: semantic · anchors: tests/project-context.test.ts · source_doc: CHANGELOG.md · evidence: doc:CHANGELOG.md`
