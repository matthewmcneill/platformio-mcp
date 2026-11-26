# src/core/devices

## Invariants & contracts

### [docseed-84c0e38d] **Purpose**: Lists attached serial hardware, resolves target bindings (`projectDir` + `environment` → port), shows active monitor spoolers and `hardwareLockManager` lock custody, and optionally runs port diagnostics (`diagnosePort`) via direct `inspectPortDiagnostics` ([`src/core/devices/port-diagnostics.ts`](../src/core/devices/port-diagnostics.ts)) (zero `src/tools/run-target.ts` coupling).
`invariant · kind: semantic · anchors: src/core/devices/port-diagnostics.ts, src/tools/run-target.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`
