import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  executeWithSpooling: vi.fn(),
  buildProject: vi.fn(),
  getFirstDevice: vi.fn(),
  findDeviceByPort: vi.fn(),
  waitForDeviceByHwid: vi.fn(),
  listDevicesCore: vi.fn(),
  stopMonitor: vi.fn().mockResolvedValue(undefined),
  startMonitor: vi.fn().mockResolvedValue({ success: true }),
  actualExecuteEspDirectUpload: undefined as
    | ((
        ...args: unknown[]
      ) => Promise<{
        exitCode: number;
        finalOutput: string;
        fullLogPath: string;
        effectivePort: string;
        attempts: number;
      }>)
    | undefined,
}));

vi.mock("../src/utils/spooler.js", () => ({
  executeWithSpooling: mocks.executeWithSpooling,
  rotateSpoolerStreams: (type: string, projectDir: string) => {
    const logsDir = path.join(projectDir, ".pio", "mcp-logs");
    fs.mkdirSync(logsDir, { recursive: true });
    return {
      logFile: path.join(logsDir, `${type}-test.log`),
      latestLog: path.join(logsDir, `latest-${type}.log`),
    };
  },
}));

vi.mock("../src/tools/build.js", () => ({
  buildProject: mocks.buildProject,
}));

vi.mock("../src/tools/devices.js", () => ({
  getFirstDevice: mocks.getFirstDevice,
  findDeviceByPort: mocks.findDeviceByPort,
  waitForDeviceByHwid: mocks.waitForDeviceByHwid,
  listDevices: mocks.listDevicesCore,
}));

vi.mock("../src/tools/monitor.js", () => ({
  stopMonitor: mocks.stopMonitor,
  startMonitor: mocks.startMonitor,
}));

vi.mock("../src/core/esp-direct-upload.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/core/esp-direct-upload.js")>();
  mocks.actualExecuteEspDirectUpload = actual.executeEspDirectUpload as (
    ...args: unknown[]
  ) => Promise<{
    exitCode: number;
    finalOutput: string;
    fullLogPath: string;
    effectivePort: string;
    attempts: number;
  }>;
  return {
    ...actual,
    executeEspDirectUpload: vi.fn(
      (
        ...args: Parameters<typeof actual.executeEspDirectUpload>
      ): ReturnType<typeof actual.executeEspDirectUpload> =>
        actual.executeEspDirectUpload(...args),
    ),
  };
});

import { uploadFirmware } from "../src/tools/upload.js";
import { uploadFirmwareCore } from "../src/core/flash.js";
import {
  executeEspDirectUpload,
  isEspressif32Environment,
  resolveEspDirectUploadPlan,
  waitForBootloopPort,
} from "../src/core/esp-direct-upload.js";
import {
  computeProjectHash,
  lookupBuildCache,
  writeCache,
} from "../src/utils/build-cache.js";
import { portSemaphoreManager } from "../src/utils/semaphore.js";

const tempDirs: string[] = [];
const originalCoreDir = process.env.PLATFORMIO_CORE_DIR;

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

/** Writes a valid 24-byte ESP32 application image header followed by payload bytes. */
function makeEspFirmwareImage(options: {
  chipId: number;
  spiModeByte?: number;
  spiFreqSizeByte?: number;
}): Buffer {
  const buf = Buffer.alloc(64, 0xff);
  buf[0] = 0xe9; // ESP_IMAGE_HEADER_MAGIC
  buf[1] = 0x04; // segment count
  buf[2] = options.spiModeByte ?? 2; // 2 = dio
  buf[3] = options.spiFreqSizeByte ?? 0x0f; // low nibble 0xf = 80m
  buf.writeUInt32LE(0x40374000, 4); // entry addr
  buf[8] = 0xee;
  buf.writeUInt16LE(options.chipId, 12);
  return buf;
}

/** Builds a valid binary ESP-IDF partition table (0x50AA entries + 0xFF terminator). */
function makePartitionsBin(
  entries: Array<{
    name: string;
    type: number;
    subtype: number;
    offset: number;
    size: number;
    flags?: number;
  }>,
): Buffer {
  const records = entries.map((entry) => {
    const rec = Buffer.alloc(32, 0);
    rec.writeUInt16LE(0x50aa, 0);
    rec[2] = entry.type;
    rec[3] = entry.subtype;
    rec.writeUInt32LE(entry.offset, 4);
    rec.writeUInt32LE(entry.size, 8);
    rec.write(entry.name.slice(0, 15), 12, "utf8");
    rec.writeUInt32LE(entry.flags ?? 0, 28);
    return rec;
  });
  const terminator = Buffer.alloc(32, 0xff);
  return Buffer.concat([...records, terminator]);
}

/** Creates a fake PlatformIO core directory with python, esptool.py, and boot_app0.bin. */
function createFakeCoreDir(): string {
  const coreDir = makeTempDir("pio-core-");
  const pythonFile = path.join(
    coreDir,
    "penv",
    ...(process.platform === "win32" ? ["Scripts", "python.exe"] : ["bin", "python"]),
  );
  const esptoolFile = path.join(coreDir, "packages", "tool-esptoolpy", "esptool.py");
  const bootApp0File = path.join(
    coreDir,
    "packages",
    "framework-arduinoespressif32",
    "tools",
    "partitions",
    "boot_app0.bin",
  );
  fs.mkdirSync(path.dirname(pythonFile), { recursive: true });
  fs.mkdirSync(path.dirname(esptoolFile), { recursive: true });
  fs.mkdirSync(path.dirname(bootApp0File), { recursive: true });
  fs.writeFileSync(pythonFile, "#!/usr/bin/env python3\n");
  fs.writeFileSync(esptoolFile, "# fake esptool\n");
  fs.writeFileSync(bootApp0File, Buffer.alloc(8192, 0xff));
  return coreDir;
}

/** Creates a minimal ESP32-S3 PlatformIO workspace with `.pio/build/<env>/` artifacts. */
function createEspProject(
  envName: string,
  options?: {
    platform?: string;
    uploadProtocol?: string;
    uploadSpeed?: string;
    chipId?: number;
    withArtifacts?: boolean;
    withFactoryBin?: boolean;
    withFlasherArgs?: boolean;
  },
): string {
  const projectDir = makeTempDir("pio-esp-proj-");
  fs.mkdirSync(path.join(projectDir, "src"), { recursive: true });
  fs.writeFileSync(path.join(projectDir, "src", "main.cpp"), "void setup() {}\nvoid loop() {}\n");

  const lines = [
    `[env:${envName}]`,
    `platform = ${options?.platform ?? "espressif32"}`,
    `board = arduino_nano_esp32`,
    `framework = arduino`,
  ];
  if (options?.uploadProtocol) {
    lines.push(`upload_protocol = ${options.uploadProtocol}`);
  }
  if (options?.uploadSpeed) {
    lines.push(`upload_speed = ${options.uploadSpeed}`);
  }
  fs.writeFileSync(path.join(projectDir, "platformio.ini"), `${lines.join("\n")}\n`);

  if (options?.withArtifacts !== false) {
    const buildDir = path.join(projectDir, ".pio", "build", envName);
    fs.mkdirSync(buildDir, { recursive: true });
    fs.writeFileSync(
      path.join(buildDir, "firmware.bin"),
      makeEspFirmwareImage({ chipId: options?.chipId ?? 0x0009 }),
    );
    fs.writeFileSync(path.join(buildDir, "bootloader.bin"), Buffer.alloc(4096, 0x11));
    fs.writeFileSync(
      path.join(buildDir, "partitions.bin"),
      makePartitionsBin([
        { name: "nvs", type: 1, subtype: 2, offset: 0x9000, size: 0x5000 },
        { name: "otadata", type: 1, subtype: 0, offset: 0xe000, size: 0x2000 },
        { name: "app0", type: 0, subtype: 0x10, offset: 0x10000, size: 0x140000 },
      ]),
    );
    if (options?.withFactoryBin) {
      fs.writeFileSync(
        path.join(buildDir, "firmware.factory.bin"),
        Buffer.alloc(65536, 0xff),
      );
    }
    if (options?.withFlasherArgs) {
      fs.writeFileSync(
        path.join(buildDir, "flasher_args.json"),
        JSON.stringify({
          extra_esptool_args: {
            before: "default_reset",
            after: "hard_reset",
          },
          flash_settings: {
            flash_mode: "dio",
            flash_freq: "80m",
            flash_size: "detect",
          },
          bootloader: { offset: "0x0", file: "bootloader/bootloader.bin" },
          "partition-table": { offset: "0x8000", file: "partition_table/partition-table.bin" },
          app: { offset: "0x10000", file: "esp32-app-foundation.bin" },
        }),
      );
    }
  }

  return projectDir;
}

describe("esp-direct-upload and bootloop fast-catch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.PLATFORMIO_CORE_DIR = createFakeCoreDir();
    mocks.stopMonitor.mockResolvedValue(undefined);
    mocks.startMonitor.mockResolvedValue({ success: true });
    mocks.listDevicesCore.mockResolvedValue([
      {
        port: "/dev/cu.usbmodem101",
        description: "USB JTAG/serial debug unit",
        hwid: "USB VID:PID=303A:1001 SER=S3FAST",
      },
    ]);
    mocks.findDeviceByPort.mockResolvedValue({
      port: "/dev/cu.usbmodem101",
      description: "USB JTAG/serial debug unit",
      hwid: "USB VID:PID=303A:1001 SER=S3FAST",
    });
    vi.mocked(executeEspDirectUpload).mockImplementation(
      (
        ...args: Parameters<typeof executeEspDirectUpload>
      ): ReturnType<typeof executeEspDirectUpload> => {
        if (!mocks.actualExecuteEspDirectUpload) {
          throw new Error("actual executeEspDirectUpload missing");
        }
        return mocks.actualExecuteEspDirectUpload(
          ...args,
        ) as ReturnType<typeof executeEspDirectUpload>;
      },
    );
  });

  afterEach(() => {
    if (originalCoreDir === undefined) {
      delete process.env.PLATFORMIO_CORE_DIR;
    } else {
      process.env.PLATFORMIO_CORE_DIR = originalCoreDir;
    }
    for (const testPort of ["/dev/cu.usbmodem101", "/dev/cu.usbmodem102"]) {
      try {
        portSemaphoreManager.releasePort(testPort);
      } catch {
        // Ignore unclaimed port
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  // Scenario 1: Direct plan resolution (sparse segments vs appOnly, NVS safety, flasher_args paths)
  it("resolves sparse NVS-safe segments without firmware.factory.bin and respects appOnly/beforeReset", () => {
    const coreDir = process.env.PLATFORMIO_CORE_DIR!;
    const projectDir = createEspProject("esp32s3nano", {
      withArtifacts: true,
      withFactoryBin: true,
      withFlasherArgs: true,
      uploadSpeed: "921600",
    });

    expect(isEspressif32Environment(projectDir, "esp32s3nano")).toBe(true);

    const fullPlan = resolveEspDirectUploadPlan({
      projectDir,
      environment: "esp32s3nano",
      coreDir,
    });
    expect(fullPlan).not.toBeNull();
    expect(fullPlan!.chip).toBe("esp32s3");
    expect(fullPlan!.flashMode).toBe("dio");
    expect(fullPlan!.flashFreq).toBe("80m");
    expect(fullPlan!.baud).toBe("921600");
    expect(fullPlan!.beforeReset).toBe("default-reset");
    expect(fullPlan!.afterReset).toBe("hard-reset");
    expect(fullPlan!.segments.map((s) => [s.offset, path.basename(s.filePath)])).toEqual([
      ["0x0", "bootloader.bin"],
      ["0x8000", "partitions.bin"],
      ["0xe000", "boot_app0.bin"],
      ["0x10000", "firmware.bin"],
    ]);

    const appOnlyPlan = resolveEspDirectUploadPlan({
      projectDir,
      environment: "esp32s3nano",
      appOnly: true,
      beforeReset: "usb_reset",
      coreDir,
    });
    expect(appOnlyPlan).not.toBeNull();
    expect(appOnlyPlan!.beforeReset).toBe("usb-reset");
    expect(appOnlyPlan!.segments.map((s) => [s.offset, path.basename(s.filePath)])).toEqual([
      ["0x10000", "firmware.bin"],
    ]);

    // Classic ESP32 without flasher_args.json uses 0x1000 bootloader offset
    const esp32Project = createEspProject("esp32dev", {
      chipId: 0x0000,
      withArtifacts: true,
      withFlasherArgs: false,
    });
    const esp32Plan = resolveEspDirectUploadPlan({
      projectDir: esp32Project,
      environment: "esp32dev",
      coreDir,
    });
    expect(esp32Plan).not.toBeNull();
    expect(esp32Plan!.chip).toBe("esp32");
    expect(esp32Plan!.segments[0]).toMatchObject({
      offset: "0x1000",
      label: "bootloader",
    });

    // OTA environments must not use serial esptool direct plan
    const otaProject = createEspProject("esp32ota", {
      uploadProtocol: "espota",
      withArtifacts: true,
    });
    expect(isEspressif32Environment(otaProject, "esp32ota")).toBe(false);
    expect(
      resolveEspDirectUploadPlan({
        projectDir: otaProject,
        environment: "esp32ota",
        coreDir,
      }),
    ).toBeNull();
  });

  // Scenario 2: Warm cache hit in uploadFirmware skips SCons and findDeviceByPort
  it("bypasses SCons and pio run completely on warm build cache hits for espressif32", async () => {
    const projectDir = createEspProject("esp32s3nano", { withArtifacts: true });
    const inputsHash = computeProjectHash(projectDir, "esp32s3nano");
    writeCache(projectDir, {
      inputsHash,
      environment: "esp32s3nano",
      builtAtMs: Date.now(),
      firmwarePath: path.join(projectDir, ".pio", "build", "esp32s3nano", "firmware.bin"),
    });

    vi.mocked(executeEspDirectUpload).mockImplementationOnce(async (plan, opts) => {
      try {
        return {
          exitCode: 0,
          finalOutput: "Hard resetting via RTS pin...",
          fullLogPath: path.join(projectDir, ".pio", "mcp-logs", "upload.log"),
          effectivePort: opts.port,
          attempts: 1,
        };
      } finally {
        portSemaphoreManager.releasePort(opts.port);
      }
    });

    const result = await uploadFirmware(
      projectDir,
      "/dev/cu.usbmodem101",
      "esp32s3nano",
    );

    expect(result.success).toBe(true);
    expect(result.port).toBe("/dev/cu.usbmodem101");
    expect(mocks.buildProject).not.toHaveBeenCalled();
    expect(mocks.executeWithSpooling).not.toHaveBeenCalled();
    expect(mocks.findDeviceByPort).not.toHaveBeenCalled();
    expect(executeEspDirectUpload).toHaveBeenCalledTimes(1);
    const [calledPlan, calledOptions] = vi.mocked(executeEspDirectUpload).mock.calls[0];
    expect(calledPlan.chip).toBe("esp32s3");
    expect(calledOptions.port).toBe("/dev/cu.usbmodem101");
  });

  // Scenario 3: Cold cache on espressif32 builds once via buildProject and then flashes directly
  it("runs buildProject once on cold cache and flashes directly via esptool without running SCons twice", async () => {
    const projectDir = createEspProject("esp32s3nano", { withArtifacts: false });

    mocks.buildProject.mockImplementationOnce(async () => {
      const buildDir = path.join(projectDir, ".pio", "build", "esp32s3nano");
      fs.mkdirSync(buildDir, { recursive: true });
      fs.writeFileSync(
        path.join(buildDir, "firmware.bin"),
        makeEspFirmwareImage({ chipId: 0x0009 }),
      );
      fs.writeFileSync(path.join(buildDir, "bootloader.bin"), Buffer.alloc(4096, 0x11));
      fs.writeFileSync(
        path.join(buildDir, "partitions.bin"),
        makePartitionsBin([
          { name: "app0", type: 0, subtype: 0x10, offset: 0x10000, size: 0x140000 },
        ]),
      );
      return {
        success: true,
        cacheHit: false,
        environment: "esp32s3nano",
      };
    });

    vi.mocked(executeEspDirectUpload).mockImplementationOnce(async (_plan, opts) => {
      try {
        return {
          exitCode: 0,
          finalOutput: "Hash of data verified.\nHard resetting via RTS pin...",
          fullLogPath: path.join(projectDir, ".pio", "mcp-logs", "upload.log"),
          effectivePort: opts.port,
          attempts: 1,
        };
      } finally {
        portSemaphoreManager.releasePort(opts.port);
      }
    });

    const result = await uploadFirmware(
      projectDir,
      "/dev/cu.usbmodem101",
      "esp32s3nano",
    );

    expect(result.success).toBe(true);
    expect(mocks.buildProject).toHaveBeenCalledTimes(1);
    expect(mocks.executeWithSpooling).not.toHaveBeenCalled();
    expect(executeEspDirectUpload).toHaveBeenCalledTimes(1);

    // Cold build failure short-circuits before flashing
    const brokenProject = createEspProject("esp32s3nano", { withArtifacts: false });
    mocks.buildProject.mockResolvedValueOnce({
      success: false,
      cacheHit: false,
      environment: "esp32s3nano",
      errors: ["src/main.cpp:1:1: error: expected ';'"],
      output: "compile failed",
    });
    const failed = await uploadFirmware(
      brokenProject,
      "/dev/cu.usbmodem101",
      "esp32s3nano",
    );
    expect(failed.success).toBe(false);
    expect(failed.errors).toEqual(["src/main.cpp:1:1: error: expected ';'"]);
    expect(executeEspDirectUpload).toHaveBeenCalledTimes(1);
  });

  // Scenario 4: noBuild flag behavior (throws when artifacts absent, skips build/cache when present)
  it("enforces noBuild: throws ARTIFACTS_NOT_FOUND when missing and flashes stale cache when present", async () => {
    const emptyProject = createEspProject("esp32s3nano", { withArtifacts: false });
    await expect(
      uploadFirmware(
        emptyProject,
        "/dev/cu.usbmodem101",
        "esp32s3nano",
        undefined,
        undefined,
        undefined,
        undefined,
        { noBuild: true },
      ),
    ).rejects.toMatchObject({ code: "ARTIFACTS_NOT_FOUND" });
    expect(mocks.buildProject).not.toHaveBeenCalled();
    expect(mocks.executeWithSpooling).not.toHaveBeenCalled();

    const dirtyProject = createEspProject("esp32s3nano", { withArtifacts: true });
    // Modify source with NO matching build cache entry — noBuild must ignore cache staleness
    fs.writeFileSync(path.join(dirtyProject, "src", "main.cpp"), "void setup() { /* edited */ }\n");

    vi.mocked(executeEspDirectUpload).mockImplementationOnce(async (_plan, opts) => {
      try {
        return {
          exitCode: 0,
          finalOutput: "Hard resetting via RTS pin...",
          fullLogPath: path.join(dirtyProject, ".pio", "mcp-logs", "upload.log"),
          effectivePort: opts.port,
          attempts: 1,
        };
      } finally {
        portSemaphoreManager.releasePort(opts.port);
      }
    });

    const result = await uploadFirmware(
      dirtyProject,
      "/dev/cu.usbmodem101",
      "esp32s3nano",
      undefined,
      undefined,
      undefined,
      undefined,
      {
        noBuild: true,
        appOnly: true,
        beforeReset: "no_reset",
        bootloopRetryTimeoutMs: 4000,
      },
    );

    expect(result.success).toBe(true);
    expect(mocks.buildProject).not.toHaveBeenCalled();
    expect(mocks.executeWithSpooling).not.toHaveBeenCalled();
    const [plan, opts] = vi.mocked(executeEspDirectUpload).mock.calls[0];
    expect(plan.segments.map((s) => path.basename(s.filePath))).toEqual(["firmware.bin"]);
    expect(plan.beforeReset).toBe("no-reset");
    expect(opts.bootloopRetryTimeoutMs).toBe(4000);
  });

  // Scenario 5: Bootloop Fast-Catch (waitForBootloopPort, shifted USB suffix, retry loop, resolveWriteTarget)
  it("catches boot-looping native USB ports via 25ms polling, shifted suffix detection, and transient retries", async () => {
    // 5a: waitForBootloopPort waits at 25ms cadence until target appears or unique shifted usbmodem suffix enumerates
    let pollCount = 0;
    const matchedExact = await waitForBootloopPort("/dev/cu.usbmodem101", 500, {
      pollIntervalMs: 25,
      devDir: "/dev",
      readdirSync: () => [],
      statSync: (target) => {
        pollCount++;
        if (target === "/dev/cu.usbmodem101" && pollCount >= 4) {
          return { isCharacterDevice: () => true };
        }
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      },
      sleep: async () => {},
    });
    expect(matchedExact).toBe("/dev/cu.usbmodem101");
    expect(pollCount).toBeGreaterThanOrEqual(4);

    // 5b: shifted /dev/cu.usbmodem suffix fallback when original suffix vanished
    const shifted = await waitForBootloopPort("/dev/cu.usbmodem101", 200, {
      pollIntervalMs: 25,
      devDir: "/dev",
      readdirSync: () => ["cu.usbmodem102", "cu.Bluetooth-Incoming-Port"],
      statSync: (target) => {
        if (target === "/dev/cu.usbmodem102") {
          return { isCharacterDevice: () => true };
        }
        throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      },
      sleep: async () => {},
    });
    expect(shifted).toBe("/dev/cu.usbmodem102");

    // 5c: Real executeEspDirectUpload catches transient connect error and retries on shifted port
    const projectDir = createEspProject("esp32s3nano", { withArtifacts: true });
    const plan = resolveEspDirectUploadPlan({
      projectDir,
      environment: "esp32s3nano",
      coreDir: process.env.PLATFORMIO_CORE_DIR!,
    })!;

    const spawnedArgs: string[][] = [];
    let attemptIndex = 0;
    const waitPort = vi
      .fn()
      .mockResolvedValueOnce("/dev/cu.usbmodem101")
      .mockResolvedValueOnce("/dev/cu.usbmodem102");
    const releaseCustody = vi.fn();
    const acquireCustody = vi.fn(() => ({
      prepareSpawn: vi.fn().mockResolvedValue(undefined),
      releaseAfterExit: releaseCustody,
    }));

    const spawnProcess = ((_cmd: string, args: readonly string[]) => {
      spawnedArgs.push([...args]);
      attemptIndex++;
      const proc = new EventEmitter() as unknown as ChildProcess & {
        stdout: EventEmitter;
        stderr: EventEmitter;
        exitCode: number | null;
        signalCode: NodeJS.Signals | null;
      };
      proc.stdout = new EventEmitter();
      proc.stderr = new EventEmitter();
      proc.exitCode = null;
      proc.signalCode = null;
      proc.kill = vi.fn(() => true);

      queueMicrotask(() => {
        if (attemptIndex === 1) {
          proc.stderr.emit(
            "data",
            Buffer.from("A fatal error occurred: Failed to connect to ESP32-S3: No serial data received.\n"),
          );
          proc.exitCode = 2;
          proc.emit("close", 2, null);
        } else {
          proc.stdout.emit(
            "data",
            Buffer.from("Wrote 512000 bytes\nHard resetting via RTS pin...\n"),
          );
          proc.exitCode = 0;
          proc.emit("close", 0, null);
        }
      });
      return proc as unknown as ChildProcess;
    }) as unknown as typeof import("node:child_process").spawn;

    portSemaphoreManager.claimPort("/dev/cu.usbmodem101", "Test Upload");
    const execResult = await executeEspDirectUpload(plan, {
      projectDir,
      environment: "esp32s3nano",
      port: "/dev/cu.usbmodem101",
      bootloopRetryTimeoutMs: 5000,
      waitPort,
      acquireCustody,
      spawnProcess,
      sleep: async () => {},
    });

    expect(execResult.exitCode).toBe(0);
    expect(execResult.attempts).toBe(2);
    expect(execResult.effectivePort).toBe("/dev/cu.usbmodem102");
    expect(waitPort).toHaveBeenCalledTimes(2);
    expect(releaseCustody).toHaveBeenCalledTimes(2);
    expect(spawnedArgs[0]).toContain("write-flash");
    expect(spawnedArgs[0]).toContain("--connect-attempts");
    expect(spawnedArgs[0][spawnedArgs[0].indexOf("--connect-attempts") + 1]).toBe("3");
    expect(spawnedArgs[1]).toContain("/dev/cu.usbmodem102");

    // 5d: uploadFirmwareCore tolerates empty listDevicesCore during bootloop when bootloopRetryTimeoutMs > 0
    mocks.listDevicesCore.mockResolvedValue([]);
    await expect(
      uploadFirmwareCore({
        projectDir,
        port: "/dev/cu.usbmodem101",
        environment: "esp32s3nano",
      }),
    ).rejects.toMatchObject({ code: "TARGET_UNAVAILABLE" });

    vi.mocked(executeEspDirectUpload).mockImplementationOnce(async (plan, opts) => {
      try {
        return {
          exitCode: 0,
          finalOutput: "Hard resetting via RTS pin...",
          fullLogPath: path.join(projectDir, ".pio", "mcp-logs", "upload.log"),
          effectivePort: opts.port,
          attempts: 1,
        };
      } finally {
        portSemaphoreManager.releasePort(opts.port);
      }
    });
    const coreRes = await uploadFirmwareCore({
      projectDir,
      port: "/dev/cu.usbmodem101",
      environment: "esp32s3nano",
      noBuild: true,
      bootloopRetryTimeoutMs: 5000,
    });
    expect(coreRes.success).toBe(true);
    expect(executeEspDirectUpload).toHaveBeenCalledTimes(2);
  });

  // Scenario 6: Multi-environment cache persistence & "default" cache fallback
  it("retains per-environment build caches without evicting prior environments and reuses default cache hits", () => {
    const projectDir = createEspProject("esp32s3nano", { withArtifacts: true });
    // Add a second environment in platformio.ini and .pio/build/esp32dev/
    fs.appendFileSync(
      path.join(projectDir, "platformio.ini"),
      "\n[env:esp32dev]\nplatform = espressif32\nboard = esp32dev\nframework = arduino\n",
    );
    const secondBuildDir = path.join(projectDir, ".pio", "build", "esp32dev");
    fs.mkdirSync(secondBuildDir, { recursive: true });
    const binS3 = path.join(projectDir, ".pio", "build", "esp32s3nano", "firmware.bin");
    const binDev = path.join(secondBuildDir, "firmware.bin");
    fs.writeFileSync(binDev, makeEspFirmwareImage({ chipId: 0x0000 }));

    writeCache(projectDir, {
      inputsHash: computeProjectHash(projectDir, "esp32s3nano"),
      environment: "esp32s3nano",
      builtAtMs: Date.now(),
      firmwarePath: binS3,
    });
    writeCache(projectDir, {
      inputsHash: computeProjectHash(projectDir, "esp32dev"),
      environment: "esp32dev",
      builtAtMs: Date.now(),
      firmwarePath: binDev,
    });

    expect(lookupBuildCache(projectDir, "esp32s3nano").hit).toBe(true);
    expect(lookupBuildCache(projectDir, "esp32dev").hit).toBe(true);

    // Building without --environment writes "default"; lookup for "esp32s3nano" can reuse it
    writeCache(projectDir, {
      inputsHash: computeProjectHash(projectDir, "default"),
      environment: "default",
      builtAtMs: Date.now(),
    });
    const fallbackLookup = lookupBuildCache(projectDir, "esp32s3nano");
    expect(fallbackLookup.hit).toBe(true);
    if (fallbackLookup.hit) {
      expect(fallbackLookup.entry.environment).toBe("esp32s3nano");
      expect(fallbackLookup.entry.firmwarePath).toBe(binS3);
    }
  });
});
