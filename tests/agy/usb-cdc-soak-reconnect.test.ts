/**
 * Antigravity PR-14 Safe POSIX EOF Serial Transport, Mid-Soak USB-CDC autoReconnect,
 * and pio_flash Session Handoff Unit & Integration Tests
 * Strictly Node-only Vitest suite validating:
 * - safePosixSerialRead iterative 0-byte EOF disconnect, 50+ EAGAIN stack-safe loop,
 *   disconnect errno classification, and closed-port canceled semantics
 * - wrapSafeSerialBinding & createAgySerialTransport platform hupcl defaults, zero set()
 *   control-line toggles, and @serialport/stream end-to-end 0-byte EOF closure
 * - AgySerialService mid-soak WDT reset + macOS /dev/cu.usbmodem101 -> 102 drift
 *   matched by unique VID:PID + serialNumber, single spool log & monotonic cursor continuity,
 *   SERIAL_RECONNECTING write guard, safety rejections, upload lock yielding, cancellation,
 *   fast/slow backoff timeout, and pio_flash pre-upload session handoff
 */

import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SerialPortStream } from "@serialport/stream";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoistedMocks = vi.hoisted(() => ({
  uploadFirmwareCore: vi.fn(),
  uploadFilesystem: vi.fn(),
  executeOtaUpload: vi.fn(),
  agentFlashMonitorVerify: vi.fn(),
}));

vi.mock("../../src/core/flash.js", () => ({
  uploadFirmwareCore: hoistedMocks.uploadFirmwareCore,
}));

vi.mock("../../src/tools/upload.js", () => ({
  uploadFilesystem: hoistedMocks.uploadFilesystem,
}));

vi.mock("../../src/tools/ota.js", () => ({
  executeOtaUpload: hoistedMocks.executeOtaUpload,
}));

vi.mock("../../src/tools/agent.js", () => ({
  agentFlashMonitorVerify: hoistedMocks.agentFlashMonitorVerify,
}));

import { portalEvents } from "../../src/api/events.js";
import { AgySerialService } from "../../src/agy/state/serial-service.js";
import {
  createAgySerialTransport,
  safePosixSerialRead,
  wrapSafeSerialBinding,
  type FsReadFn,
  type PosixPollerLike,
  type SafePosixPortBindingLike,
  type SerialBindingLike,
  type SerialOpenOptionsLike,
  type SerialPortConstructorOptionsLike,
} from "../../src/agy/state/serial-transport.js";
import { registerFlashTool } from "../../src/agy/tools/flash.js";
import type { SerialDiscoveryRecord } from "../../src/core/devices/serial-discovery-binding.js";
import { DeviceLeaseStore } from "../../src/core/devices/device-lease.js";
import { resolveSerialEndpoint } from "../../src/core/devices/serial-endpoint.js";
import {
  disablePolicyBypassMode,
  enablePolicyBypassMode,
} from "../../src/core/policy/bypass.js";
import {
  DirectSerialTransport,
  type SerialPortHandle,
} from "../../src/core/serial/serial-transport.js";
import { PolicySerialSessionService } from "../../src/core/serial/session-policy.js";
import { hardwareLockManager } from "../../src/utils/lock-manager.js";
import { portSemaphoreManager } from "../../src/utils/semaphore.js";

class MockPoller extends EventEmitter implements PosixPollerLike {
  override once(
    event: "readable",
    callback: (err?: Error | null) => void,
  ): this {
    return super.once(event, callback);
  }
}

class FakeUsbCdcPortHandle extends EventEmitter implements SerialPortHandle {
  isOpen = false;
  opening = false;
  closing = false;
  readonly path: string;
  readonly writtenChunks: Buffer[] = [];
  private readonly initialData?: string;

  constructor(portPath: string, initialData?: string) {
    super();
    this.path = portPath;
    this.initialData = initialData;
  }

  open(callback: (error: Error | null) => void): void {
    this.isOpen = true;
    queueMicrotask(() => {
      callback(null);
      if (this.initialData) {
        queueMicrotask(() => this.emitIncoming(this.initialData!));
      }
    });
  }

  close(callback: (error: Error | null) => void): void {
    this.isOpen = false;
    queueMicrotask(() => {
      this.emit("close");
      callback(null);
    });
  }

  write(bytes: Buffer, callback: (error?: Error | null) => void): boolean {
    this.writtenChunks.push(Buffer.from(bytes));
    queueMicrotask(() => callback(null));
    return true;
  }

  drain(callback: (error?: Error | null) => void): void {
    queueMicrotask(() => callback(null));
  }

  emitIncoming(text: string): void {
    this.emit("data", Buffer.from(text, "utf8"));
  }

  simulateUsbDisconnect(): void {
    this.isOpen = false;
    this.emit("close");
  }
}

function createSoakReconnectHarness(options?: {
  leaseRoot?: string;
  initialDevices?: SerialDiscoveryRecord[];
  reconnectFastPollMs?: number;
  reconnectSlowPollMs?: number;
  reconnectFastWindowMs?: number;
  reconnectTimeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  isUploadLocked?: (projectDir: string, port: string) => boolean;
}) {
  const rawLeaseRoot =
    options?.leaseRoot ??
    fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "pio-agy-pr14-leases-"));
  fs.mkdirSync(rawLeaseRoot, { recursive: true, mode: 0o700 });
  const leaseRoot = fs.realpathSync(rawLeaseRoot);
  fs.chmodSync(leaseRoot, 0o700);
  let devices: SerialDiscoveryRecord[] = options?.initialDevices ?? [
    {
      path: "/dev/cu.usbmodem101",
      vendorId: "303A",
      productId: "1001",
      serialNumber: "SER101",
    },
  ];
  const handles: FakeUsbCdcPortHandle[] = [];
  const nextOpenData: string[] = [];
  const deviceNumbers = new Map<string, bigint>([
    ["/dev/cu.usbmodem101", 101n],
    ["/dev/tty.usbmodem101", 101n],
    ["/dev/cu.usbmodem102", 102n],
    ["/dev/tty.usbmodem102", 102n],
    ["/dev/cu.usbmodem103", 103n],
  ]);

  const policyService = new PolicySerialSessionService({
    leases: new DeviceLeaseStore({ root: leaseRoot }),
    discoveryLoad: async () => ({
      list: async () => devices.map((rec) => ({ ...rec })),
    }),
    resolveEndpoint: (targetPort) =>
      resolveSerialEndpoint(targetPort, {
        platform: "darwin",
        realpath: (p) => p,
        stat: (p) => {
          const normalized = p.replace(/^\/dev\/tty\./u, "/dev/cu.");
          const present = devices.some(
            (rec) => rec.path.replace(/^\/dev\/tty\./u, "/dev/cu.") === normalized,
          );
          if (!present) {
            throw Object.assign(new Error(`ENOENT: ${p}`), { code: "ENOENT" });
          }
          return {
            characterDevice: true,
            deviceNumber: deviceNumbers.get(p) ?? 999n,
          };
        },
      }),
    transport: async (transportOpts, onData) => {
      const handle = new FakeUsbCdcPortHandle(
        transportOpts.path,
        nextOpenData.shift(),
      );
      handles.push(handle);
      return new DirectSerialTransport(handle, transportOpts, onData);
    },
  });

  const agySerial = new AgySerialService({
    service: policyService,
    spoolIntervalMs: 15,
    reconnectFastPollMs: options?.reconnectFastPollMs ?? 15,
    reconnectSlowPollMs: options?.reconnectSlowPollMs ?? 30,
    reconnectFastWindowMs: options?.reconnectFastWindowMs ?? 500,
    reconnectTimeoutMs: options?.reconnectTimeoutMs ?? 2000,
    ...(options?.sleep ? { sleep: options.sleep } : {}),
    ...(options?.isUploadLocked
      ? { isUploadLocked: options.isUploadLocked }
      : {}),
  });

  return {
    policyService,
    agySerial,
    handles,
    latestHandle: () => handles[handles.length - 1],
    setDevices: (next: SerialDiscoveryRecord[]) => {
      devices = next;
    },
    getDevices: () => devices,
    queueNextOpenData: (text: string) => {
      nextOpenData.push(text);
    },
  };
}

async function waitForCondition(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Condition did not become true within ${timeoutMs}ms`);
}

describe("PR-14 safe POSIX EOF serial transport (src/agy/state/serial-transport.ts)", () => {
  it("converts 0-byte POSIX fsRead EOF into immediate EIO disconnect=true without recursion", async () => {
    const poller = new MockPoller();
    const portBinding: SafePosixPortBindingLike = {
      isOpen: true,
      fd: 17,
      poller,
      read: vi.fn(),
    };
    const fsRead = vi.fn<FsReadFn>(async (_fd, buf) => ({
      bytesRead: 0,
      buffer: buf,
    }));

    const targetBuf = Buffer.alloc(128);
    await expect(
      safePosixSerialRead(portBinding, targetBuf, 0, 128, fsRead),
    ).rejects.toMatchObject({
      message: "Serial device disconnected (EOF)",
      code: "EIO",
      disconnect: true,
    });
    expect(fsRead).toHaveBeenCalledTimes(1);
  });

  it("handles 75+ consecutive EAGAIN/EWOULDBLOCK/EINTR wakeups iteratively via poller.once('readable')", async () => {
    const poller = new MockPoller();
    const portBinding: SafePosixPortBindingLike = {
      isOpen: true,
      fd: 21,
      poller,
      read: vi.fn(),
    };

    const retryCodes = ["EAGAIN", "EWOULDBLOCK", "EINTR"] as const;
    let callCount = 0;
    const fsRead = vi.fn<FsReadFn>(async (_fd, buf, offset) => {
      callCount += 1;
      if (callCount <= 75) {
        const code = retryCodes[(callCount - 1) % retryCodes.length];
        setImmediate(() => {
          poller.emit("readable", null);
        });
        throw Object.assign(new Error(`Resource temporarily unavailable (${code})`), {
          code,
        });
      }
      const payload = Buffer.from("SOAK_OK\n", "utf8");
      payload.copy(buf, offset);
      return { bytesRead: payload.length, buffer: buf };
    });

    const targetBuf = Buffer.alloc(64);
    const result = await safePosixSerialRead(
      portBinding,
      targetBuf,
      4,
      32,
      fsRead,
    );
    expect(fsRead).toHaveBeenCalledTimes(76);
    expect(result.bytesRead).toBe(8);
    expect(
      result.buffer.subarray(4, 4 + result.bytesRead).toString("utf8"),
    ).toBe("SOAK_OK\n");
  });

  it("marks POSIX disconnect errnos with disconnect=true and closed ports with canceled=true", async () => {
    const disconnectCases: Array<{ code?: string; errno?: number }> = [
      { code: "EIO" },
      { code: "ENXIO" },
      { code: "EBADF" },
      { code: "ENODEV" },
      { code: "UNKNOWN" },
      { errno: -1 },
    ];

    for (const errShape of disconnectCases) {
      const portBinding: SafePosixPortBindingLike = {
        isOpen: true,
        fd: 9,
        poller: new MockPoller(),
        read: vi.fn(),
      };
      const fsRead: FsReadFn = async () => {
        throw Object.assign(new Error("device error"), errShape);
      };
      await expect(
        safePosixSerialRead(portBinding, Buffer.alloc(32), 0, 32, fsRead),
      ).rejects.toMatchObject({
        ...errShape,
        disconnect: true,
      });
    }

    // Closed before read -> canceled: true.
    await expect(
      safePosixSerialRead(
        { isOpen: false, fd: null, poller: new MockPoller(), read: vi.fn() },
        Buffer.alloc(32),
        0,
        32,
      ),
    ).rejects.toMatchObject({
      message: "Port is not open",
      canceled: true,
    });

    // Closed mid-read when EBADF arrives -> canceled: true (not disconnect).
    const midCloseBinding: SafePosixPortBindingLike = {
      isOpen: true,
      fd: 11,
      poller: new MockPoller(),
      read: vi.fn(),
    };
    const midCloseRead: FsReadFn = async () => {
      midCloseBinding.isOpen = false;
      midCloseBinding.fd = null;
      throw Object.assign(new Error("bad fd"), { code: "EBADF" });
    };
    await expect(
      safePosixSerialRead(midCloseBinding, Buffer.alloc(32), 0, 32, midCloseRead),
    ).rejects.toMatchObject({
      code: "EBADF",
      canceled: true,
    });

    // Closed right as EAGAIN arrives -> canceled: true.
    const eagainCloseBinding: SafePosixPortBindingLike = {
      isOpen: true,
      fd: 12,
      poller: new MockPoller(),
      read: vi.fn(),
    };
    await expect(
      safePosixSerialRead(
        eagainCloseBinding,
        Buffer.alloc(32),
        0,
        32,
        async () => {
          eagainCloseBinding.isOpen = false;
          throw Object.assign(new Error("again"), { code: "EAGAIN" });
        },
      ),
    ).rejects.toMatchObject({
      canceled: true,
    });

    // Argument validation checks.
    const openBinding: SafePosixPortBindingLike = {
      isOpen: true,
      fd: 5,
      poller: new MockPoller(),
      read: vi.fn(),
    };
    await expect(
      safePosixSerialRead(
        openBinding,
        "not-a-buffer" as unknown as Buffer,
        0,
        10,
      ),
    ).rejects.toThrow(TypeError);
    await expect(
      safePosixSerialRead(openBinding, Buffer.alloc(8), 4, 8),
    ).rejects.toThrow(RangeError);
  });

  it("enforces platform hupcl defaults, wraps POSIX read only when fd+poller exist, and never calls set()", async () => {
    const setSpy = vi.fn(async () => {});
    const originalWinRead = vi.fn(async (buf: Buffer) => ({
      bytesRead: 1,
      buffer: buf,
    }));
    const recordedOpenOptions: SerialOpenOptionsLike[] = [];

    const createMockBinding = (withPoller: boolean): SerialBindingLike => ({
      list: vi.fn(async () => [{ path: "/dev/cu.usbmodem101" }]),
      open: vi.fn(async (opts: SerialOpenOptionsLike) => {
        recordedOpenOptions.push(opts);
        return {
          isOpen: true,
          fd: withPoller ? 33 : undefined,
          poller: withPoller ? new MockPoller() : undefined,
          read: originalWinRead,
          set: setSpy,
          close: async () => {},
        };
      }),
    });

    // Darwin: hupcl forced to false, read overridden, set() called 0 times.
    const darwinBinding = wrapSafeSerialBinding(
      createMockBinding(true),
      "darwin",
      async (_fd, buf) => ({ bytesRead: 0, buffer: buf }),
    );
    expect(await darwinBinding.list()).toEqual([{ path: "/dev/cu.usbmodem101" }]);
    const darwinPort = await darwinBinding.open({
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
    });
    expect(recordedOpenOptions[0]?.hupcl).toBe(false);
    expect(darwinPort.read).not.toBe(originalWinRead);
    await expect(
      darwinPort.read(Buffer.alloc(16), 0, 16),
    ).rejects.toMatchObject({
      code: "EIO",
      disconnect: true,
    });

    // Linux: hupcl forced to false, read overridden.
    const linuxBinding = wrapSafeSerialBinding(
      createMockBinding(true),
      "linux",
      async (_fd, buf) => ({ bytesRead: 2, buffer: buf }),
    );
    const linuxPort = await linuxBinding.open({
      path: "/dev/ttyACM0",
      baudRate: 115200,
    });
    expect(recordedOpenOptions[1]?.hupcl).toBe(false);
    expect(linuxPort.read).not.toBe(originalWinRead);

    // Win32: hupcl defaults to true (preserving TinyUSB DTR=1), read is NOT overridden with POSIX reader.
    const winBinding = wrapSafeSerialBinding(createMockBinding(false), "win32");
    const winPort = await winBinding.open({
      path: "COM5",
      baudRate: 115200,
    });
    expect(recordedOpenOptions[2]?.hupcl).toBe(true);
    expect(winPort.read).toBe(originalWinRead);

    // POSIX mock binding without fd/poller preserves mock read intact.
    const mockNoFdBinding = wrapSafeSerialBinding(
      createMockBinding(false),
      "darwin",
    );
    const mockPort = await mockNoFdBinding.open({
      path: "/dev/cu.mock",
      baudRate: 115200,
    });
    expect(mockPort.read).toBe(originalWinRead);
    expect(setSpy).toHaveBeenCalledTimes(0);
  });

  it("integrates createAgySerialTransport with SerialPortStream so 0-byte POSIX EOF closes and disconnects cleanly", async () => {
    const setSpy = vi.fn(async () => {});
    const poller = new MockPoller();
    let readStep = 0;

    const fsRead = vi.fn<FsReadFn>(async (_fd, buf, offset) => {
      readStep += 1;
      if (readStep === 1) {
        const chunk = Buffer.from("BOOT_1\n", "utf8");
        chunk.copy(buf, offset);
        return { bytesRead: chunk.length, buffer: buf };
      }
      if (readStep === 2) {
        // Trigger EAGAIN once before USB-CDC vanishes with 0-byte EOF.
        setImmediate(() => poller.emit("readable", null));
        throw Object.assign(new Error("EAGAIN"), { code: "EAGAIN" });
      }
      return { bytesRead: 0, buffer: buf };
    });

    const openedOptions: SerialOpenOptionsLike[] = [];
    const rawPosixBinding: SerialBindingLike = {
      list: async () => [],
      async open(opts) {
        openedOptions.push(opts);
        const portObj: SafePosixPortBindingLike = {
          isOpen: true,
          fd: 44,
          poller,
          read: async () => {
            throw new Error("raw read should be replaced on darwin");
          },
          set: setSpy,
          async close() {
            portObj.isOpen = false;
            portObj.fd = null;
          },
        };
        return portObj;
      },
    };

    const constructorCalls: SerialPortConstructorOptionsLike[] = [];
    class FakeSerialPortClass extends SerialPortStream {
      static readonly binding = rawPosixBinding;
      constructor(opts: SerialPortConstructorOptionsLike) {
        constructorCalls.push(opts);
        super({
          ...(opts as unknown as ConstructorParameters<
            typeof SerialPortStream
          >[0]),
          binding: (opts.binding ?? rawPosixBinding) as unknown as ConstructorParameters<
            typeof SerialPortStream
          >[0]["binding"],
        });
      }
    }

    const receivedChunks: Buffer[] = [];
    const transport = await createAgySerialTransport(
      { path: "/dev/cu.usbmodem101", baudRate: 115200 },
      (bytes) => receivedChunks.push(Buffer.from(bytes)),
      {
        platform: "darwin",
        fsRead,
        loadBackend: async () => ({
          SerialPort: FakeSerialPortClass as unknown as Parameters<
            typeof createAgySerialTransport
          >[2] extends { loadBackend?: () => Promise<infer B> }
            ? B extends { SerialPort: infer S }
              ? S
              : never
            : never,
        }),
      },
    );

    expect(constructorCalls).toHaveLength(1);
    expect(constructorCalls[0]).toMatchObject({
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
      autoOpen: false,
      lock: true,
      highWaterMark: 16384,
      hupcl: false,
    });

    await transport.open();
    expect(openedOptions[0]?.hupcl).toBe(false);
    expect(setSpy).toHaveBeenCalledTimes(0);

    const terminalState = await transport.terminated;
    await transport.confirmedClosed;

    expect(terminalState).toBe("disconnected");
    expect(Buffer.concat(receivedChunks).toString("utf8")).toBe("BOOT_1\n");
    expect(fsRead).toHaveBeenCalledTimes(3);
    expect(setSpy).toHaveBeenCalledTimes(0);

    // Also verify Node < 20 guard.
    await expect(
      createAgySerialTransport(
        { path: "/dev/cu.usbmodem101", baudRate: 115200 },
        () => {},
        { nodeVersion: "18.19.0" },
      ),
    ).rejects.toMatchObject({ code: "SERIAL_BACKEND_UNAVAILABLE" });
  });
});

describe("PR-14 AgySerialService mid-soak autoReconnect & pio_flash handoff", () => {
  let tempRoot: string;
  let projectDir: string;

  beforeEach(() => {
    disablePolicyBypassMode();
    enablePolicyBypassMode();
    vi.clearAllMocks();

    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pio-agy-pr14-soak-"));
    projectDir = fs.mkdtempSync(path.join(tempRoot, "soak-fw-"));
    vi.stubEnv("PIO_MCP_DATA_DIR", path.join(tempRoot, "mcp-data"));

    const lock = hardwareLockManager.getLockStatus();
    if (lock.isLocked && lock.sessionId) {
      hardwareLockManager.releaseLock(lock.sessionId);
    }
  });

  afterEach(() => {
    const lock = hardwareLockManager.getLockStatus();
    if (lock.isLocked && lock.sessionId) {
      hardwareLockManager.releaseLock(lock.sessionId);
    }
    disablePolicyBypassMode();
    vi.unstubAllEnvs();
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("reconnects across mid-soak WDT reset and macOS /dev/cu.usbmodem101 -> 102 suffix drift with single sessionId, single spool log, and monotonic cursors", async () => {
    const harness = createSoakReconnectHarness({
      leaseRoot: path.join(tempRoot, "leases-soak-1"),
      reconnectFastPollMs: 15,
      reconnectTimeoutMs: 2000,
    });

    const emittedEvents: Array<{ port: string; data: string; taskId?: string }> = [];
    const onSerialLog = (evt: { port: string; data: string; taskId?: string }) => {
      emittedEvents.push(evt);
    };
    portalEvents.on("serial_log", onSerialLog);

    try {
      const started = await harness.agySerial.startSession({
        projectDir,
        path: "/dev/cu.usbmodem101",
        baudRate: 115200,
      });
      expect(started.state).toBe("open");
      expect(started.autoReconnect).toBe(true);
      expect(started.reconnectCount).toBe(0);

      const handle1 = harness.latestHandle()!;
      handle1.emitIncoming(
        "SOAK_TICK_1\nWIFI_PASSWORD=supersecret_before_reset\nPARTIAL_BEFORE_WDT",
      );
      await harness.agySerial.syncSpoolLog(started.sessionId);

      const preResetRead = await harness.agySerial.readSession(
        started.sessionId,
        { cursor: 0, maxLines: 50 },
      );
      expect(preResetRead.lines).toEqual(["SOAK_TICK_1", "[REDACTED_SECRET]"]);
      expect(preResetRead.partial).toBe("PARTIAL_BEFORE_WDT");
      expect(preResetRead.cursor).toBe(2);

      // Simulate WDT reset: device vanishes from /dev/cu.usbmodem101 completely first.
      harness.setDevices([]);
      handle1.simulateUsbDisconnect();

      // Immediately after disconnect: state is 'reconnecting', writeSession rejects with SERIAL_RECONNECTING,
      // and dead backend session lease is already released.
      await expect(
        harness.agySerial.writeSession(started.sessionId, "status\n"),
      ).rejects.toMatchObject({
        code: "SERIAL_RECONNECTING",
      });
      await expect(
        harness.agySerial.captureMemory(started.sessionId),
      ).rejects.toMatchObject({
        code: "SERIAL_RECONNECTING",
      });
      await expect(
        harness.agySerial.capturePower(started.sessionId),
      ).rejects.toMatchObject({
        code: "SERIAL_RECONNECTING",
      });

      const duringReconnectList = await harness.agySerial.listSessions(
        projectDir,
      );
      expect(duringReconnectList).toHaveLength(1);
      expect(duringReconnectList[0]).toMatchObject({
        sessionId: started.sessionId,
        state: "reconnecting",
        path: "/dev/cu.usbmodem101",
        autoReconnect: true,
        reconnectCount: 0,
      });
      expect(duringReconnectList[0]?.lastDisconnectedAt).toBeTruthy();

      // Launch a waiting readSession spanning across the mid-soak re-enumeration on drifted /dev/cu.usbmodem102!
      const waitingReadPromise = harness.agySerial.readSession(
        started.sessionId,
        {
          cursor: preResetRead.cursor,
          maxLines: 50,
          timeoutMs: 1500,
          waitFor: "SOAK_TICK_2",
        },
      );

      // Re-enumerate same board (VID:PID 303A:1001 + SER101) on drifted macOS path /dev/cu.usbmodem102.
      harness.queueNextOpenData("ESP-ROM:esp32s3-reset\nSOAK_TICK_2\n");
      setTimeout(() => {
        harness.setDevices([
          {
            path: "/dev/cu.usbmodem102",
            vendorId: "303a",
            productId: "1001",
            serialNumber: "SER101",
          },
        ]);
      }, 30);

      const postReconnectRead = await waitingReadPromise;
      expect(postReconnectRead.matched).toBe(true);
      expect(postReconnectRead.state).toBe("open");
      expect(postReconnectRead.reconnectCount).toBe(1);
      expect(postReconnectRead.spoolLogPath).toBe(started.spoolLogPath);
      expect(postReconnectRead.lines).toEqual([
        "PARTIAL_BEFORE_WDT",
        "--- [pio-serial] USB-CDC disconnected (/dev/cu.usbmodem101); waiting for device to re-enumerate ---",
        expect.stringMatching(
          /^--- \[pio-serial\] Reconnected on \/dev\/cu\.usbmodem102 \(\+\d+ms, attempt #1\) ---$/u,
        ),
        "ESP-ROM:esp32s3-reset",
        "SOAK_TICK_2",
      ]);
      expect(postReconnectRead.cursor).toBe(7);

      // Verify listSessions() has exactly 1 logical entry with updated path and zero duplicate backend entries.
      const afterList = await harness.agySerial.listSessions();
      expect(afterList).toHaveLength(1);
      expect(afterList[0]).toMatchObject({
        sessionId: started.sessionId,
        state: "open",
        path: "/dev/cu.usbmodem102",
        autoReconnect: true,
        reconnectCount: 1,
        spoolLogPath: started.spoolLogPath,
      });
      expect(harness.agySerial.getSessionPort(started.sessionId)).toBe(
        "/dev/cu.usbmodem102",
      );

      // Verify writeSession routes to the newly reopened transport handle (#2).
      expect(harness.handles).toHaveLength(2);
      const handle2 = harness.latestHandle()!;
      expect(handle2).not.toBe(handle1);
      await harness.agySerial.writeSession(started.sessionId, "ping_after\n");
      expect(Buffer.concat(handle2.writtenChunks).toString("utf8")).toBe(
        "ping_after\n",
      );

      // Verify single spool log file on disk contains pre-reset, boundary markers, and post-reset output with secrets redacted.
      const serialLogDir = path.dirname(started.spoolLogPath!);
      expect(fs.readdirSync(serialLogDir)).toEqual([
        `${started.sessionId}.log`,
      ]);
      const diskLog = fs.readFileSync(started.spoolLogPath!, "utf8");
      expect(diskLog).toContain("SOAK_TICK_1");
      expect(diskLog).toContain("[REDACTED_SECRET]");
      expect(diskLog).not.toContain("supersecret_before_reset");
      expect(diskLog).toContain("PARTIAL_BEFORE_WDT");
      expect(diskLog).toContain(
        "--- [pio-serial] USB-CDC disconnected (/dev/cu.usbmodem101); waiting for device to re-enumerate ---",
      );
      expect(diskLog).toContain(
        "--- [pio-serial] Reconnected on /dev/cu.usbmodem102",
      );
      expect(diskLog).toContain("SOAK_TICK_2");

      // Verify portalEvents received all chunks under the same logical sessionId (emitted as taskId).
      const forSession = emittedEvents.filter(
        (evt) => evt.taskId === started.sessionId,
      );
      expect(forSession.length).toBeGreaterThanOrEqual(3);
      expect(
        forSession.some((evt) => evt.port === "/dev/cu.usbmodem102"),
      ).toBe(true);
    } finally {
      portalEvents.off("serial_log", onSerialLog);
      await harness.agySerial.stopAllSessions().catch(() => {});
    }
  });

  it("enforces USB identity safety: rejects mismatched serialNumber drift, aborts on duplicate VID:PID+SER, and pins endpoint-only sessions to initialPort", async () => {
    // 1. Mismatched serialNumber on drifted port is ignored (never opens foreign board), then aborts when duplicate identical VID:PID+SER appears.
    const dupHarness = createSoakReconnectHarness({
      leaseRoot: path.join(tempRoot, "leases-dup"),
      reconnectFastPollMs: 15,
      reconnectTimeoutMs: 1500,
    });
    const sessionA = await dupHarness.agySerial.startSession({
      projectDir,
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
    });

    // Foreign board SER999 appears on /dev/cu.usbmodem102 -> must NOT open it!
    dupHarness.setDevices([
      {
        path: "/dev/cu.usbmodem102",
        vendorId: "303A",
        productId: "1001",
        serialNumber: "SER999",
      },
    ]);
    dupHarness.latestHandle()!.simulateUsbDisconnect();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(dupHarness.handles).toHaveLength(1);
    expect(
      (await dupHarness.agySerial.listSessions())[0]?.state,
    ).toBe("reconnecting");

    // Duplicate identical VID:PID+SER endpoints appear simultaneously -> aborts reconnect into 'disconnected'.
    dupHarness.setDevices([
      {
        path: "/dev/cu.usbmodem101",
        vendorId: "303A",
        productId: "1001",
        serialNumber: "SER101",
      },
      {
        path: "/dev/cu.usbmodem102",
        vendorId: "303A",
        productId: "1001",
        serialNumber: "SER101",
      },
    ]);
    await waitForCondition(async () => {
      const list = await dupHarness.agySerial.listSessions();
      return list[0]?.state === "disconnected";
    });
    const dupDiskLog = fs.readFileSync(sessionA.spoolLogPath!, "utf8");
    expect(dupDiskLog).toContain(
      "--- [pio-serial] Reconnect aborted: ambiguous duplicate USB serial identity ---",
    );

    // 2. Endpoint-only device (no serialNumber): refuses to hop to /dev/cu.usbmodem102, reconnects only on original /dev/cu.usbmodem101.
    const endpointOnlyHarness = createSoakReconnectHarness({
      leaseRoot: path.join(tempRoot, "leases-ep"),
      initialDevices: [
        {
          path: "/dev/cu.usbmodem101",
          vendorId: "1A86",
          productId: "7523",
        },
      ],
      reconnectFastPollMs: 15,
      reconnectTimeoutMs: 1500,
    });

    const epSession = await endpointOnlyHarness.agySerial.startSession({
      projectDir,
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
    });
    endpointOnlyHarness.setDevices([
      {
        path: "/dev/cu.usbmodem102",
        vendorId: "1A86",
        productId: "7523",
      },
    ]);
    endpointOnlyHarness.latestHandle()!.simulateUsbDisconnect();
    await new Promise((resolve) => setTimeout(resolve, 60));

    // Must not hop to /dev/cu.usbmodem102 without verified serialNumber!
    expect(endpointOnlyHarness.handles).toHaveLength(1);
    expect(
      (await endpointOnlyHarness.agySerial.listSessions())[0]?.state,
    ).toBe("reconnecting");

    // Re-appearing on exact canonical original port (/dev/tty.usbmodem101 -> /dev/cu.usbmodem101) reconnects cleanly.
    endpointOnlyHarness.setDevices([
      {
        path: "/dev/cu.usbmodem101",
        vendorId: "1A86",
        productId: "7523",
      },
    ]);
    await waitForCondition(async () => {
      const list = await endpointOnlyHarness.agySerial.listSessions();
      return list[0]?.state === "open" && list[0]?.reconnectCount === 1;
    });
    await endpointOnlyHarness.agySerial.stopSession(epSession.sessionId);
  });

  it("yields quietly during hardwareLockManager / portSemaphoreManager upload claims and reconnects once unlocked", async () => {
    const harness = createSoakReconnectHarness({
      leaseRoot: path.join(tempRoot, "leases-lock"),
      reconnectFastPollMs: 15,
      reconnectTimeoutMs: 2000,
    });
    const startSpy = vi.spyOn(harness.policyService, "startWithDiscovery");

    const started = await harness.agySerial.startSession({
      projectDir,
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
    });
    expect(startSpy).toHaveBeenCalledTimes(1);

    // Acquire both global hardwareLockManager and an upload port claim while device resets.
    hardwareLockManager.acquireLock("upload-lock-1", "Flashing ESP32-S3");
    portSemaphoreManager.claimPort("/dev/cu.usbmodem101", "Flash Operation");

    try {
      harness.latestHandle()!.simulateUsbDisconnect();
      await new Promise((resolve) => setTimeout(resolve, 70));

      // Reconnect loop must yield quietly without attempting startWithDiscovery while upload lock/claim is held!
      expect(startSpy).toHaveBeenCalledTimes(1);
      expect((await harness.agySerial.listSessions())[0]?.state).toBe(
        "reconnecting",
      );

      // Release global lock while upload port claim is still held -> still yields quietly!
      hardwareLockManager.releaseLock("upload-lock-1");
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(startSpy).toHaveBeenCalledTimes(1);

      // Release upload port claim -> reconnects cleanly!
      portSemaphoreManager.releasePort("/dev/cu.usbmodem101", { force: true });
      await waitForCondition(async () => {
        const list = await harness.agySerial.listSessions();
        return list[0]?.state === "open" && list[0]?.reconnectCount === 1;
      });
      expect(startSpy).toHaveBeenCalledTimes(2);
    } finally {
      hardwareLockManager.releaseLock("upload-lock-1");
      portSemaphoreManager.releasePort("/dev/cu.usbmodem101", { force: true });
      await harness.agySerial.stopSession(started.sessionId).catch(() => {});
    }
  });

  it("aborts reconnecting immediately on stopSession and transitions to disconnected with fast->slow backoff on reconnectTimeoutMs expiry", async () => {
    // 1. Immediate stopSession cancellation during active reconnect sleep.
    let releaseLongSleep: (() => void) | undefined;
    const cancelHarness = createSoakReconnectHarness({
      leaseRoot: path.join(tempRoot, "leases-cancel"),
      reconnectFastPollMs: 5000,
      reconnectTimeoutMs: 60_000,
      sleep: () =>
        new Promise<void>((resolve) => {
          releaseLongSleep = resolve;
        }),
    });
    const cancelSession = await cancelHarness.agySerial.startSession({
      projectDir,
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
    });
    cancelHarness.setDevices([]);
    cancelHarness.latestHandle()!.simulateUsbDisconnect();
    await waitForCondition(async () => {
      const list = await cancelHarness.agySerial.listSessions();
      return list[0]?.state === "reconnecting";
    });

    const stopStartMs = Date.now();
    const stopped = await cancelHarness.agySerial.stopSession(
      cancelSession.sessionId,
    );
    expect(Date.now() - stopStartMs).toBeLessThan(250);
    expect(stopped.state).toBe("stopped");
    expect(stopped.cleanupPending).toBe(false);
    releaseLongSleep?.();

    // 2. Fast (50ms for 5000ms) -> Slow (500ms up to 60_000ms) backoff timeout with mocked sleep.
    const recordedDelays: number[] = [];
    const timeoutHarness = createSoakReconnectHarness({
      leaseRoot: path.join(tempRoot, "leases-timeout"),
      reconnectFastPollMs: 50,
      reconnectSlowPollMs: 500,
      reconnectFastWindowMs: 5000,
      reconnectTimeoutMs: 60_000,
      sleep: async (ms) => {
        recordedDelays.push(ms);
      },
    });
    const timeoutSession = await timeoutHarness.agySerial.startSession({
      projectDir,
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
    });
    timeoutHarness.setDevices([]);
    timeoutHarness.latestHandle()!.simulateUsbDisconnect();

    await waitForCondition(async () => {
      const list = await timeoutHarness.agySerial.listSessions();
      return list[0]?.state === "disconnected";
    });

    expect(recordedDelays.slice(0, 10)).toEqual(Array(10).fill(50));
    expect(recordedDelays.includes(500)).toBe(true);
    const timeoutRead = await timeoutHarness.agySerial.readSession(
      timeoutSession.sessionId,
      { cursor: 0, maxLines: 20 },
    );
    expect(timeoutRead.state).toBe("disconnected");
    expect(timeoutRead.error).toContain("did not re-enumerate before timeout");
    expect(timeoutRead.lines).toContain(
      "--- [pio-serial] Reconnect timed out after 60000ms ---",
    );
  });

  it("releases active/reconnecting monitor custody via stopSessionsForUpload before pio_flash USB upload and enables autoReconnect when startMonitorAfter: true", async () => {
    const harness = createSoakReconnectHarness({
      leaseRoot: path.join(tempRoot, "leases-flash"),
      reconnectFastPollMs: 15,
      reconnectTimeoutMs: 2000,
    });

    // Start an active monitor session holding /dev/cu.usbmodem101 DeviceLease custody.
    const preFlashSession = await harness.agySerial.startSession({
      projectDir,
      path: "/dev/cu.usbmodem101",
      baudRate: 115200,
    });
    const preFlashHandle = harness.latestHandle()!;
    expect(preFlashHandle.isOpen).toBe(true);

    let preFlashWasStoppedBeforeUpload = false;
    hoistedMocks.uploadFirmwareCore.mockImplementationOnce(async () => {
      const currentSessions = await harness.agySerial.listSessions(projectDir);
      const prior = currentSessions.find(
        (s) => s.sessionId === preFlashSession.sessionId,
      );
      preFlashWasStoppedBeforeUpload =
        prior?.state === "stopped" && preFlashHandle.isOpen === false;
      harness.queueNextOpenData("POST_FLASH_BOOT_OK\n");
      return {
        success: true,
        port: "/dev/cu.usbmodem101",
      };
    });

    const server = new McpServer(
      { name: "pr14-flash-handoff", version: "1.0.0" },
      { capabilities: { tools: {} } },
    );
    registerFlashTool(server, {
      serialService: harness.agySerial,
      bootPortWaitTimeoutMs: 500,
      portPollIntervalMs: 10,
      capturePollIntervalMs: 20,
      portExists: () => true,
    });
    const [cTrans, sTrans] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "pr14-flash-client", version: "1.0.0" });
    await server.connect(sTrans);
    await client.connect(cTrans);

    try {
      const flashRes = await client.callTool({
        name: "pio_flash",
        arguments: {
          projectDir,
          port: "/dev/cu.usbmodem101",
          bootCaptureSeconds: 0.05,
          startMonitorAfter: true,
        },
      });
      expect(flashRes.isError).toBeUndefined();
      expect(preFlashWasStoppedBeforeUpload).toBe(true);

      const flashSc = flashRes.structuredContent as {
        serialSessionId: string;
        monitorLeftOpen: boolean;
        bootLog: string;
      };
      expect(flashSc.monitorLeftOpen).toBe(true);
      expect(flashSc.bootLog).toContain("POST_FLASH_BOOT_OK");
      expect(flashSc.serialSessionId).not.toBe(preFlashSession.sessionId);

      // Verify the post-flash session left open by startMonitorAfter: true has autoReconnect: true
      // and survives a subsequent mid-soak USB-CDC reset!
      const postFlashSessions = await harness.agySerial.listSessions(projectDir);
      const activePostFlash = postFlashSessions.find(
        (s) => s.sessionId === flashSc.serialSessionId,
      );
      expect(activePostFlash).toMatchObject({
        sessionId: flashSc.serialSessionId,
        state: "open",
        autoReconnect: true,
        reconnectCount: 0,
      });

      harness.queueNextOpenData("POST_SOAK_RESET_OK\n");
      harness.setDevices([
        {
          path: "/dev/cu.usbmodem102",
          vendorId: "303A",
          productId: "1001",
          serialNumber: "SER101",
        },
      ]);
      harness.latestHandle()!.simulateUsbDisconnect();

      await waitForCondition(async () => {
        const list = await harness.agySerial.listSessions(projectDir);
        const target = list.find((s) => s.sessionId === flashSc.serialSessionId);
        return target?.state === "open" && target?.reconnectCount === 1;
      });
    } finally {
      await client.close().catch(() => {});
      await server.close().catch(() => {});
      await harness.agySerial.stopAllSessions().catch(() => {});
    }
  });
});
