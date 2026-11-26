# web/src

## Invariants & contracts

### [docseed-4f88f313] **Hard 4-in-flight RPC cap**: `app.callServerTool()` allows **at most 4 concurrent calls per app** (`SKILL.md`). Naive component-level polling (the mistake in `web/src/pio-agent-panel.tsx` + `mcp-dashboard-transport.ts`) fails immediately under load.
`invariant · kind: semantic · anchors: web/src/pio-agent-panel.tsx · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-6db891f4] [NEW] [dashboard transport interface](../web/src/lib/dashboard-transport.ts) and [browser transport](../web/src/lib/browser-dashboard-transport.ts); [MODIFY] [app](../web/src/app.tsx) and the existing components issuing REST calls: inject operations and subscriptions instead of binding every component to `window.location`, bearer tokens, fetch, and Socket.IO. Browser mode retains the current be...
`contract · kind: semantic · anchors: web/src/app.tsx · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-962d87b5] **`BrowserDashboardTransport`**: Uses existing `fetch` + `dashboardActionFetch` + `Socket.IO` events (`web/src/app.tsx` logic). `supportsApprovals = true`, `supportsFolderPicker = true`.
`invariant · kind: semantic · anchors: web/src/app.tsx · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-e5815a9d] Frontend entry & bridge: [`web/src/pio-agent-panel.tsx`](../web/src/pio-agent-panel.tsx) and [`web/src/lib/mcp-dashboard-transport.ts`](../web/src/lib/mcp-dashboard-transport.ts).
`invariant · kind: semantic · anchors: web/src/pio-agent-panel.tsx, web/src/lib/mcp-dashboard-transport.ts · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-fe2d2877] Introduce `DashboardTransport` DI across [`web/src/`](../web/src/) and fix `ide-workspace.tsx:231` (`dangerouslySetInnerHTML`).
`invariant · kind: semantic · anchors: web/src · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`
