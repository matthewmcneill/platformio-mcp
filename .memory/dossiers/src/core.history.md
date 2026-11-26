# src/core (History)

## Invariants & contracts

### [docseed-61699311] **Core Backing**: `checkTaskStatusSummaryCore()`, `listTaskHistoryCore()` ([`src/core/tasks.ts`](../src/core/tasks.ts#L29-L100)).
`invariant · kind: semantic · anchors: src/core/tasks.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-79a669dd] **Core Backing**: `initProjectCore()` ([`src/core/project.ts`](../src/core/project.ts#L11)), registers workspace via `addWorkspace()`.
`invariant · kind: semantic · anchors: src/core/project.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-82f18847] **Core Backing**: `analyzeMemoryTelemetry()` ([`src/core/memory-report.ts`](../src/core/memory-report.ts#L22)) + `src/core/serial/memory-capture.ts`; `analyzePowerObservations()` ([`src/core/power/power-analysis.ts`](../src/core/power/power-analysis.ts#L84)) + `src/core/serial/power-capture.ts` / `ppk2-report.ts`.
`invariant · kind: semantic · anchors: src/core/memory-report.ts, src/core/serial/memory-capture.ts, src/core/power/power-analysis.ts, src/core/serial/power-capture.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-f14edb2b] **Core Backing**: `cancelTaskCore()` ([`src/core/tasks.ts`](../src/core/tasks.ts#L151)), `hardwareLockManager.releaseLock()`, `killAllTrackedProcesses()`.
`invariant · kind: semantic · anchors: src/core/tasks.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`
