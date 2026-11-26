# plugins/platformio-mcp/runtime

## Invariants & contracts

### [docseed-b898c24a] Update `web/vite.config.ts` (or add a post-build `esbuild` single-file HTML step inside `npm run build:ui`) so **both** `build/index.js` (`web/dist/`) and the Codex runtime (`plugins/platformio-mcp/runtime/web/`) ship all compiled MCP App HTML files automatically.
`invariant · kind: semantic · anchors: web/vite.config.ts, build/index.js, web/dist, plugins/platformio-mcp/runtime/web · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-c321e467] Bundle the Node MCP server and production dependencies into `plugins/platformio-mcp/runtime/`.
`invariant · kind: semantic · anchors: plugins/platformio-mcp/runtime · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`
