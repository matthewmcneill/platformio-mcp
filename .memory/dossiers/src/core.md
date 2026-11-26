# src/core

## Invariants & contracts

### [docseed-1ba5806b] [MODIFY] [`src/core/tasks.ts`](../src/core/tasks.ts) and [`src/utils/process-manager.ts`](../src/utils/process-manager.ts)
`contract · kind: semantic · anchors: src/core/tasks.ts, src/utils/process-manager.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-589f8682] [MODIFY] [`src/core/dashboard.ts`](../src/core/dashboard.ts) and [`src/api/server.ts`](../src/api/server.ts)
`contract · kind: semantic · anchors: src/core/dashboard.ts, src/api/server.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-61699311] **Core Backing**: `checkTaskStatusSummaryCore()`, `listTaskHistoryCore()` ([`src/core/tasks.ts`](../src/core/tasks.ts#L29-L100)).
`invariant · kind: semantic · anchors: src/core/tasks.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-79a669dd] **Core Backing**: `initProjectCore()` ([`src/core/project.ts`](../src/core/project.ts#L11)), registers workspace via `addWorkspace()`.
`invariant · kind: semantic · anchors: src/core/project.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-82f18847] **Core Backing**: `analyzeMemoryTelemetry()` ([`src/core/memory-report.ts`](../src/core/memory-report.ts#L22)) + `src/core/serial/memory-capture.ts`; `analyzePowerObservations()` ([`src/core/power/power-analysis.ts`](../src/core/power/power-analysis.ts#L84)) + `src/core/serial/power-capture.ts` / `ppk2-report.ts`.
`invariant · kind: semantic · anchors: src/core/memory-report.ts, src/core/serial/memory-capture.ts, src/core/power/power-analysis.ts, src/core/serial/power-capture.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-9f9bec78] **Tools**: `partition_table`, backed by [`src/core/esp-partition-report.ts`](../src/core/esp-partition-report.ts).
`invariant · kind: semantic · anchors: src/core/esp-partition-report.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-b23e736e] [MODIFY] [`src/core/monitor.ts`](../src/core/monitor.ts)
`contract · kind: semantic · anchors: src/core/monitor.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-b51ed5af] [NEW] [`src/core/monitor-health.ts`](../src/core/monitor-health.ts)
`contract · kind: semantic · anchors: src/core/monitor-health.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-db0e7dce] **Tools**: `memory_watch`, backed by `analyzeMemoryTelemetry` ([`src/core/memory-report.ts`](../src/core/memory-report.ts)).
`invariant · kind: semantic · anchors: src/core/memory-report.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-ddfed135] [NEW] [`src/core/automation-state.ts`](../src/core/automation-state.ts)
`contract · kind: semantic · anchors: src/core/automation-state.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-de4eaa12] [NEW] [`src/core/target-resolution.ts`](../src/core/target-resolution.ts)
`contract · kind: semantic · anchors: src/core/target-resolution.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-f14edb2b] **Core Backing**: `cancelTaskCore()` ([`src/core/tasks.ts`](../src/core/tasks.ts#L151)), `hardwareLockManager.releaseLock()`, `killAllTrackedProcesses()`.
`invariant · kind: semantic · anchors: src/core/tasks.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-fa85d24f] Core execution services under [`src/core/`](../src/core/).
`invariant · kind: semantic · anchors: src/core · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`
