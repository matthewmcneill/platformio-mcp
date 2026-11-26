# src/core/policy (History)

## Invariants & contracts

### [docseed-b71ef77b] **Project & User Overrides Preserved**: Adding a workspace `.pio-mcp-policy.json` (e.g., `{"profile": "read_only"}` or `{"profile": "build_only"}`) or setting `PIO_MCP_POLICY_FILE` continues to restrict `pio-antigravity` automatically via [`loadEffectivePolicyState()`](../src/core/policy/load-policy.ts#L141-L233).
`invariant · kind: semantic · anchors: src/core/policy/load-policy.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`
