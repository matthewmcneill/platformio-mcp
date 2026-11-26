# scripts

## Invariants & contracts

### [docseed-143d0703] [NEW] [`scripts/build-codex-plugin.mjs`](../scripts/build-codex-plugin.mjs)
`invariant · kind: semantic · anchors: scripts/build-codex-plugin.mjs · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-6cff9707] Update [`scripts/build-codex-plugin.mjs`](../scripts/build-codex-plugin.mjs) and [`scripts/validate-codex-plugin.mjs`](../scripts/validate-codex-plugin.mjs) to include all new `ui://` HTML artifacts in `inventory.json` and check `< 10 MiB` size bounds.
`invariant · kind: semantic · anchors: scripts/build-codex-plugin.mjs, scripts/validate-codex-plugin.mjs · source_doc: docs/mcp-apps-investigation.md · evidence: doc:docs/mcp-apps-investigation.md`

### [docseed-97b30022] [NEW] [`scripts/sync-codex-plugin.mjs`](../scripts/sync-codex-plugin.mjs)
`invariant · kind: semantic · anchors: scripts/sync-codex-plugin.mjs · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-cda282b9] [NEW] [`scripts/validate-codex-plugin.mjs`](../scripts/validate-codex-plugin.mjs)
`invariant · kind: semantic · anchors: scripts/validate-codex-plugin.mjs · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

## Procedures / Recipes

### [docseed-5d2b667a] [NEW] [onboarding skill](../plugins/platformio-mcp/skills/get-started/SKILL.md), generated through the existing [skill sync script](../scripts/sync-codex-plugin.mjs): inspect Node/PlatformIO availability, select a project, explain missing prerequisites, and perform a useful read-only inspection. No automatic flash or unexpected browser launch. Do not duplicate existing workflow skills.
`recipe · kind: procedural · anchors: scripts/sync-codex-plugin.mjs · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`

### [docseed-8dde0fc5] [MODIFY] [plugin build script](../scripts/build-codex-plugin.mjs), [validator](../scripts/validate-codex-plugin.mjs), and [package file list](../package.json): include the new UI artifact, resources, and dependencies in the existing inventory and package checks. Keep all resources independent of the original checkout. PlatformIO Core/toolchains remain documented prerequisites.
`recipe · kind: procedural · anchors: scripts/build-codex-plugin.mjs, scripts/validate-codex-plugin.mjs, package.json · source_doc: docs/codex-plugin-implementation-plan.md · evidence: doc:docs/codex-plugin-implementation-plan.md`
