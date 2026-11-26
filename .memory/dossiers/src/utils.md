# src/utils

## Invariants & contracts

### [docseed-13d79260] `claimPort()` performs an unconditional `writeFileSync`. It never fails and silently overwrites an existing claim (`src/utils/semaphore.ts:54`).
`invariant · kind: semantic · anchors: src/utils/semaphore.ts:54 · source_doc: docs/cli-first-adapter-design.md · evidence: doc:docs/cli-first-adapter-design.md`

### [docseed-2b8a1043] **`src/utils/spooler.ts`** - Handles universal artifact spooling to file streams.
`invariant · kind: semantic · anchors: src/utils/spooler.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-41375375] **`src/utils/validation.ts`** - Input validation, path sanitization, injection prevention
`invariant · kind: semantic · anchors: src/utils/validation.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-5a88307a] **`src/utils/validation.ts`** - Input path validation and sanitization.
`invariant · kind: semantic · anchors: src/utils/validation.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-b509e53c] Build cache hit/miss badge ([`build-cache.ts`](../src/utils/build-cache.ts)), policy decision badge, OTA host/port details, runtime regex assertion checklist (`expect` matched / `failOn` absent), and unit test pass/fail breakdown.
`invariant · kind: semantic · anchors: src/utils/build-cache.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

## Ruled out, failure signatures and gotchas

### [docseed-04bbe381] **`src/utils/errors.ts`** - Custom error classes and formatting
`failure-signature · kind: procedural · anchors: src/utils/errors.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-3c3e4840] [MODIFY] [`src/utils/errors.ts`](../src/utils/errors.ts)
`failure-signature · kind: procedural · anchors: src/utils/errors.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-711d9c6d] **`src/utils/errors.ts`** - Custom error classes and formatting.
`failure-signature · kind: procedural · anchors: src/utils/errors.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

## Procedures / Recipes

### [docseed-3fb18cc0] **`src/utils/command-registry.ts`** - Manages the CommandFeed via dynamic UUID logic.
`recipe · kind: procedural · anchors: src/utils/command-registry.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-bc271b98] **Content-hash build cache** (`src/utils/build-cache.ts`) — `build_project` now SHA-256–fingerprints `src/`, `include/`, `lib/`, and `platformio.ini` (plus the env name). On a hit, the call returns `cacheHit: true` with the cached firmware path, RAM/Flash usage, and a trimmed log tail, **without re-invoking the PIO toolchain**. The cache is:
`recipe · kind: procedural · anchors: src/utils/build-cache.ts, src · source_doc: CHANGELOG.md · evidence: doc:CHANGELOG.md`
