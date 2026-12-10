/**
 * Antigravity Safe POSIX EOF & Non-Resetting DTR/RTS Serial Transport
 * Wraps `@serialport/bindings-cpp` and `DirectSerialTransport` inside `src/agy/`
 * (with zero `src/core/` mutations) to eliminate recursive 0-byte POSIX `EOF`
 * read spin-loops on disconnected USB-CDC character devices, suppress `HUPCL`
 * hangup pulses on POSIX (`hupcl: false` on darwin/linux, `hupcl: true` on win32),
 * and avoid `port.set()` DTR/RTS control-line walks on open and re-open.
 *
 * Provides:
 * - PosixPollerLike: Minimal POSIX libuv FD poller interface emitting 'readable'.
 * - SerialControlFlagsLike: Optional modem control flags shape for port binding set().
 * - SafePosixPortBindingLike: Open port binding interface supporting safe POSIX read wrapping.
 * - SerialOpenOptionsLike: Cross-platform serial port open options shape.
 * - SerialBindingLike: Hardware binding interface providing list() and open().
 * - FsReadFn: Injectable async fs.read signature for deterministic POSIX read testing.
 * - SerialPortConstructorOptionsLike: Constructor options accepted by SerialPort stream class.
 * - SerialPortConstructorLike: SerialPort constructor and static binding shape.
 * - SerialBackendLike: Loaded serialport module shape exposing SerialPort.
 * - CreateAgySerialTransportDeps: Dependency injection overrides for createAgySerialTransport.
 * - safePosixSerialRead: Iterative stack-safe POSIX serial reader treating 0-byte EOF as disconnect.
 * - wrapSafeSerialBinding: Wraps a serial binding with platform-aware hupcl and safePosixSerialRead.
 * - createAgySerialTransport: Factory returning a DirectSerialTransport backed by wrapSafeSerialBinding.
 */

import fs from "node:fs";
import { loadSerialBackend } from "../../core/serial/serial-backend.js";
import {
  DirectSerialTransport,
  validateDirectSerialOptions,
  type DirectSerialOptions,
  type SerialPortHandle,
} from "../../core/serial/serial-transport.js";
import { PlatformIOError } from "../../utils/errors.js";

// Disconnect error codes emitted by POSIX character devices when a USB-CDC endpoint vanishes.
const POSIX_DISCONNECT_ERROR_CODES = new Set<string>([
  "EIO",
  "ENXIO",
  "EBADF",
  "ENODEV",
  "UNKNOWN",
]);

/**
 * Minimal POSIX event poller interface matching `@serialport/bindings-cpp` `Poller`.
 */
export interface PosixPollerLike {
  once(
    event: "readable",
    callback: (err?: Error | null) => void,
  ): unknown;
}

/**
 * Modem control flags accepted by a port binding's optional `set()` method.
 */
export interface SerialControlFlagsLike {
  brk?: boolean; // Break condition state
  cts?: boolean; // Clear-to-send state
  dsr?: boolean; // Data-set-ready state
  dtr?: boolean; // Data-terminal-ready state
  rts?: boolean; // Request-to-send state
}

/**
 * Minimal open serial port binding interface supporting safe POSIX `fs.read` overriding.
 */
export interface SafePosixPortBindingLike {
  isOpen: boolean; // True while the underlying OS handle remains open
  fd?: number | null; // Numeric POSIX file descriptor when open on darwin/linux
  poller?: PosixPollerLike | null; // POSIX libuv file-descriptor poller when present
  read(
    buffer: Buffer,
    offset: number,
    length: number,
  ): Promise<{ bytesRead: number; buffer: Buffer }>; // Async byte reader invoked by SerialPortStream
  set?(options: SerialControlFlagsLike): Promise<void>; // Optional modem control-line setter (never called on open/re-open)
  close?(): Promise<void>; // Optional async port close method
}

/**
 * Cross-platform serial open options forwarded to `binding.open(...)`.
 */
export interface SerialOpenOptionsLike {
  path: string; // OS serial device path (e.g. '/dev/cu.usbmodem101' or 'COM3')
  baudRate: number; // UART baud rate
  dataBits?: 5 | 6 | 7 | 8; // Data bits per frame
  lock?: boolean; // Acquire exclusive OS port lock when true
  stopBits?: 1 | 1.5 | 2; // Stop bits per frame
  parity?: "none" | "even" | "odd"; // Parity mode compatible across Darwin, Linux, and Windows
  rtscts?: boolean; // Hardware RTS/CTS flow control
  xon?: boolean; // Software XON flow control
  xoff?: boolean; // Software XOFF flow control
  xany?: boolean; // Software XANY flow control
  hupcl?: boolean; // Drop DTR on close (false on POSIX, true on win32)
}

/**
 * Minimal serial hardware binding interface matching `@serialport/bindings-cpp`.
 */
export interface SerialBindingLike<
  TPort extends SafePosixPortBindingLike = SafePosixPortBindingLike,
  TOpenOptions extends SerialOpenOptionsLike = SerialOpenOptionsLike,
> {
  list(): Promise<unknown[]>; // Enumerates available serial port descriptors
  open(options: TOpenOptions): Promise<TPort>; // Opens a serial port and resolves its open port binding
}

/**
 * Injectable async `fs.read` signature used by `safePosixSerialRead`.
 */
export type FsReadFn = (
  fd: number,
  buffer: Buffer,
  offset: number,
  length: number,
  position: number | null,
) => Promise<{ bytesRead: number; buffer: Buffer }>;

/**
 * Options accepted by a `SerialPort` stream constructor with custom binding support.
 */
export interface SerialPortConstructorOptionsLike extends SerialOpenOptionsLike {
  autoOpen?: boolean; // Defer opening until transport.open() when false
  highWaterMark?: number; // Internal stream buffer watermark in bytes
  binding?: SerialBindingLike; // Wrapped safe serial hardware binding
}

/**
 * Constructor and static binding shape of the loaded `SerialPort` class.
 */
export interface SerialPortConstructorLike {
  new (options: SerialPortConstructorOptionsLike): SerialPortHandle;
  readonly binding?: SerialBindingLike; // Default platform hardware binding exposed on SerialPort
}

/**
 * Loaded `serialport` backend module shape consumed by `createAgySerialTransport`.
 */
export interface SerialBackendLike {
  readonly SerialPort: SerialPortConstructorLike; // SerialPort stream constructor
}

/**
 * Dependency injection overrides accepted by `createAgySerialTransport` for unit testing.
 */
export interface CreateAgySerialTransportDeps {
  platform?: NodeJS.Platform; // Optional OS platform override (defaults to process.platform)
  fsRead?: FsReadFn; // Optional fs.read override for deterministic POSIX read tests
  nodeVersion?: string; // Optional Node version string override (defaults to process.versions.node)
  loadBackend?: () => Promise<SerialBackendLike>; // Optional serialport backend loader override
}

const defaultFsRead: FsReadFn = (fd, buf, off, len, pos) =>
  new Promise<{ bytesRead: number; buffer: Buffer }>((resolve, reject) => {
    fs.read(fd, buf, off, len, pos, (err, bytesRead, outBuf) => {
      if (err) {
        reject(err);
      } else {
        resolve({ bytesRead, buffer: outBuf });
      }
    });
  });

function createCanceledCloseError(): Error & { canceled: boolean } {
  return Object.assign(new Error("Port is not open"), { canceled: true });
}

/**
 * Performs an iterative, zero-recursion POSIX non-blocking read against `portBinding.fd`,
 * waiting on `portBinding.poller.once("readable")` across `EAGAIN` / `EWOULDBLOCK` / `EINTR`
 * and converting 0-byte `EOF` into an immediate `EIO` (`disconnect: true`) error so
 * `@serialport/stream` closes vanished USB-CDC descriptors instead of spinning libuv threads.
 *
 * @param portBinding - Open POSIX serial port binding with numeric `fd` and `poller`.
 * @param buffer - Destination buffer to populate.
 * @param offset - Starting byte offset inside `buffer`.
 * @param length - Maximum number of bytes to read.
 * @param fsRead - Optional `fs.read` implementation for unit testing.
 * @returns Resolved `{ bytesRead, buffer }` with `bytesRead > 0`.
 */
export async function safePosixSerialRead(
  portBinding: SafePosixPortBindingLike,
  buffer: Buffer,
  offset: number,
  length: number,
  fsRead: FsReadFn = defaultFsRead,
): Promise<{ bytesRead: number; buffer: Buffer }> {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('"buffer" must be a Buffer');
  }
  if (typeof offset !== "number" || !Number.isFinite(offset) || offset < 0) {
    throw new RangeError('"offset" must be a non-negative finite number');
  }
  if (typeof length !== "number" || !Number.isFinite(length) || length < 0) {
    throw new RangeError('"length" must be a non-negative finite number');
  }
  if (buffer.length < offset + length) {
    throw new RangeError("Buffer is smaller than offset + length");
  }

  while (true) {
    if (!portBinding.isOpen || typeof portBinding.fd !== "number") {
      throw createCanceledCloseError();
    }

    try {
      const { bytesRead } = await fsRead(
        portBinding.fd,
        buffer,
        offset,
        length,
        null,
      );
      if (bytesRead === 0) {
        const eofErr = Object.assign(
          new Error("Serial device disconnected (EOF)"),
          { code: "EIO", disconnect: true },
        );
        throw eofErr;
      }
      return { bytesRead, buffer };
    } catch (rawErr) {
      const err = (
        rawErr instanceof Error ? rawErr : new Error(String(rawErr))
      ) as NodeJS.ErrnoException & {
        canceled?: boolean;
        disconnect?: boolean;
      };

      if (err.canceled === true || err.disconnect === true) {
        throw err;
      }

      if (
        err.code === "EAGAIN" ||
        err.code === "EWOULDBLOCK" ||
        err.code === "EINTR"
      ) {
        if (!portBinding.isOpen || typeof portBinding.fd !== "number") {
          throw createCanceledCloseError();
        }
        if (
          !portBinding.poller ||
          typeof portBinding.poller.once !== "function"
        ) {
          throw new Error("No poller on POSIX serial binding");
        }
        await new Promise<void>((resolve, reject) => {
          portBinding.poller!.once("readable", (pollErr?: Error | null) => {
            if (pollErr) {
              reject(pollErr);
            } else {
              resolve();
            }
          });
        });
        continue;
      }

      if (
        (typeof err.code === "string" &&
          POSIX_DISCONNECT_ERROR_CODES.has(err.code)) ||
        err.errno === -1
      ) {
        if (!portBinding.isOpen) {
          err.canceled = true;
        } else {
          err.disconnect = true;
        }
      }

      throw err;
    }
  }
}

/**
 * Wraps a serial hardware binding to enforce non-resetting `hupcl` defaults
 * (`false` on POSIX `darwin`/`linux`, `true` on `win32`), never call `portBinding.set(...)`,
 * and replace POSIX `portBinding.read` with `safePosixSerialRead`.
 *
 * @param binding - Underlying `@serialport/bindings-cpp` or mock binding object.
 * @param platform - Target OS platform (defaults to `process.platform`).
 * @param fsRead - Optional `fs.read` override forwarded to `safePosixSerialRead`.
 * @returns Shallowly wrapped binding preserving `list` and overriding `open`.
 */
export function wrapSafeSerialBinding<TBinding extends SerialBindingLike>(
  binding: TBinding,
  platform: NodeJS.Platform = process.platform,
  fsRead?: FsReadFn,
): TBinding {
  const wrapped: SerialBindingLike = {
    ...binding,
    list: binding.list.bind(binding),
    async open(openOptions: SerialOpenOptionsLike) {
      const effectiveHupcl =
        typeof openOptions?.hupcl === "boolean"
          ? openOptions.hupcl
          : platform === "win32";
      const portBinding = await binding.open({
        ...openOptions,
        hupcl: effectiveHupcl,
      });

      if (
        (platform === "darwin" || platform === "linux") &&
        portBinding &&
        typeof portBinding.fd === "number" &&
        portBinding.poller &&
        typeof portBinding.poller.once === "function"
      ) {
        portBinding.read = (buf: Buffer, off: number, len: number) =>
          safePosixSerialRead(portBinding, buf, off, len, fsRead);
      }

      return portBinding;
    },
  };
  return wrapped as TBinding;
}

/**
 * Constructs an unopened `DirectSerialTransport` backed by `wrapSafeSerialBinding`
 * without calling `port.set()`, preserving ESP32 USB-Serial/JTAG and TinyUSB CDC
 * control lines across open, close, and mid-soak re-open cycles.
 *
 * @param options - Validated path, baudRate, and operationTimeoutMs options.
 * @param onData - Callback invoked with bounded incoming serial byte chunks.
 * @param deps - Optional platform, fsRead, nodeVersion, and backend loader overrides.
 * @returns Unopened `DirectSerialTransport` ready for `SerialSessionManager.start`.
 */
export async function createAgySerialTransport(
  options: DirectSerialOptions,
  onData: (bytes: Buffer) => void,
  deps?: CreateAgySerialTransportDeps,
): Promise<DirectSerialTransport> {
  validateDirectSerialOptions(options);
  const nodeVersion = deps?.nodeVersion ?? process.versions.node;
  if (Number(nodeVersion.split(".")[0]) < 20) {
    throw new PlatformIOError(
      "Direct serial transport requires Node 20 or newer; the PlatformIO monitor remains available.",
      "SERIAL_BACKEND_UNAVAILABLE",
    );
  }

  try {
    const loadBackend: () => Promise<SerialBackendLike> =
      deps?.loadBackend ??
      (loadSerialBackend as unknown as () => Promise<SerialBackendLike>);
    const { SerialPort } = await loadBackend();
    const platform = deps?.platform ?? process.platform;
    const wrappedBinding = SerialPort.binding
      ? wrapSafeSerialBinding(SerialPort.binding, platform, deps?.fsRead)
      : undefined;
    const port = new SerialPort({
      path: options.path,
      baudRate: options.baudRate,
      autoOpen: false,
      lock: true,
      highWaterMark: 16384,
      hupcl: platform === "win32",
      ...(wrappedBinding ? { binding: wrappedBinding } : {}),
    });
    return new DirectSerialTransport(port, options, onData);
  } catch (error) {
    if (
      error instanceof PlatformIOError &&
      error.code === "SERIAL_BACKEND_UNAVAILABLE"
    ) {
      throw error;
    }
    throw new PlatformIOError(
      "The pinned serialport native backend is unavailable on this installation.",
      "SERIAL_BACKEND_UNAVAILABLE",
    );
  }
}
