# src/agy

## Invariants & contracts

### [docseed-01ecf92a] `require_workspace_boundary: false`, `require_device_lock_for_upload: true`, `redact_secrets_from_logs: true`, `audit_all_agent_actions: false`
`invariant · kind: semantic · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-0981410c] **Zero-idle hardware polling**: A 5-second `listDevices()` refresh starts only when `markUiPollActive()` is called and stops automatically once `Date.now() - lastUiPollAt >= 15_000`.
`invariant · kind: semantic · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-44bb946b] **Safety Retained Without Policy Ceremony**:
`invariant · kind: semantic · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-47ac1543] **Dual-Payload Discipline & Strict `< 512 KB` Ceiling**: Every UI-bound tool returns concise text in `content` and typed JSON in `structuredContent` enforced strictly `< 512 KB` (`MAX_STRUCTURED_CONTENT_BYTES = 512 * 1024` in [`src/agy/result.ts`](../src/agy/result.ts)), keeping well below Antigravity's `1 MiB` trajectory limit.
`invariant · kind: semantic · anchors: src/agy/result.ts · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-5e148e14] Offline coredump reads (`executeCoredump`) and explicit `(projectDir, environment, port)` flashing execute cleanly without `POLICY_DENIED` or `.pio-mcp-policy.json` interference.
`invariant · kind: semantic · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-79c7518b] `validateProjectPath` (plus explicit filesystem root `/` rejection in `dispatchAgyTool`), `validateEnvironmentName`, and MCP safety annotations (`readOnlyHint` vs. `destructiveHint`) remain enforced.
`invariant · kind: semantic · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-89113bd2] `hardwareLockManager` (`~/.platformio-mcp` `SERVER_DATA_DIR`) continues enforcing exclusive physical port custody across `pio-antigravity` and `platformio-mcp`.
`invariant · kind: semantic · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-c2f00dec] **Hard Boundary:** `src/agy/` **never** imports [`src/api/server.ts`](../src/api/server.ts), [`src/core/dashboard.ts`](../src/core/dashboard.ts), [`src/index.ts`](../src/index.ts), `src/adapters/*`, `web/*`, or `plugins/platformio-mcp/*`. Zero mutations are permitted in `src/tools/`, `src/utils/`, `src/boards/`, `src/api/`, `src/index.ts`, or `web/`.
`invariant · kind: semantic · anchors: src/agy, src/api/server.ts, src/core/dashboard.ts, src/index.ts, src/tools, src/utils, src/boards, src/api, web · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-e6444a71] `profile: "standalone"`, `source: "bypass:standalone"`, `digest: "bypass-standalone-v1"`
`invariant · kind: semantic · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-f3376460] `allow: Object.keys(actionRiskLevels)`, `approval_required: []`, `deny: []`
`invariant · kind: semantic · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-f3a16fd2] **Zero-I/O Standalone Mode in `src/agy/`**: `createAgyServer()` and `main()` call `enablePolicyBypassMode()` immediately on startup. `buildBypassPolicyState()` synthesizes an in-memory `EffectivePolicyState`:
`invariant · kind: semantic · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

## Procedures / Recipes

### [docseed-290b9071] `EventTracker` subscribes on `start()` to `portalEvents` events (`agent_activity`, `build_log`, `build_clear`, `serial_log`, `spooler_states`, `command_history_updated`, `safety_state_updated`, `hardware_state_updated`, `workspace_state`, `workspaces_updated`, `lock_state`), incrementing a monotonic `revision` integer and storing bounded redacted lines per task/port key (`500` lines / `256 KiB`...
`recipe · kind: procedural · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-548bbdda] `redactSecretsInText` and `redactUnknownSecrets` redact credentials across all tool inputs, outputs, command history, and log tails.
`recipe · kind: procedural · anchors: src/agy · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`
