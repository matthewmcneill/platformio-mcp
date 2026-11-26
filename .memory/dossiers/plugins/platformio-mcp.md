# plugins/platformio-mcp

## Invariants & contracts

### [docseed-3abbac42] [NEW] [`plugins/platformio-mcp/.mcp.json`](../plugins/platformio-mcp/.mcp.json)
`invariant · kind: semantic · anchors: plugins/platformio-mcp/.mcp.json · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-57223809] [MODIFY] [plugin manifest](../plugins/platformio-mcp/.codex-plugin/plugin.json): retain the working compatibility format for the smallest change. Complete support/privacy/terms URLs, publisher identity, accurate capability copy, and onboarding metadata required by the submission route. Use three prompts covering project inspection, approved flash/verification, and opening the dashboard. Verify...
`invariant · kind: semantic · anchors: plugins/platformio-mcp/.codex-plugin/plugin.json · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-5b65e8f4] Extend [`tests/plugin-ui-resource.test.ts`](../tests/plugin-ui-resource.test.ts) to test **both** `build/index.js` and `plugins/platformio-mcp/scripts/launch-platformio-mcp.mjs`: verify every `ui://` resource loads without `PIO_MCP_WEB_DIST`, has MIME `text/html;profile=mcp-app`, is `<10 MiB`, and declares `com.google.antigravity/ui` + `["app"]` visibilities properly.
`invariant · kind: semantic · anchors: tests/plugin-ui-resource.test.ts, build/index.js, plugins/platformio-mcp/scripts/launch-platformio-mcp.mjs · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-69d12b02] Scaffold `plugins/platformio-mcp` and the repo marketplace with the canonical plugin creator tooling.
`contract · kind: semantic · anchors: plugins/platformio-mcp · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-74fb00cb] [NEW] [`plugins/platformio-mcp/.codex-plugin/plugin.json`](../plugins/platformio-mcp/.codex-plugin/plugin.json)
`invariant · kind: semantic · anchors: plugins/platformio-mcp/.codex-plugin/plugin.json · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-891405cd] [NEW] [`plugins/platformio-mcp/scripts/launch-platformio-mcp.mjs`](../plugins/platformio-mcp/scripts/launch-platformio-mcp.mjs)
`invariant · kind: semantic · anchors: plugins/platformio-mcp/scripts/launch-platformio-mcp.mjs · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-c9765d99] Add one `platformio-mcp` entry at `./plugins/platformio-mcp`.
`invariant · kind: semantic · anchors: plugins/platformio-mcp · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`
