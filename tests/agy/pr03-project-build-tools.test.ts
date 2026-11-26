/**
 * Antigravity PR-03 Project, Discovery, Package, Check & Test Tools Unit Tests
 * Strictly Node-only Vitest suite verifying schemas, MCP safety annotations,
 * input validation, core delegation, workspace registration, and secret redaction
 * for `pio_boards`, `pio_libraries`, `pio_project_init`, `pio_manage_packages`,
 * `pio_check`, and `pio_test`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoistedMocks = vi.hoisted(() => ({
  listBoards: vi.fn(),
  getBoardInfo: vi.fn(),
  searchBoards: vi.fn(),
  searchLibraries: vi.fn(),
  listInstalledLibraries: vi.fn(),
  installLibrary: vi.fn(),
  updateLibrary: vi.fn(),
  uninstallLibrary: vi.fn(),
  inspectDependencies: vi.fn(),
  executePackageAction: vi.fn(),
  initProjectCore: vi.fn(),
  buildProject: vi.fn(),
  cleanProject: vi.fn(),
  checkProject: vi.fn(),
  runTests: vi.fn(),
  addWorkspace: vi.fn(),
  getWorkspaces: vi.fn(),
}));

vi.mock("../../src/tools/boards.js", () => ({
  listBoards: hoistedMocks.listBoards,
  getBoardInfo: hoistedMocks.getBoardInfo,
  searchBoards: hoistedMocks.searchBoards,
}));

vi.mock("../../src/tools/libraries.js", () => ({
  searchLibraries: hoistedMocks.searchLibraries,
  listInstalledLibraries: hoistedMocks.listInstalledLibraries,
  installLibrary: hoistedMocks.installLibrary,
  updateLibrary: hoistedMocks.updateLibrary,
  uninstallLibrary: hoistedMocks.uninstallLibrary,
}));

vi.mock("../../src/tools/dependency-inspection.js", () => ({
  inspectDependencies: hoistedMocks.inspectDependencies,
}));

vi.mock("../../src/tools/packages.js", () => ({
  executePackageAction: hoistedMocks.executePackageAction,
}));

vi.mock("../../src/core/project.js", () => ({
  initProjectCore: hoistedMocks.initProjectCore,
}));

vi.mock("../../src/tools/build.js", () => ({
  buildProject: hoistedMocks.buildProject,
  buildTarget: vi.fn(),
  cleanProject: hoistedMocks.cleanProject,
  checkProject: hoistedMocks.checkProject,
  runTests: hoistedMocks.runTests,
}));

vi.mock("../../src/utils/workspace-registry.js", () => ({
  addWorkspace: hoistedMocks.addWorkspace,
  getWorkspaces: hoistedMocks.getWorkspaces,
  rewriteRegistry: vi.fn(),
}));

import { createAgyServer, type AgyServerContext } from "../../src/agy/index.js";
import { UI_URIS } from "../../src/agy/resources.js";
import { portalEvents } from "../../src/api/events.js";
import { disablePolicyBypassMode } from "../../src/core/policy/bypass.js";

describe("PR-03 project, discovery, package, check, and test model tools", () => {
  let tempRoot: string;
  let pluginDataDir: string;
  let projectDir: string;
  let ctx: AgyServerContext;
  let client: Client;

  beforeEach(async () => {
    disablePolicyBypassMode();
    vi.clearAllMocks();

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-pr03-wo1-"));
    pluginDataDir = path.join(tempRoot, "plugin-data");
    projectDir = path.join(tempRoot, "firmware");
    fs.mkdirSync(projectDir, { recursive: true });
    vi.stubEnv("PIO_MCP_DATA_DIR", path.join(tempRoot, "data"));

    hoistedMocks.addWorkspace.mockResolvedValue(undefined);
    hoistedMocks.getWorkspaces.mockResolvedValue([projectDir]);

    ctx = createAgyServer({ pluginDataDir });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();
    client = new Client({ name: "pr03-wo1-test", version: "1.0.0" });
    await ctx.server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    try {
      await client?.close();
    } catch {
      // Ignore already-closed transport.
    }
    try {
      await ctx?.dispose();
    } catch {
      // Ignore disposal errors.
    }
    disablePolicyBypassMode();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("registers all 6 new model tools with exact MCP annotations and zero visibility restriction", async () => {
    const listed = await client.listTools();
    expect(listed.tools.length).toBeGreaterThanOrEqual(21);

    const byName = new Map(listed.tools.map((tool) => [tool.name, tool]));
    const newTools = [
      "pio_boards",
      "pio_libraries",
      "pio_project_init",
      "pio_manage_packages",
      "pio_check",
      "pio_test",
    ];
    for (const name of newTools) {
      const tool = byName.get(name);
      expect(tool, `Missing ${name}`).toBeDefined();
      const uiMeta = tool?._meta?.ui as { visibility?: unknown } | undefined;
      expect(uiMeta?.visibility).toBeUndefined();
    }

    expect(byName.get("pio_boards")?.annotations).toMatchObject({
      title: "Discover PlatformIO Boards",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get("pio_libraries")?.annotations).toMatchObject({
      title: "Inspect & Search Libraries",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    });
    expect(byName.get("pio_project_init")?.annotations).toMatchObject({
      title: "Initialize PlatformIO Project",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(byName.get("pio_manage_packages")?.annotations).toMatchObject({
      title: "Manage Project Packages",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(byName.get("pio_check")?.annotations).toMatchObject({
      title: "Static Code Analysis",
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    });
    expect(byName.get("pio_test")?.annotations).toMatchObject({
      title: "Run Firmware Unit Tests",
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
    const testMeta = byName.get("pio_test")?._meta as
      | Record<string, unknown>
      | undefined;
    expect(testMeta?.ui).toEqual({ resourceUri: UI_URIS.diagnostics });
    expect(testMeta?.["ui/resourceUri"]).toBe(UI_URIS.diagnostics);
  });

  it("routes pio_boards across detail, filtered search, and list modes with limit slicing", async () => {
    const sampleBoard = {
      id: "esp32-s3-devkitc-1",
      name: "Espressif ESP32-S3-DevKitC-1",
      platform: "espressif32",
      mcu: "ESP32S3",
      frameworks: ["arduino", "espidf"],
    };
    hoistedMocks.getBoardInfo.mockResolvedValue(sampleBoard);
    hoistedMocks.searchBoards.mockResolvedValue([
      sampleBoard,
      { ...sampleBoard, id: "esp32dev", name: "ESP32 Dev" },
      { ...sampleBoard, id: "esp32-c3-devkitm-1", name: "ESP32-C3" },
    ]);
    hoistedMocks.listBoards.mockResolvedValue([
      sampleBoard,
      { ...sampleBoard, id: "uno", name: "Arduino Uno", platform: "atmelavr" },
    ]);

    const detailRes = await client.callTool({
      name: "pio_boards",
      arguments: { boardId: " esp32-s3-devkitc-1 " },
    });
    expect(detailRes.isError).toBeUndefined();
    expect(hoistedMocks.getBoardInfo).toHaveBeenCalledWith(
      "esp32-s3-devkitc-1",
    );
    expect(detailRes.structuredContent).toEqual({
      mode: "detail",
      board: sampleBoard,
      boards: [sampleBoard],
      total: 1,
    });

    const searchRes = await client.callTool({
      name: "pio_boards",
      arguments: {
        platform: "espressif32",
        framework: "arduino",
        mcu: "ESP32",
        query: "DevKit",
        limit: 2,
      },
    });
    expect(searchRes.isError).toBeUndefined();
    expect(hoistedMocks.searchBoards).toHaveBeenCalledWith({
      platform: "espressif32",
      framework: "arduino",
      mcu: "ESP32",
      name: "DevKit",
    });
    expect(searchRes.structuredContent).toMatchObject({
      mode: "search",
      total: 3,
      returned: 2,
    });
    expect(
      (searchRes.structuredContent as { boards: unknown[] }).boards,
    ).toHaveLength(2);

    const listRes = await client.callTool({
      name: "pio_boards",
      arguments: { query: "esp32", limit: 1 },
    });
    expect(listRes.isError).toBeUndefined();
    expect(hoistedMocks.listBoards).toHaveBeenCalledWith("esp32");
    expect(listRes.structuredContent).toMatchObject({
      mode: "list",
      total: 2,
      returned: 1,
    });
  });

  it("routes pio_libraries across installed, search, deps_check, and outdated modes with strict validation", async () => {
    hoistedMocks.listInstalledLibraries.mockResolvedValue([
      { name: "ArduinoJson", version: "7.0.0" },
      { name: "PubSubClient", version: "2.8.0" },
    ]);
    hoistedMocks.searchLibraries.mockResolvedValue([
      { name: "ArduinoJson", version: "7.2.0" },
    ]);
    hoistedMocks.executePackageAction.mockResolvedValue({
      ok: true,
      action: "pkg_search",
      exitCode: 0,
      summary: "pkg_search completed: 1 package(s) returned.",
      packages: [{ name: "espressif32" }],
    });
    hoistedMocks.inspectDependencies.mockResolvedValue({
      ok: true,
      environment: "esp32s3",
      declared: ["bblanchon/ArduinoJson"],
      installed: [],
      issues: [],
      counts: { error: 0, warning: 0, info: 0 },
      summary: "esp32s3: 1 declarations, 0 observed libraries.",
    });

    // 1. Default installed mode with limit.
    const installedRes = await client.callTool({
      name: "pio_libraries",
      arguments: { projectDir, limit: 1 },
    });
    expect(installedRes.isError).toBeUndefined();
    expect(hoistedMocks.listInstalledLibraries).toHaveBeenCalledWith(
      projectDir,
    );
    expect(installedRes.structuredContent).toMatchObject({
      mode: "installed",
      projectDir,
      total: 2,
      returned: 1,
    });

    // 2. Search without query -> INVALID_LIBRARY_QUERY.
    const missingQueryRes = await client.callTool({
      name: "pio_libraries",
      arguments: { mode: "search" },
    });
    expect(missingQueryRes.isError).toBe(true);
    expect(missingQueryRes.structuredContent).toMatchObject({
      code: "INVALID_LIBRARY_QUERY",
    });

    // 3. Search library -> searchLibraries.
    const libSearchRes = await client.callTool({
      name: "pio_libraries",
      arguments: { mode: "search", query: "ArduinoJson", limit: 10 },
    });
    expect(libSearchRes.isError).toBeUndefined();
    expect(hoistedMocks.searchLibraries).toHaveBeenCalledWith(
      "ArduinoJson",
      10,
    );

    // 4. Search platform/tool -> executePackageAction('pkg_search').
    const pkgSearchRes = await client.callTool({
      name: "pio_libraries",
      arguments: {
        mode: "search",
        query: "espressif32",
        kind: "platform",
        page: 2,
      },
    });
    expect(pkgSearchRes.isError).toBeUndefined();
    expect(hoistedMocks.executePackageAction).toHaveBeenCalledWith(
      "pkg_search",
      { query: "espressif32", kind: "platform", page: 2 },
      { actor: "agent" },
    );

    // 5. deps_check without projectDir -> INVALID_PROJECT_DIR.
    const depsMissingDir = await client.callTool({
      name: "pio_libraries",
      arguments: { mode: "deps_check" },
    });
    expect(depsMissingDir.isError).toBe(true);
    expect(depsMissingDir.structuredContent).toMatchObject({
      code: "INVALID_PROJECT_DIR",
    });

    // 6. deps_check with invalid environment -> INVALID_ENVIRONMENT.
    const depsBadEnv = await client.callTool({
      name: "pio_libraries",
      arguments: {
        mode: "deps_check",
        projectDir,
        environment: "../bad-env",
      },
    });
    expect(depsBadEnv.isError).toBe(true);
    expect(depsBadEnv.structuredContent).toMatchObject({
      code: "INVALID_ENVIRONMENT",
    });

    // 7. deps_check valid -> inspectDependencies.
    const depsRes = await client.callTool({
      name: "pio_libraries",
      arguments: {
        mode: "deps_check",
        projectDir,
        environment: "esp32s3",
      },
    });
    expect(depsRes.isError).toBeUndefined();
    expect(hoistedMocks.inspectDependencies).toHaveBeenCalledWith(
      { projectDir, environment: "esp32s3", build: false },
      { actor: "agent" },
    );

    // 8. outdated valid -> executePackageAction('pkg_outdated').
    hoistedMocks.executePackageAction.mockResolvedValueOnce({
      ok: true,
      action: "pkg_outdated",
      exitCode: 0,
      summary: "pkg_outdated completed.",
    });
    const outdatedRes = await client.callTool({
      name: "pio_libraries",
      arguments: {
        mode: "outdated",
        projectDir,
        environment: "esp32s3",
      },
    });
    expect(outdatedRes.isError).toBeUndefined();
    expect(hoistedMocks.executePackageAction).toHaveBeenLastCalledWith(
      "pkg_outdated",
      { projectDir, environment: "esp32s3" },
      { actor: "agent" },
    );
  });

  it("initializes project via pio_project_init, merges platform into platformOptions, and updates workspaces", async () => {
    const newProjectDir = path.join(tempRoot, "new-firmware");
    hoistedMocks.initProjectCore.mockResolvedValue({
      success: true,
      path: newProjectDir,
      message: "Initialized esp32-s3-devkitc-1",
    });
    hoistedMocks.getWorkspaces.mockResolvedValue([newProjectDir, projectDir]);

    const workspaceStateSpy = vi.fn();
    const workspacesUpdatedSpy = vi.fn();
    portalEvents.on("workspace_state", workspaceStateSpy);
    portalEvents.on("workspaces_updated", workspacesUpdatedSpy);

    try {
      const res = await client.callTool({
        name: "pio_project_init",
        arguments: {
          projectDir: newProjectDir,
          board: "esp32-s3-devkitc-1",
          framework: "arduino",
          platform: "espressif32",
          platformOptions: { monitor_speed: "115200" },
        },
      });
      expect(res.isError).toBeUndefined();
      expect(hoistedMocks.initProjectCore).toHaveBeenCalledWith({
        projectDir: newProjectDir,
        board: "esp32-s3-devkitc-1",
        framework: "arduino",
        platformOptions: {
          monitor_speed: "115200",
          platform: "espressif32",
        },
      });
      expect(hoistedMocks.addWorkspace).toHaveBeenCalledWith(newProjectDir);
      expect(workspaceStateSpy).toHaveBeenCalledWith(
        expect.objectContaining({ projectDir: newProjectDir }),
      );
      expect(workspacesUpdatedSpy).toHaveBeenCalledWith(
        expect.objectContaining({ workspaces: [newProjectDir, projectDir] }),
      );
      expect(res.structuredContent).toMatchObject({
        projectDir: newProjectDir,
        board: "esp32-s3-devkitc-1",
        success: true,
      });
    } finally {
      portalEvents.off("workspace_state", workspaceStateSpy);
      portalEvents.off("workspaces_updated", workspacesUpdatedSpy);
    }

    // Reject filesystem root '/'.
    const fsRoot = path.parse(process.cwd()).root;
    const rootRes = await client.callTool({
      name: "pio_project_init",
      arguments: { projectDir: fsRoot, board: "esp32dev" },
    });
    expect(rootRes.isError).toBe(true);
    expect(rootRes.structuredContent).toMatchObject({
      code: "INVALID_PROJECT_DIR",
    });
  });

  it("routes pio_manage_packages across install, update, uninstall and validates environment", async () => {
    hoistedMocks.installLibrary.mockResolvedValue({
      success: true,
      library: "bblanchon/ArduinoJson",
      message: "Installed ArduinoJson@7.2.0",
    });
    hoistedMocks.updateLibrary.mockResolvedValue({
      success: true,
      message: "Updated ArduinoJson",
    });
    hoistedMocks.uninstallLibrary.mockResolvedValue({
      success: true,
      message: "Uninstalled ArduinoJson",
    });

    const installRes = await client.callTool({
      name: "pio_manage_packages",
      arguments: {
        action: "install",
        projectDir,
        library: "bblanchon/ArduinoJson",
        version: "^7.2.0",
        environment: "esp32s3",
      },
    });
    expect(installRes.isError).toBeUndefined();
    expect(hoistedMocks.installLibrary).toHaveBeenCalledWith(
      "bblanchon/ArduinoJson",
      { projectDir, version: "^7.2.0" },
    );

    const updateRes = await client.callTool({
      name: "pio_manage_packages",
      arguments: {
        action: "update",
        projectDir,
        library: "bblanchon/ArduinoJson",
      },
    });
    expect(updateRes.isError).toBeUndefined();
    expect(hoistedMocks.updateLibrary).toHaveBeenCalledWith(
      "bblanchon/ArduinoJson",
      projectDir,
    );

    const uninstallRes = await client.callTool({
      name: "pio_manage_packages",
      arguments: {
        action: "uninstall",
        projectDir,
        library: "bblanchon/ArduinoJson",
      },
    });
    expect(uninstallRes.isError).toBeUndefined();
    expect(hoistedMocks.uninstallLibrary).toHaveBeenCalledWith(
      "bblanchon/ArduinoJson",
      projectDir,
    );

    const badEnvRes = await client.callTool({
      name: "pio_manage_packages",
      arguments: {
        action: "install",
        projectDir,
        library: "ArduinoJson",
        environment: "bad env!",
      },
    });
    expect(badEnvRes.isError).toBe(true);
    expect(badEnvRes.structuredContent).toMatchObject({
      code: "INVALID_ENVIRONMENT",
    });
  });

  it("forwards options and handles foreground/background responses in pio_check and pio_test", async () => {
    hoistedMocks.checkProject.mockResolvedValue({
      success: true,
      environment: "esp32s3",
      output: "No defects found",
      analysisReport: { totalDefects: 0, tools: [] },
    });
    hoistedMocks.runTests.mockResolvedValue({
      success: true,
      environment: "native",
      output: "2 passed",
    });

    const checkRes = await client.callTool({
      name: "pio_check",
      arguments: {
        projectDir,
        environment: "esp32s3",
        severity: "medium",
        pattern: "src/*",
        tool: "cppcheck",
        skipPackages: true,
      },
    });
    expect(checkRes.isError).toBeUndefined();
    expect(hoistedMocks.checkProject).toHaveBeenCalledWith(
      projectDir,
      "esp32s3",
      undefined,
      {
        severity: "medium",
        pattern: "src/*",
        tool: "cppcheck",
        skipPackages: true,
        jsonOutput: true,
      },
    );
    expect(checkRes.structuredContent).toMatchObject({
      projectDir,
      success: true,
      environment: "esp32s3",
    });

    const testRes = await client.callTool({
      name: "pio_test",
      arguments: {
        projectDir,
        environment: "native",
        filter: "test_sensor*",
        ignore: "test_legacy*",
        compileOnly: true,
        withoutBuilding: false,
        withoutUploading: true,
        port: "/dev/cu.usbmodem101",
        verbose: true,
      },
    });
    expect(testRes.isError).toBeUndefined();
    expect(testRes.structuredContent).toMatchObject({
      widget: "pipeline",
      operation: "test",
    });
    expect(hoistedMocks.runTests).toHaveBeenCalledWith(
      projectDir,
      "native",
      undefined,
      true,
      {
        filter: "test_sensor*",
        ignore: "test_legacy*",
        withoutUploading: true,
        withoutBuilding: false,
        uploadPort: "/dev/cu.usbmodem101",
        verbose: true,
      },
    );

    hoistedMocks.runTests.mockResolvedValueOnce({
      status: "running",
      taskId: "test-task-99",
      environment: "esp32s3",
    });
    const bgTestRes = await client.callTool({
      name: "pio_test",
      arguments: { projectDir, background: true },
    });
    expect(bgTestRes.isError).toBeUndefined();
    expect(bgTestRes.structuredContent).toMatchObject({
      widget: "pipeline",
      operation: "test",
    });
    expect((bgTestRes.content[0] as { text: string }).text).toContain(
      "test-task-99",
    );
  });

  it("redacts secrets in outputs and thrown errors across new PR-03 tools", async () => {
    hoistedMocks.checkProject.mockResolvedValue({
      success: false,
      environment: "esp32s3",
      output: "Check failed with OPENAI_API_KEY=sk-live-secret123",
    });
    const checkRes = await client.callTool({
      name: "pio_check",
      arguments: { projectDir, jsonOutput: false },
    });
    expect(checkRes.isError).toBeUndefined();
    const checkSc = checkRes.structuredContent as { output: string };
    expect(checkSc.output).toContain("[REDACTED_SECRET]");
    expect(checkSc.output).not.toContain("sk-live-secret123");

    hoistedMocks.installLibrary.mockRejectedValue(
      new Error("Auth failed for token=ghp_supersecrettoken999"),
    );
    const pkgErrRes = await client.callTool({
      name: "pio_manage_packages",
      arguments: {
        action: "install",
        projectDir,
        library: "PrivateLib",
      },
    });
    expect(pkgErrRes.isError).toBe(true);
    const errText = (pkgErrRes.content[0] as { text: string }).text;
    expect(errText).toContain("[REDACTED_SECRET]");
    expect(errText).not.toContain("ghp_supersecrettoken999");
  });
});
