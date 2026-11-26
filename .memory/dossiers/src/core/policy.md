# src/core/policy

## Invariants & contracts

### [docseed-0bcba5df] [MODIFY] [`src/core/policy/profiles.ts`](../src/core/policy/profiles.ts)
`invariant · kind: semantic · anchors: src/core/policy/profiles.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-5f486d14] Policy profiles, approval records, audit logs, redaction, and workspace boundaries under [`src/core/policy/`](../src/core/policy/).
`invariant · kind: semantic · anchors: src/core/policy · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-6ef3a241] **Safety & Policy Engine v1** under `src/core/policy/`:
`invariant · kind: semantic · anchors: src/core/policy · source_doc: CHANGELOG.md · evidence: doc:CHANGELOG.md`

### [docseed-733961da] [MODIFY] [`src/core/policy/audit-log.ts`](../src/core/policy/audit-log.ts)
`invariant · kind: semantic · anchors: src/core/policy/audit-log.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-a87c3cfc] [MODIFY] [`src/core/policy/redact.ts`](../src/core/policy/redact.ts)
`invariant · kind: semantic · anchors: src/core/policy/redact.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-b1b81d1b] [MODIFY] [`src/core/policy/default-policy.ts`](../src/core/policy/default-policy.ts)
`invariant · kind: semantic · anchors: src/core/policy/default-policy.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-b71ef77b] **Project & User Overrides Preserved**: Adding a workspace `.pio-mcp-policy.json` (e.g., `{"profile": "read_only"}` or `{"profile": "build_only"}`) or setting `PIO_MCP_POLICY_FILE` continues to restrict `pio-antigravity` automatically via [`loadEffectivePolicyState()`](../src/core/policy/load-policy.ts#L141-L233).
`invariant · kind: semantic · anchors: src/core/policy/load-policy.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-bf6280a7] [NEW] [`src/core/policy/automation-policy.ts`](../src/core/policy/automation-policy.ts)
`invariant · kind: semantic · anchors: src/core/policy/automation-policy.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`
