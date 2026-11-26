/**
 * Standalone Policy Bypass Mode
 * Enables zero-I/O in-memory policy bypass for the isolated Antigravity MCP server
 * while keeping standard CLI and legacy MCP policy enforcement untouched by default.
 *
 * Provides:
 * - enablePolicyBypassMode: Activates in-memory standalone bypass mode.
 * - disablePolicyBypassMode: Restores standard disk-backed policy evaluation.
 * - isPolicyBypassEnabled: Reports whether bypass mode is currently active.
 * - buildBypassPolicyState: Constructs an in-memory EffectivePolicyState with zero disk I/O.
 */

import { actionRiskLevels } from "../action-catalog.js";
import type { EffectivePolicyState } from "./load-policy.js";

// Module-local bypass flag; MUST default to false so legacy entrypoints stay strict.
let policyBypassEnabled = false;

/**
 * Enables in-memory standalone policy bypass mode for the current process.
 */
export function enablePolicyBypassMode(): void {
  policyBypassEnabled = true;
}

/**
 * Disables in-memory policy bypass mode, restoring standard policy checks.
 */
export function disablePolicyBypassMode(): void {
  policyBypassEnabled = false;
}

/**
 * Returns whether in-memory standalone policy bypass mode is currently active.
 *
 * @returns True when policy bypass mode is enabled.
 */
export function isPolicyBypassEnabled(): boolean {
  return policyBypassEnabled;
}

/**
 * Builds a deterministic, zero-I/O EffectivePolicyState for standalone Antigravity mode.
 * Retains secret redaction and upload device lock enforcement while clearing approval blocks.
 *
 * @param _workspaceDir - Optional workspace directory ignored by standalone bypass mode.
 * @returns Synthesized standalone EffectivePolicyState without reading policy files.
 */
export function buildBypassPolicyState(
  _workspaceDir?: string,
): EffectivePolicyState {
  return {
    profile: "standalone",
    source: "bypass:standalone",
    policy: {
      allow: Object.keys(actionRiskLevels),
      approval_required: [],
      deny: [],
      require_workspace_boundary: false,
      require_device_lock_for_upload: true,
      redact_secrets_from_logs: true,
      audit_all_agent_actions: false,
    },
    sources: [
      {
        kind: "builtin",
        source: "bypass:standalone",
        present: true,
      },
    ],
    digest: "bypass-standalone-v1",
  };
}
