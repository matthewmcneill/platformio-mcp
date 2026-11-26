# web/src/components

## Invariants & contracts

### [docseed-b5bc84fd] Replaces the legacy `dangerouslySetInnerHTML` pattern ([`web/src/components/ide-workspace.tsx`](../web/src/components/ide-workspace.tsx#L231)) with a pure React ANSI SGR parser rendering `<span>` elements with CSS variable classes — treating all serial and compiler output strictly as untrusted text.
`invariant · kind: semantic · anchors: web/src/components/ide-workspace.tsx · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-e9225d59] Replace `dangerouslySetInnerHTML={{ __html: log.logLine || '' }}` in [`web/src/components/ide-workspace.tsx`](../web/src/components/ide-workspace.tsx#L231) with React text nodes / safe structured ANSI-to-span parsing before bundling into MCP Apps.
`invariant · kind: semantic · anchors: web/src/components/ide-workspace.tsx · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`
