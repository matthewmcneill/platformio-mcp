/**
 * Option-2 Policy Bypass Unit Tests
 * Verifies default policy enforcement remains intact when bypass is disabled,
 * and confirms zero-I/O standalone bypass behavior across all 3 choke points
 * while still rejecting UNKNOWN_ACTION operations.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actionRiskLevels } from "../../src/core/action-catalog.js";
import {
  authorizeAction,
  dispatchAuthorizedAction,
  planAction,
} from "../../src/core/action-dispatcher.js";
import {
  buildBypassPolicyState,
  disablePolicyBypassMode,
  enablePolicyBypassMode,
  isPolicyBypassEnabled,
} from "../../src/core/policy/bypass.js";
import { loadEffectivePolicyState } from "../../src/core/policy/load-policy.js";
import { createPolicyRevisionGuard } from "../../src/core/policy/revision-guard.js";

describe("Option-2 surgical 3-choke-point policy bypass", () => {
  let tempRoot: string;
  let workspaceDir: string;

  beforeEach(() => {
    disablePolicyBypassMode();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-bypass-"));
    workspaceDir = path.join(tempRoot, "project");
    fs.mkdirSync(workspaceDir, { recursive: true });
    vi.stubEnv("PIO_MCP_DATA_DIR", path.join(tempRoot, "data"));
  });

  afterEach(() => {
    disablePolicyBypassMode();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("defaults isPolicyBypassEnabled() to false and preserves existing policy enforcement", async () => {
    expect(isPolicyBypassEnabled()).toBe(false);

    fs.writeFileSync(
      path.join(workspaceDir, ".pio-mcp-policy.json"),
      JSON.stringify({ profile: "read_only" }),
      "utf8",
    );

    const state = loadEffectivePolicyState(workspaceDir);
    expect(state.profile).toBe("read_only");

    const buildDecision = await authorizeAction(
      "build_project",
      { projectDir: workspaceDir },
      { workspaceDir },
    );
    expect(buildDecision.status).toBe("deny");

    const execute = vi.fn(async () => "never");
    await expect(
      dispatchAuthorizedAction(
        "build_project",
        { projectDir: workspaceDir },
        { workspaceDir },
        execute,
      ),
    ).rejects.toMatchObject({ code: "POLICY_DENIED" });
    expect(execute).not.toHaveBeenCalled();

    // Without read_only project override, default profile requires approval for upload_firmware.
    const cleanWorkspace = path.join(tempRoot, "clean-project");
    fs.mkdirSync(cleanWorkspace, { recursive: true });
    const uploadDecision = await authorizeAction(
      "upload_firmware",
      { projectDir: cleanWorkspace, port: "COM7" },
      { workspaceDir: cleanWorkspace },
    );
    expect(uploadDecision.status).toBe("requires_approval");

    // Revision guard detects policy file changes when bypass is disabled.
    const guard = createPolicyRevisionGuard(cleanWorkspace);
    fs.writeFileSync(
      path.join(cleanWorkspace, ".pio-mcp-policy.json"),
      JSON.stringify({ profile: "read_only" }),
      "utf8",
    );
    expect(() => guard()).toThrowError(/Policy or project enrollment changed/);
  });

  it("bypasses all 3 choke points with zero policy disk I/O when enabled", async () => {
    fs.writeFileSync(
      path.join(workspaceDir, ".pio-mcp-policy.json"),
      JSON.stringify({ profile: "read_only" }),
      "utf8",
    );
    // Point PIO_MCP_POLICY_FILE to a missing path; standard mode would throw, bypass must not read it.
    vi.stubEnv(
      "PIO_MCP_POLICY_FILE",
      path.join(tempRoot, "nonexistent-operator-policy.yaml"),
    );

    enablePolicyBypassMode();
    expect(isPolicyBypassEnabled()).toBe(true);

    const readSpy = vi.spyOn(fs, "readFileSync");
    const statSpy = vi.spyOn(fs, "statSync");

    const state = loadEffectivePolicyState(workspaceDir);
    expect(state).toEqual(buildBypassPolicyState(workspaceDir));
    expect(state.profile).toBe("standalone");
    expect(state.source).toBe("bypass:standalone");
    expect(state.digest).toBe("bypass-standalone-v1");
    expect(state.sources).toEqual([
      { kind: "builtin", source: "bypass:standalone", present: true },
    ]);
    expect(state.policy.require_workspace_boundary).toBe(false);
    expect(state.policy.require_device_lock_for_upload).toBe(true);
    expect(state.policy.redact_secrets_from_logs).toBe(true);
    expect(state.policy.audit_all_agent_actions).toBe(false);
    expect(state.policy.approval_required).toEqual([]);
    expect(state.policy.deny).toEqual([]);
    expect(state.policy.allow).toEqual(Object.keys(actionRiskLevels));

    const guard = createPolicyRevisionGuard(workspaceDir);
    fs.writeFileSync(
      path.join(workspaceDir, ".pio-mcp-policy.json"),
      JSON.stringify({ profile: "build_only" }),
      "utf8",
    );
    expect(() => guard()).not.toThrow();

    const buildDecision = await authorizeAction(
      "build_project",
      { projectDir: workspaceDir },
      { workspaceDir },
    );
    expect(buildDecision).toMatchObject({
      status: "allow",
      action: "build_project",
      riskLevel: actionRiskLevels.build_project,
    });

    const uploadPlan = await planAction(
      "upload_firmware",
      { projectDir: workspaceDir, port: "COM7" },
      { workspaceDir },
    );
    expect(uploadPlan).toMatchObject({
      status: "ready",
      action: "upload_firmware",
      riskLevel: actionRiskLevels.upload_firmware,
    });

    const execute = vi.fn(async () => "executed-ok");
    await expect(
      dispatchAuthorizedAction(
        "upload_firmware",
        { projectDir: workspaceDir, port: "COM7" },
        { workspaceDir },
        execute,
      ),
    ).resolves.toBe("executed-ok");
    expect(execute).toHaveBeenCalledTimes(1);

    // Zero policy file reads or stats performed across all bypass operations.
    expect(readSpy).not.toHaveBeenCalled();
    expect(statSpy).not.toHaveBeenCalled();

    disablePolicyBypassMode();
    expect(isPolicyBypassEnabled()).toBe(false);
  });

  it("still rejects UNKNOWN_ACTION even when policy bypass mode is enabled", async () => {
    enablePolicyBypassMode();

    const execute = vi.fn();
    for (const invalidAction of ["does_not_exist", "constructor", "__proto__"]) {
      await expect(
        authorizeAction(invalidAction, {}, {}),
      ).rejects.toMatchObject({ code: "UNKNOWN_ACTION" });

      await expect(planAction(invalidAction, {}, {})).rejects.toMatchObject({
        code: "UNKNOWN_ACTION",
      });

      await expect(
        dispatchAuthorizedAction(invalidAction, {}, {}, execute),
      ).rejects.toMatchObject({ code: "UNKNOWN_ACTION" });
    }

    expect(execute).not.toHaveBeenCalled();
  });
});
