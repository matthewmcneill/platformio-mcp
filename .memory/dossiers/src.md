# src

## Invariants & contracts

### [docseed-05966315] **`src/index.ts`** - Main entry point, stdio transport, tool registration.
`invariant · kind: semantic · anchors: src/index.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-17803c5a] Sharpened tool descriptions in `src/index.ts` for `build_project`, `upload_firmware`, `init_project`, and the new `get_project_context` so the canonical pre-flight order and cache semantics are explicit to LLM agents reading the tool catalog.
`invariant · kind: semantic · anchors: src/index.ts · source_doc: CHANGELOG.md · evidence: doc:CHANGELOG.md`

### [docseed-21c626a7] **`src/index.ts`** - Main entry point, stdio transport, tool registration
`invariant · kind: semantic · anchors: src/index.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-2e894bd4] **Purpose**: Single-call pre-flight snapshot collapsing project validation, declared environments, `src/` file inventory, `lib_deps`, build-cache status, firmware artifact paths, connected devices, and optional `platformio.ini` / system / policy metadata.
`invariant · kind: semantic · anchors: src · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-37d0fe1e] Conversely, every MCP `tools/call` in [`src/index.ts`](../src/index.ts#L1848-L1853) executes with `actor: "agent"`, and [`src/mcp/tool-registry.ts`](../src/mcp/tool-registry.ts#L68-L98) requires every registered tool to exist in [`MCP_ACTIONS`](../src/core/action-catalog.ts) and pass [`dispatchAuthorizedAction`](../src/core/action-dispatcher.ts).
`invariant · kind: semantic · anchors: src/index.ts, src/mcp/tool-registry.ts, src/core/action-catalog.ts, src/core/action-dispatcher.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-406b57e1] [MODIFY] [`src/index.ts`](../src/index.ts)
`contract · kind: semantic · anchors: src/index.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-41b223d7] [MODIFY] [`src/types.ts`](../src/types.ts)
`contract · kind: semantic · anchors: src/types.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-5d0dd2b0] The server entry point and MCP tool router in [`src/index.ts`](../src/index.ts).
`invariant · kind: semantic · anchors: src/index.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-9db72e29] **5 Verified Gaps in the Existing MCP Apps Prototype** **Missing Antigravity Entrypoints**: `open_pio_agent_panel` in [`src/index.ts`](../src/index.ts#L1179-L1182) only declares `"openai/ui": { entrypoints: [{ type: "thread" }] }`. Because `com.google.antigravity/ui` (`aux_pane` / `global`) is absent, the panel never appears in Antigravity's side-pane `+` menu or left sidebar. **Broken Resource...
`invariant · kind: semantic · anchors: src/index.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-b30da6ea] **`src/types.ts`** - All TypeScript interfaces and Zod schemas.
`contract · kind: semantic · anchors: src/types.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-cebe2fa8] **Register Dual-Host Tool Metadata in [`src/index.ts`](../src/index.ts#L1176-L1196)**:
`invariant · kind: semantic · anchors: src/index.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-e27bc4b1] Server registration: [`src/index.ts`](../src/index.ts#L209-L212) (`capabilities.resources`), [`src/index.ts`](../src/index.ts#L1176-L1196) (`open_pio_agent_panel`), [`src/index.ts`](../src/index.ts#L1765-L1778) (`ListResourcesRequestSchema` / `ReadResourceRequestSchema`), [`src/index.ts`](../src/index.ts#L2445-L2453).
`contract · kind: semantic · anchors: src/index.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-f450a182] Direct local CLI execution (`pio-agent approve <id>` / `pio-agent deny <id>` in [`src/cli.ts`](../src/cli.ts#L191-L192)).
`invariant · kind: semantic · anchors: src/cli.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-f7b56084] [NEW] [MCP UI resource module](../src/ui/plugin-ui.ts); [MODIFY] [MCP entry point](../src/index.ts): register a bundled dashboard HTML resource and an additive dashboard-opening tool with `_meta.ui.resourceUri`. Add OpenAI conversation entrypoint metadata (`openai/ui`, `type: thread`) using the documented extension API. Leave `get_dashboard_url` compatible.
`invariant · kind: semantic · anchors: src/index.ts · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-f91ca518] **`src/types.ts`** - All TypeScript interfaces and Zod schemas
`contract · kind: semantic · anchors: src/types.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

## Procedures / Recipes

### [docseed-358fda0c] **Description:** Heuristic static scan of `src/` pin usage with board-aware risk checks.
`recipe · kind: procedural · anchors: src · source_doc: docs/MCPServerCommandReference.md · evidence: doc:docs/MCPServerCommandReference.md`

### [docseed-517122a2] **`src/platformio.ts`** - PlatformIO CLI wrapper, command execution, JSON parsing.
`recipe · kind: procedural · anchors: src/platformio.ts · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-d5300ba0] **`src/platformio.ts`** - PlatformIO CLI wrapper, command execution, JSON parsing
`recipe · kind: procedural · anchors: src/platformio.ts · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`
