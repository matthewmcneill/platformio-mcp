# root

## Invariants & contracts

### [docseed-146b3b73] [MODIFY] [`.skills/platformio-debug/SKILL.md`](../.skills/platformio-debug/SKILL.md)
`invariant · kind: semantic · anchors: .skills/platformio-debug/SKILL.md · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-1d6054c5] [MODIFY] [`package.json`](../package.json)
`invariant · kind: semantic · anchors: package.json · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-2d7be59c] **`.vscode/settings.json`** - VSCode workspace settings
`invariant · kind: semantic · anchors: .vscode/settings.json · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-372b0977] **`package.json`** - Project metadata, dependencies, scripts, and MCP server configuration.
`invariant · kind: semantic · anchors: package.json · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-3f292ab5] [MODIFY] [`.skills/esp32-flash-monitor/SKILL.md`](../.skills/esp32-flash-monitor/SKILL.md)
`invariant · kind: semantic · anchors: .skills/esp32-flash-monitor/SKILL.md · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-5136ec2d] [MODIFY] [`.agents/skills/pio-manager/SKILL.md`](../.agents/skills/pio-manager/SKILL.md)
`invariant · kind: semantic · anchors: .agents/skills/pio-manager/SKILL.md · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-52970b1f] **`.gitignore`** - Node.js/TypeScript ignores
`invariant · kind: semantic · anchors: .gitignore · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-5fe5996b] [MODIFY] [`.skills/firmware-bringup/SKILL.md`](../.skills/firmware-bringup/SKILL.md)
`invariant · kind: semantic · anchors: .skills/firmware-bringup/SKILL.md · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-6502eb30] **`tsconfig.json`** - TypeScript compiler configuration (ES2022, NodeNext, strict mode).
`invariant · kind: semantic · anchors: tsconfig.json · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`

### [docseed-7ae753c9] **`tsconfig.json`** - TypeScript compiler configuration (ES2022, NodeNext, strict mode)
`invariant · kind: semantic · anchors: tsconfig.json · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-85090b5b] [MODIFY] [`.skills/sbc-deploy/SKILL.md`](../.skills/sbc-deploy/SKILL.md)
`invariant · kind: semantic · anchors: .skills/sbc-deploy/SKILL.md · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-9668bd22] `package-lock.json` corrected to reflect the published package identity (`platformio-mcp` / matching version) instead of stale pre-rename `platformio-mcp-server` / `1.0.0` metadata. No dependency graph changes.
`invariant · kind: semantic · anchors: package-lock.json · source_doc: CHANGELOG.md · evidence: doc:CHANGELOG.md`

### [docseed-9f5ee350] [NEW] [`.agents/plugins/marketplace.json`](../.agents/plugins/marketplace.json)
`invariant · kind: semantic · anchors: .agents/plugins/marketplace.json · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-a641038a] [MODIFY] [`.skills/hardware-in-the-loop-test/SKILL.md`](../.skills/hardware-in-the-loop-test/SKILL.md)
`invariant · kind: semantic · anchors: .skills/hardware-in-the-loop-test/SKILL.md · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-bf1eaf8b] Synchronize the plugin version and the version-pinned fallback launcher with [`package.json`](../package.json).
`invariant · kind: semantic · anchors: package.json · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-d9fb0755] [MODIFY] [`.skills/serial-diagnostics/SKILL.md`](../.skills/serial-diagnostics/SKILL.md)
`invariant · kind: semantic · anchors: .skills/serial-diagnostics/SKILL.md · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-ddeced1c] `audit_all_agent_actions: true` — preserves `.pio-mcp-workspace/audit/events.jsonl` trail.
`invariant · kind: semantic · anchors: .pio-mcp-workspace/audit/events.jsonl · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-de959592] Dependency: `@modelcontextprotocol/ext-apps@^1.7.5` in [`package.json`](../package.json#L89).
`invariant · kind: semantic · anchors: package.json · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-feb50554] **`package.json`** - Project metadata, dependencies, scripts, and MCP server configuration
`invariant · kind: semantic · anchors: package.json · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

## Procedures / Recipes

### [docseed-2afdf285] `.github/workflows/hardware-e2e.yml` is a manual self-hosted-runner workflow for one explicitly confirmed physical-board write, bundled-plugin protocol checks, post-flash identity/serial assertions, cleanup proof, and sanitized evidence.
`recipe · kind: procedural · anchors: .github/workflows/hardware-e2e.yml · source_doc: README.md · evidence: doc:README.md`

### [docseed-2e92ef27] [MODIFY] [marketplace](../.agents/plugins/marketplace.json), [README](../README.md), and [Codex guide](CODEX.md): document adding the existing Git marketplace and installing `platformio-mcp@platformio-mcp`. Verify the commands on the supported client before publishing them. Add a directory install link only after the listing exists; an unknown marketplace deep link is not a bootstrap installer.
`recipe · kind: procedural · anchors: .agents/plugins/marketplace.json · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-76d301f2] [MODIFY] [`.github/workflows/ci.yml`](../.github/workflows/ci.yml)
`recipe · kind: procedural · anchors: .github/workflows/ci.yml · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-79d433b2] **Additive `package.json` Scripts** (no changes to existing scripts):
`recipe · kind: procedural · anchors: package.json · source_doc: docs/pio-antigravity-design-spec.md · evidence: doc:docs/pio-antigravity-design-spec.md`

### [docseed-8e303dea] The authoritative PlatformIO execution skill under [`.agents/skills/pio-manager/`](../.agents/skills/pio-manager/).
`recipe · kind: procedural · anchors: .agents/skills/pio-manager · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-b2e50dc8] [MODIFY] [`.github/workflows/hardware-e2e.yml`](../.github/workflows/hardware-e2e.yml)
`recipe · kind: procedural · anchors: .github/workflows/hardware-e2e.yml · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-d824d2de] [MODIFY] [existing release workflow](../.github/workflows/release.yml) and [release guide](CODEX_PLUGIN_RELEASE.md) only where needed to include the UI resources and agreed distribution route. Use existing protected publishing and provenance controls; do not create a parallel release pipeline.
`recipe · kind: procedural · anchors: .github/workflows/release.yml · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-e7afdd83] `.github/workflows/ci.yml` runs typecheck, tests, and package smoke checks on pull requests/pushes.
`recipe · kind: procedural · anchors: .github/workflows/ci.yml · source_doc: README.md · evidence: doc:README.md`

### [docseed-f988cc6e] **`README.md`** - Comprehensive documentation, usage examples, board-agnostic guide
`recipe · kind: procedural · anchors: README.md · source_doc: implementation_plan.md · evidence: doc:implementation_plan.md`

### [docseed-f9ab14df] **`README.md`** - Comprehensive documentation, usage examples, board-agnostic guide.
`recipe · kind: procedural · anchors: README.md · source_doc: docs/PIOMCPDesignSpecification.md · evidence: doc:docs/PIOMCPDesignSpecification.md`
