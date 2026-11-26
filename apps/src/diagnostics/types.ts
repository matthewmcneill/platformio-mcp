/**
 * PIO Firmware Diagnostics Type Definitions & Payload Normalizers
 * Defines strongly typed client-side contracts for `pio_decode_backtrace` (both
 * `backtrace` and `coredump` modes), `pio_size_report`, `pio_app_query_size_symbols`,
 * `pio_partition_table`, `pio_partition_compare`, and `pio_pin_audit`, along with
 * defensive structuredContent parsers and path formatting helpers.
 *
 * Provides:
 * - DiagnosticsAppProps: Props accepted by `<DiagnosticsApp />`.
 * - ElfIdentitySummary: Compact ELF SHA-256 and architecture metadata.
 * - BacktraceInlinedCall: Inlined call-site location attached to a frame.
 * - BacktraceFrame: Normalized decoded or unresolved crash frame.
 * - BacktraceReportPayload: Typed `mode === "backtrace"` diagnostic payload.
 * - CoredumpReportPayload: Typed `mode === "coredump"` diagnostic payload.
 * - ParsedBacktraceWidget: Discriminated union for backtrace vs coredump payloads.
 * - SizeMemoryRegion: Single RAM/Flash region accounting metrics.
 * - SizeTotalsPayload: Static GNU size totals and estimates.
 * - SizeSectionEntry: Single ELF section size and region classification.
 * - SizeSymbolEntry: Single ELF symbol with size, kind/type, and optional debug file:line.
 * - SizeFileEntry: Source-file aggregate symbol footprint.
 * - SizeReportPayload: Typed `widget === "size"` initial report payload.
 * - QuerySizeSymbolsPayload: Typed response from `pio_app_query_size_symbols`.
 * - PartitionEntry: Normalized single flash partition table entry.
 * - PartitionAppFitEntry: Firmware fit utilization against an app partition.
 * - PartitionIssueEntry: Actionable partition layout or diff diagnostic issue.
 * - PartitionArtifactRef: Inspected workspace artifact path, size, and SHA-256.
 * - PartitionArtifacts: Collection of table, firmware, and observed table artifacts.
 * - PartitionDiffEntry: Expected-vs-observed partition difference row.
 * - PartitionDeviceInfo: Live device flash read outcome and diff rows.
 * - PartitionReportPayload: Typed `widget === "partition"` normalized payload.
 * - PinAuditFindingEntry: Normalized GPIO safety finding from `pio_pin_audit`.
 * - PinAuditBoardReport: Normalized board intelligence summary from `agentGenerateBoardReport`.
 * - PinAuditProfileData: Pin risk classification lists for a board family.
 * - PinAuditBoardProfile: Fallback ESP32 board profile metadata.
 * - PinAuditPayload: Typed `widget === "pin-audit"` normalized payload.
 * - isAbsoluteFilePath: Validates POSIX/Windows/UNC absolute file paths for `openWorkspaceFile`.
 * - resolveWorkspacePath: Resolves relative workspace file paths against `projectDir`.
 * - formatFileLocation: Formats `file:line` labels safely.
 * - formatByteCount: Formats human-readable byte counts with exact KiB helper.
 * - parseBacktraceWidget: Normalizes unknown structuredContent into {@link ParsedBacktraceWidget}.
 * - parseSizeReportPayload: Normalizes unknown structuredContent into {@link SizeReportPayload}.
 * - parseQuerySizeSymbolsPayload: Normalizes `pio_app_query_size_symbols` responses.
 * - parsePartitionWidgetPayload: Normalizes unknown structuredContent into {@link PartitionReportPayload}.
 * - parsePinAuditWidgetPayload: Normalizes unknown structuredContent into {@link PinAuditPayload}.
 * - extractDiagnosticsErrorMessage: Extracts concise error text from failed CallToolResult.
 */

import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

/**
 * Optional configuration props accepted by `<DiagnosticsApp />` (primarily for tests).
 */
export interface DiagnosticsAppProps {
  transport?: Transport; // Optional custom MCP transport override
  autoResize?: boolean; // Whether ResizeObserver auto-resize is enabled (default true)
  searchDebounceMs?: number; // Debounce delay for live symbol search queries in ms (default 250)
}

/**
 * ELF artifact identity metadata attached to backtrace, coredump, and size reports.
 */
export interface ElfIdentitySummary {
  sha256?: string; // 64-hex SHA-256 digest of the inspected ELF binary
  path?: string; // Host filesystem path of the inspected ELF
  architecture?: string; // Target CPU architecture (xtensa, riscv, arm, etc.)
  bits?: number; // Pointer width (32 or 64)
  size?: number; // ELF file size in bytes
}

/**
 * Inlined call-site location associated with a symbolized crash frame.
 */
export interface BacktraceInlinedCall {
  function: string | null; // Demangled inlined function name or null
  file: string | null; // Source file path or null
  line: number | null; // 1-based source line number or null
}

/**
 * Normalized crash backtrace frame produced by `pio_decode_backtrace`.
 */
export interface BacktraceFrame {
  address: string; // Normalized hex program address (e.g. 0x400d1234)
  role: string; // Address provenance role (pc, lr, register, backtrace, other)
  frame: number | null; // Zero-based backtrace index when part of a stack trace
  register: string | null; // Register name when extracted from register dump
  function: string | null; // Resolved function name or null when unresolved
  file: string | null; // Source file path or null when unresolved
  line: number | null; // 1-based line number or null when unresolved
  resolved: boolean; // True when addr2line resolved symbol and file
  inlined: BacktraceInlinedCall[]; // Optional inlined call-site chain
}

/**
 * Typed `mode === "backtrace"` payload from `pio_decode_backtrace`.
 */
export interface BacktraceReportPayload {
  mode: "backtrace"; // Discriminator for decoded serial crash text
  ok: boolean; // True when at least one frame resolved
  error?: string; // Optional diagnostic failure reason (e.g. no_addresses)
  projectDir: string; // Validated project workspace root
  environment: string; // Selected PlatformIO build environment
  addr2line?: string; // Resolved addr2line executable path
  elf: ElfIdentitySummary | null; // Inspected ELF identity metadata
  artifactIdentity?: string; // matched_expected_elf or current_elf_only
  flashedFirmwareVerified?: boolean; // False when verified only against local ELF
  causes: string[]; // Extracted panic/fault cause lines
  resetReasons: string[]; // Extracted chip reset reason codes
  backtraceCorrupted: boolean; // True when serial backtrace contained |<-CORRUPTED
  frames: BacktraceFrame[]; // Ordered crash frames
}

/**
 * Typed `mode === "coredump"` payload from `pio_decode_backtrace`.
 */
export interface CoredumpReportPayload {
  mode: "coredump"; // Discriminator for offline ESP coredump analysis
  ok: boolean; // True when coredump inspection succeeded
  analyzed: boolean; // True when GDB coredump analysis executed
  projectDir: string; // Validated project workspace root
  environment: string; // Selected PlatformIO build environment
  elfPath: string; // Resolved firmware ELF path
  elf: ElfIdentitySummary | null; // Inspected ELF identity metadata
  coreSha256?: string; // SHA-256 digest of the converted core image
  crashedTask: string | null; // Crashed FreeRTOS task name/handle if detected
  reason: string | null; // Panic or exception reason if detected
  backtrace: string[]; // Raw GDB `#N ...` stack lines
  registers: Record<string, string>; // Captured register values keyed by register name
  output: string; // Redacted analyzer report tail
  truncated: boolean; // True when analyzer output or frames were truncated
  error?: string; // Optional coredump error token (e.g. no_coredump)
  analysisUnavailable?: string | null; // Optional reason GDB analysis could not run
}

/**
 * Discriminated union covering both `backtrace` and `coredump` diagnostic modes.
 */
export type ParsedBacktraceWidget =
  | BacktraceReportPayload
  | CoredumpReportPayload;

/**
 * Single memory region usage measurement reported by PlatformIO's size check.
 */
export interface SizeMemoryRegion {
  usedBytes: number; // Used bytes in this memory region
  totalBytes: number; // Total capacity bytes reported by PlatformIO
  percent: number; // Utilization percentage (0-100)
}

/**
 * PlatformIO RAM and Flash accounting wrapper when `memorySource === "platformio"`.
 */
export interface SizeMemoryPayload {
  ram: SizeMemoryRegion | null; // Static RAM region usage
  flash: SizeMemoryRegion | null; // Flash region usage
}

/**
 * Static GNU `size` Berkeley totals and estimates.
 */
export interface SizeTotalsPayload {
  text: number; // .text code/rodata size in bytes
  data: number; // .data initialized RAM size in bytes
  bss: number; // .bss zero-initialized RAM size in bytes
  flashEstimate: number; // text + data estimate in bytes
  ramEstimate: number; // data + bss static RAM estimate in bytes
}

/**
 * Single ELF section entry parsed from GNU `size -A`.
 */
export interface SizeSectionEntry {
  section: string; // Section name (e.g. .text, .rodata, .data, .bss)
  size: number; // Section size in bytes
  address: string; // Normalized hex load/VMA address
  region: string; // Estimated memory region (`flash`, `ram`, `both`, `other`)
}

/**
 * Single defined ELF symbol returned by `pio_size_report` and `pio_app_query_size_symbols`.
 */
export interface SizeSymbolEntry {
  name: string; // Demangled symbol name
  size: number; // Symbol size in bytes
  type: string; // Single-character GNU nm symbol type
  address: string; // Normalized hex address
  kind: string; // Normalized section kind (`code`, `rodata`, `data`, `bss`, `weak`, `common`, `other`)
  file: string | null; // Source file path or null when debug info is unavailable
  line: number | null; // 1-based line number or null
}

/**
 * Per-file symbol size aggregation produced by `groupSymbolsByFile`.
 */
export interface SizeFileEntry {
  file: string; // Relative or raw source path (or `<no debug info>`)
  size: number; // Total attributed symbol bytes
  symbols: number; // Number of symbols attributed to this file
  code: number; // Attributed code bytes
  data: number; // Attributed data bytes
  bss: number; // Attributed bss bytes
  rodata: number; // Attributed rodata bytes
}

/**
 * Typed `widget === "size"` initial report payload from `pio_size_report`.
 */
export interface SizeReportPayload {
  projectDir: string; // Validated project workspace root
  environment: string; // Selected PlatformIO build environment
  elf: ElfIdentitySummary | null; // Inspected ELF identity metadata
  elfSha256?: string; // Optional top-level ELF SHA-256 digest
  memorySource: string; // `platformio` or `estimate_from_size`
  memory: SizeMemoryPayload | null; // PlatformIO RAM/Flash usage when available
  memoryUnavailableReason: string | null; // Reason PlatformIO totals were absent
  totals: SizeTotalsPayload | null; // Static GNU size totals
  sections: SizeSectionEntry[]; // Loaded ELF sections sorted by size
  symbolCount: number; // Total matching symbol count from initial report
  filter: string | null; // Initial filter expression if supplied
  topSymbols: SizeSymbolEntry[]; // Initial page/slice of top symbols
  topFiles: SizeFileEntry[]; // Top source files sorted by attributed bytes
  notes: string[]; // Accounting disclaimers and notes
}

/**
 * Typed structuredContent returned by `pio_app_query_size_symbols`.
 */
export interface QuerySizeSymbolsPayload {
  projectDir: string; // Validated project workspace root
  environment: string; // Selected PlatformIO build environment
  totalMatched: number; // Total matching symbols prior to pagination
  offset: number; // Applied zero-based slice offset
  limit: number; // Applied page size limit
  symbols: SizeSymbolEntry[]; // Matching symbol slice for the requested page
  elfSha256?: string; // Inspected ELF SHA-256 digest
  truncated?: boolean; // True when response approached the 128 KB ceiling
}

/**
 * Single flash partition entry projected by `projectEspPartition`.
 */
export interface PartitionEntry {
  name: string; // Partition label (e.g., nvs, otadata, app0)
  type: string; // Normalized partition type (`app`, `data`, or hex)
  subtype: string; // Normalized partition subtype (`factory`, `ota_0`, `nvs`, etc.)
  offset: number; // Start offset in bytes
  size: number; // Partition size in bytes
  flags: string[]; // Active flag labels (`encrypted`, `readonly`)
  offsetHex: string; // Hexadecimal start offset string
  sizeHex: string; // Hexadecimal partition size string
  endHex: string; // Hexadecimal end offset string
}

/**
 * Firmware fit evaluation for a single application partition slot.
 */
export interface PartitionAppFitEntry {
  name: string; // Application partition name
  size: number; // Partition capacity in bytes
  firmwareSize: number; // Firmware binary size in bytes
  fits: boolean; // True when firmwareSize <= size
  usedPercent: number; // Percentage of partition capacity consumed
}

/**
 * Actionable partition layout or comparison issue emitted by `reportEspPartitions`.
 */
export interface PartitionIssueEntry {
  severity: "error" | "warning" | "info"; // Issue severity level
  code: string; // Machine-readable issue code
  message: string; // Human-readable summary of the issue
  fix: string; // Suggested remediation guidance
}

/**
 * Metadata for an inspected partition artifact on disk.
 */
export interface PartitionArtifactRef {
  path: string; // Canonical filesystem path to the artifact
  size: number | null; // File size in bytes when reported
  sha256: string | null; // Hex SHA-256 digest when reported
}

/**
 * Collection of workspace artifacts inspected during partition analysis.
 */
export interface PartitionArtifacts {
  table: PartitionArtifactRef | null; // Primary CSV or binary partition table artifact
  firmware: PartitionArtifactRef | null; // Optional firmware binary inspected for fit
  observedTable: PartitionArtifactRef | null; // Optional offline binary table compared against expected
}

/**
 * Single expected-vs-observed partition difference row.
 */
export interface PartitionDiffEntry {
  name: string; // Partition label
  kind: "missing_on_device" | "changed" | "extra_on_device"; // Diff classification
  fields: string[]; // Changed fields when kind === "changed"
  expected: PartitionEntry | null; // Expected layout partition entry
  device: PartitionEntry | null; // Observed device or binary partition entry
}

/**
 * Live flash device read outcome and comparison rows from `pio_partition_compare`.
 */
export interface PartitionDeviceInfo {
  port: string; // Serial port used for the device flash read
  erased: boolean; // True when the read partition sector contained only 0xFF bytes
  partitions: PartitionEntry[]; // Partitions decoded from the connected device
  diff: PartitionDiffEntry[]; // Differences between expected and device partitions
  logPath: string | null; // Path to the raw flash read log file
  sha256: string | null; // SHA-256 digest of the raw read sector
  offset: number | null; // Flash sector byte offset read from device
}

/**
 * Typed `widget === "partition"` payload from `pio_partition_table` or `pio_partition_compare`.
 */
export interface PartitionReportPayload {
  mode: "offline" | "compare"; // Offline layout inspection vs live device compare
  ok: boolean; // Overall validation and comparison pass status
  summary: string; // Concise diagnostic summary sentence
  projectDir: string; // Validated project workspace root
  environment: string | null; // Resolved PlatformIO build environment
  board: string | null; // Board identifier when resolved
  mcu: string | null; // Target MCU model when resolved
  port: string | null; // Serial port when in compare mode
  tableOffset: number | null; // Partition table flash offset in bytes
  tableEnd: number | null; // End address of the last partition in bytes
  flashSize: number | null; // Total flash chip capacity in bytes
  firmwareSize: number | null; // Inspected firmware binary size in bytes
  tableSource: string | null; // Provenance of the expected partition table
  comparisonSource: string | null; // Provenance of offline comparison if any
  errorCount: number; // Count of error-severity issues
  warningCount: number; // Count of warning-severity issues
  partitions: PartitionEntry[]; // Expected partition entries ordered by layout
  applicationFit: PartitionAppFitEntry[]; // Firmware fit metrics per app slot
  issues: PartitionIssueEntry[]; // Layout and comparison issues
  artifacts: PartitionArtifacts; // Inspected workspace artifact metadata
  comparison: PartitionDiffEntry[]; // Offline binary comparison diff rows
  device: PartitionDeviceInfo | null; // Live device read results in compare mode
}

/**
 * Normalized GPIO safety finding emitted by `pio_pin_audit`.
 */
export interface PinAuditFindingEntry {
  pin: number | string; // Physical GPIO number or symbolic pin token
  severity: "high" | "medium" | "low" | "info"; // Risk severity classification
  reason: string; // Explanation of the pin hazard
  recommendation: string; // Suggested mitigation action
  saferAlternatives: number[]; // Recommended safer GPIO numbers
  file: string | null; // Optional source file where pin usage was detected
  line: number | null; // Optional 1-based source line number
}

/**
 * Normalized board intelligence report returned by `agentGenerateBoardReport`.
 */
export interface PinAuditBoardReport {
  boardId: string; // PlatformIO board identifier
  platform: string; // PlatformIO platform identifier
  mcu: string; // Microcontroller model name
  frameworks: string[]; // Supported frameworks
  flashBytes: number | null; // Flash capacity in bytes
  ramBytes: number | null; // RAM capacity in bytes
  dangerousPins: number[]; // Boot/strapping hazard pins
  inputOnlyPins: number[]; // Input-only pins lacking output drivers
  flashSpiPins: number[]; // Internal flash/SPI reserved pins
  recommendedMonitorBaudRate: number | null; // Default serial monitor baud rate
}

/**
 * Pin risk classification lists for a board family profile.
 */
export interface PinAuditProfileData {
  dangerousPins: number[]; // Boot/strapping hazard pins
  inputOnlyPins: number[]; // Input-only pins
  flashSpiPins: number[]; // Internal flash/SPI reserved pins
  saferAlternatives: number[]; // Recommended general-purpose safe GPIOs
}

/**
 * Fallback ESP32 board profile metadata attached when `boardReport` is unavailable.
 */
export interface PinAuditBoardProfile {
  key: string; // Stable profile identifier
  title: string; // Human-readable family title
  defaultMonitorBaudRate: number | null; // Default serial monitor baud rate
  pinProfile: PinAuditProfileData; // Classified pin sets
}

/**
 * Typed `widget === "pin-audit"` payload returned by `pio_pin_audit`.
 */
export interface PinAuditPayload {
  projectDir: string; // Validated project workspace root
  environment: string | null; // Selected or inferred PlatformIO environment
  boardId: string; // Target board identifier
  findingCount: number; // Total number of GPIO safety findings
  findings: PinAuditFindingEntry[]; // Ordered GPIO safety findings
  boardReport: PinAuditBoardReport | null; // Optional cached board intelligence report
  esp32Profile: PinAuditBoardProfile | null; // Optional baseline ESP32 profile fallback
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

function asNumberArray(value: unknown): number[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is number => typeof item === "number" && Number.isFinite(item),
  );
}

function asStringOrNumber(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function formatHexAddress(value: number): string {
  return `0x${Math.max(0, Math.trunc(value)).toString(16)}`;
}

function parseSinglePartition(value: unknown): PartitionEntry | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  const name = asString(rec.name);
  if (!name) {
    return null;
  }
  const offset = Math.max(0, asNumber(rec.offset) ?? 0);
  const size = Math.max(0, asNumber(rec.size) ?? 0);
  return {
    name,
    type: asStringOrNumber(rec.type) ?? "unknown",
    subtype: asStringOrNumber(rec.subtype) ?? "unknown",
    offset,
    size,
    flags: asStringArray(rec.flags),
    offsetHex:
      asString(rec.offset_hex ?? rec.offsetHex) ?? formatHexAddress(offset),
    sizeHex: asString(rec.size_hex ?? rec.sizeHex) ?? formatHexAddress(size),
    endHex:
      asString(rec.end_hex ?? rec.endHex) ?? formatHexAddress(offset + size),
  };
}

function parsePartitionEntries(value: unknown): PartitionEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const entries: PartitionEntry[] = [];
  for (const item of value) {
    const parsed = parseSinglePartition(item);
    if (parsed) {
      entries.push(parsed);
    }
  }
  return entries;
}

function parsePartitionAppFit(value: unknown): PartitionAppFitEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const fits: PartitionAppFitEntry[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    const name = asString(rec.name);
    const size = asNumber(rec.size);
    if (!name || size === undefined) continue;
    const firmwareSize = Math.max(
      0,
      asNumber(rec.firmware_size ?? rec.firmwareSize) ?? 0,
    );
    const computedPct =
      size > 0 ? Math.round((firmwareSize / size) * 1000) / 10 : 0;
    fits.push({
      name,
      size,
      firmwareSize,
      fits: asBoolean(rec.fits) ?? firmwareSize <= size,
      usedPercent:
        asNumber(rec.used_percent ?? rec.usedPercent) ?? computedPct,
    });
  }
  return fits;
}

function parsePartitionIssues(value: unknown): PartitionIssueEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const issues: PartitionIssueEntry[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    const message = asString(rec.message);
    if (!message) continue;
    const rawSev = asString(rec.severity);
    const severity: PartitionIssueEntry["severity"] =
      rawSev === "error" || rawSev === "warning" || rawSev === "info"
        ? rawSev
        : "info";
    issues.push({
      severity,
      code: asString(rec.code) ?? "partition_issue",
      message,
      fix: asString(rec.fix) ?? "",
    });
  }
  return issues;
}

function parseArtifactRef(value: unknown): PartitionArtifactRef | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  const filePath = asString(rec.path);
  if (!filePath) {
    return null;
  }
  return {
    path: filePath,
    size: asNumber(rec.size) ?? null,
    sha256: asString(rec.sha256) ?? null,
  };
}

function parsePartitionDiffEntries(value: unknown): PartitionDiffEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const diffs: PartitionDiffEntry[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    const name = asString(rec.name);
    if (!name) continue;
    const rawKind = asString(rec.kind);
    const kind: PartitionDiffEntry["kind"] =
      rawKind === "missing_on_device" ||
      rawKind === "changed" ||
      rawKind === "extra_on_device"
        ? rawKind
        : "changed";
    diffs.push({
      name,
      kind,
      fields: asStringArray(rec.fields),
      expected: parseSinglePartition(rec.expected),
      device: parseSinglePartition(rec.device),
    });
  }
  return diffs;
}

function parsePartitionDeviceInfo(value: unknown): PartitionDeviceInfo | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  return {
    port: asString(rec.port) ?? "",
    erased: asBoolean(rec.erased) ?? false,
    partitions: parsePartitionEntries(rec.partitions),
    diff: parsePartitionDiffEntries(rec.diff),
    logPath: asString(rec.log_path ?? rec.logPath) ?? null,
    sha256: asString(rec.sha256) ?? null,
    offset: asNumber(rec.offset) ?? null,
  };
}

function parsePinAuditFindings(value: unknown): PinAuditFindingEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const findings: PinAuditFindingEntry[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    const pin =
      typeof rec.pin === "number" && Number.isFinite(rec.pin)
        ? rec.pin
        : typeof rec.pin === "string" && rec.pin.trim().length > 0
          ? rec.pin
          : null;
    if (pin === null) continue;
    const rawSev = asString(rec.severity);
    const severity: PinAuditFindingEntry["severity"] =
      rawSev === "high" ||
      rawSev === "medium" ||
      rawSev === "low" ||
      rawSev === "info"
        ? rawSev
        : "info";
    findings.push({
      pin,
      severity,
      reason: asString(rec.reason) ?? "",
      recommendation: asString(rec.recommendation) ?? "",
      saferAlternatives: asNumberArray(rec.saferAlternatives),
      file: asString(rec.file) ?? null,
      line: asNumber(rec.line) ?? null,
    });
  }
  return findings;
}

function parseBoardReport(value: unknown): PinAuditBoardReport | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  return {
    boardId: asString(rec.boardId) ?? "unknown",
    platform: asString(rec.platform) ?? "",
    mcu: asString(rec.mcu) ?? "",
    frameworks: asStringArray(rec.frameworks),
    flashBytes: asNumber(rec.flashBytes) ?? null,
    ramBytes: asNumber(rec.ramBytes) ?? null,
    dangerousPins: asNumberArray(rec.dangerousPins),
    inputOnlyPins: asNumberArray(rec.inputOnlyPins),
    flashSpiPins: asNumberArray(rec.flashSpiPins),
    recommendedMonitorBaudRate:
      asNumber(rec.recommendedMonitorBaudRate) ?? null,
  };
}

function parseEsp32Profile(value: unknown): PinAuditBoardProfile | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  const pinRec = asRecord(rec.pinProfile);
  return {
    key: asString(rec.key) ?? "esp32",
    title: asString(rec.title) ?? "ESP32 Family",
    defaultMonitorBaudRate: asNumber(rec.defaultMonitorBaudRate) ?? null,
    pinProfile: {
      dangerousPins: pinRec ? asNumberArray(pinRec.dangerousPins) : [],
      inputOnlyPins: pinRec ? asNumberArray(pinRec.inputOnlyPins) : [],
      flashSpiPins: pinRec ? asNumberArray(pinRec.flashSpiPins) : [],
      saferAlternatives: pinRec ? asNumberArray(pinRec.saferAlternatives) : [],
    },
  };
}

function parseElfSummary(value: unknown): ElfIdentitySummary | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  return {
    sha256: asString(rec.sha256),
    path: asString(rec.path),
    architecture: asString(rec.architecture),
    bits: asNumber(rec.bits),
    size: asNumber(rec.size),
  };
}

function parseInlinedCalls(value: unknown): BacktraceInlinedCall[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const calls: BacktraceInlinedCall[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    calls.push({
      function: asString(rec.function) ?? null,
      file: asString(rec.file) ?? null,
      line: asNumber(rec.line) ?? null,
    });
  }
  return calls;
}

function parseBacktraceFrames(value: unknown): BacktraceFrame[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const frames: BacktraceFrame[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    frames.push({
      address: asString(rec.address) ?? "0x00000000",
      role: asString(rec.role) ?? "other",
      frame: asNumber(rec.frame) ?? null,
      register: asString(rec.register) ?? null,
      function: asString(rec.function) ?? null,
      file: asString(rec.file) ?? null,
      line: asNumber(rec.line) ?? null,
      resolved: Boolean(rec.resolved),
      inlined: parseInlinedCalls(rec.inlined),
    });
  }
  return frames;
}

function parseRegisters(value: unknown): Record<string, string> {
  const rec = asRecord(value);
  if (!rec) {
    return {};
  }
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(rec)) {
    if (typeof entry === "string") {
      result[key] = entry;
    } else if (typeof entry === "number" || typeof entry === "boolean") {
      result[key] = String(entry);
    }
  }
  return result;
}

function parseSizeMemoryRegion(value: unknown): SizeMemoryRegion | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  const usedBytes = asNumber(rec.usedBytes);
  const totalBytes = asNumber(rec.totalBytes);
  const percent = asNumber(rec.percent);
  if (usedBytes === undefined || totalBytes === undefined || totalBytes <= 0) {
    return null;
  }
  return {
    usedBytes,
    totalBytes,
    percent: percent ?? (usedBytes / totalBytes) * 100,
  };
}

function parseSizeSymbols(value: unknown): SizeSymbolEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const symbols: SizeSymbolEntry[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    const name = asString(rec.name);
    const size = asNumber(rec.size);
    if (name === undefined || size === undefined) continue;
    symbols.push({
      name,
      size,
      type: asString(rec.type) ?? "?",
      address: asString(rec.address) ?? "0x00000000",
      kind: asString(rec.kind) ?? "other",
      file: asString(rec.file) ?? null,
      line: asNumber(rec.line) ?? null,
    });
  }
  return symbols;
}

function parseSizeSections(value: unknown): SizeSectionEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const sections: SizeSectionEntry[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    const section = asString(rec.section);
    const size = asNumber(rec.size);
    if (!section || size === undefined) continue;
    sections.push({
      section,
      size,
      address: asString(rec.address) ?? "0x00000000",
      region: asString(rec.region) ?? "other",
    });
  }
  return sections;
}

function parseSizeFiles(value: unknown): SizeFileEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const files: SizeFileEntry[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    const file = asString(rec.file);
    const size = asNumber(rec.size);
    if (!file || size === undefined) continue;
    files.push({
      file,
      size,
      symbols: asNumber(rec.symbols) ?? 0,
      code: asNumber(rec.code) ?? 0,
      data: asNumber(rec.data) ?? 0,
      bss: asNumber(rec.bss) ?? 0,
      rodata: asNumber(rec.rodata) ?? 0,
    });
  }
  return files;
}

/**
 * Returns `true` when `filePath` is an absolute POSIX, Windows drive, or UNC path
 * suitable for `openWorkspaceFile()` (`com.google.antigravity/toggle-aux-pane`).
 *
 * @param filePath - Candidate source file path from addr2line or nm.
 * @returns True when `filePath` is non-empty and absolute.
 */
export function isAbsoluteFilePath(
  filePath: string | null | undefined,
): filePath is string {
  if (typeof filePath !== "string") {
    return false;
  }
  const trimmed = filePath.trim();
  if (trimmed.length === 0 || trimmed.includes("\0")) {
    return false;
  }
  return (
    trimmed.startsWith("/") ||
    /^[A-Za-z]:[\\/]/.test(trimmed) ||
    trimmed.startsWith("\\\\")
  );
}

/**
 * Resolves a workspace file path against `projectDir` when `rawPath` is relative.
 *
 * @param projectDir - Project workspace root path.
 * @param rawPath - Relative or absolute file path.
 * @returns Resolved path string suitable for `openWorkspaceFile()`.
 */
export function resolveWorkspacePath(
  projectDir: string,
  rawPath: string,
): string {
  const candidate: string | undefined = rawPath;
  if (!projectDir || isAbsoluteFilePath(candidate)) {
    return rawPath;
  }
  const trimmedBase = projectDir.replace(/[\\/]+$/, "");
  const sep = trimmedBase.includes("\\") ? "\\" : "/";
  const cleanRel = rawPath.replace(/^[\\/]+/, "");
  return `${trimmedBase}${sep}${cleanRel}`;
}

/**
 * Formats a `file` and optional 1-based `line` into a compact location string.
 *
 * @param file - Source file path or null.
 * @param line - Optional 1-based line number.
 * @returns Formatted `file:line`, `file`, or `"??"` when absent.
 */
export function formatFileLocation(
  file: string | null | undefined,
  line: number | null | undefined,
): string {
  if (!file || file.trim().length === 0) {
    return "??";
  }
  return typeof line === "number" && line > 0 ? `${file}:${line}` : file;
}

/**
 * Formats a byte count cleanly with exact byte value or KiB/MiB suffix.
 *
 * @param bytes - Non-negative integer byte count.
 * @returns Compact human-readable byte string.
 */
export function formatByteCount(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB (${Math.round(bytes).toLocaleString()} B)`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB (${Math.round(bytes).toLocaleString()} B)`;
}

/**
 * Normalizes an arbitrary `widget === "backtrace"` structuredContent object into
 * either {@link BacktraceReportPayload} or {@link CoredumpReportPayload}.
 *
 * @param raw - Untyped `toolResult.structuredContent` object.
 * @returns Normalized backtrace or coredump payload.
 */
export function parseBacktraceWidget(raw: unknown): ParsedBacktraceWidget {
  const rec = asRecord(raw) ?? {};
  const isCoredump =
    rec.mode === "coredump" ||
    "crashed_task" in rec ||
    "core_sha256" in rec ||
    Array.isArray(rec.backtrace);

  if (isCoredump) {
    return {
      mode: "coredump",
      ok: asBoolean(rec.ok) ?? true,
      analyzed: asBoolean(rec.analyzed) ?? true,
      projectDir: asString(rec.projectDir) ?? "",
      environment: asString(rec.environment) ?? "",
      elfPath: asString(rec.elfPath) ?? "",
      elf: parseElfSummary(rec.elf),
      coreSha256: asString(rec.core_sha256),
      crashedTask: asString(rec.crashed_task) ?? null,
      reason: asString(rec.reason) ?? null,
      backtrace: asStringArray(rec.backtrace),
      registers: parseRegisters(rec.registers),
      output: asString(rec.output) ?? "",
      truncated: asBoolean(rec.truncated) ?? false,
      error: asString(rec.error),
      analysisUnavailable: asString(rec.analysis_unavailable) ?? null,
    };
  }

  return {
    mode: "backtrace",
    ok: asBoolean(rec.ok) ?? false,
    error: asString(rec.error),
    projectDir: asString(rec.projectDir) ?? "",
    environment: asString(rec.environment) ?? "",
    addr2line: asString(rec.addr2line),
    elf: parseElfSummary(rec.elf),
    artifactIdentity: asString(rec.artifactIdentity),
    flashedFirmwareVerified: asBoolean(rec.flashedFirmwareVerified),
    causes: asStringArray(rec.causes),
    resetReasons: asStringArray(rec.resetReasons),
    backtraceCorrupted: asBoolean(rec.backtraceCorrupted) ?? false,
    frames: parseBacktraceFrames(rec.frames),
  };
}

/**
 * Normalizes an arbitrary `widget === "size"` structuredContent object into
 * {@link SizeReportPayload}.
 *
 * @param raw - Untyped `toolResult.structuredContent` object.
 * @returns Normalized size report payload.
 */
export function parseSizeReportPayload(raw: unknown): SizeReportPayload {
  const rec = asRecord(raw) ?? {};
  const memoryRec = asRecord(rec.memory);
  const totalsRec = asRecord(rec.totals);
  const elf = parseElfSummary(rec.elf);
  const topSymbols = parseSizeSymbols(rec.topSymbols ?? rec.symbols);

  return {
    projectDir: asString(rec.projectDir) ?? "",
    environment: asString(rec.environment) ?? "",
    elf,
    elfSha256: asString(rec.elfSha256) ?? elf?.sha256,
    memorySource: asString(rec.memorySource) ?? "estimate_from_size",
    memory: memoryRec
      ? {
          ram: parseSizeMemoryRegion(memoryRec.ram),
          flash: parseSizeMemoryRegion(memoryRec.flash),
        }
      : null,
    memoryUnavailableReason: asString(rec.memoryUnavailableReason) ?? null,
    totals: totalsRec
      ? {
          text: asNumber(totalsRec.text) ?? 0,
          data: asNumber(totalsRec.data) ?? 0,
          bss: asNumber(totalsRec.bss) ?? 0,
          flashEstimate: asNumber(totalsRec.flashEstimate) ?? 0,
          ramEstimate: asNumber(totalsRec.ramEstimate) ?? 0,
        }
      : null,
    sections: parseSizeSections(rec.sections),
    symbolCount:
      asNumber(rec.symbolCount) ??
      asNumber(rec.totalMatched) ??
      topSymbols.length,
    filter: asString(rec.filter) ?? null,
    topSymbols,
    topFiles: parseSizeFiles(rec.topFiles),
    notes: asStringArray(rec.notes),
  };
}

/**
 * Parses structuredContent returned by `pio_app_query_size_symbols`.
 *
 * @param raw - Untyped `CallToolResult.structuredContent`.
 * @returns Parsed {@link QuerySizeSymbolsPayload} or `null` when malformed.
 */
export function parseQuerySizeSymbolsPayload(
  raw: unknown,
): QuerySizeSymbolsPayload | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const symbols = parseSizeSymbols(rec.symbols);
  return {
    projectDir: asString(rec.projectDir) ?? "",
    environment: asString(rec.environment) ?? "",
    totalMatched: asNumber(rec.totalMatched) ?? symbols.length,
    offset: asNumber(rec.offset) ?? 0,
    limit: asNumber(rec.limit) ?? symbols.length,
    symbols,
    elfSha256: asString(rec.elfSha256),
    truncated: asBoolean(rec.truncated),
  };
}

/**
 * Normalizes an arbitrary `widget === "partition"` structuredContent object into
 * {@link PartitionReportPayload}.
 *
 * @param raw - Untyped `toolResult.structuredContent` object.
 * @returns Normalized offline or compare-mode partition report payload.
 */
export function parsePartitionWidgetPayload(
  raw: unknown,
): PartitionReportPayload {
  const rec = asRecord(raw) ?? {};
  const device = parsePartitionDeviceInfo(rec.device);
  const rawMode = asString(rec.mode);
  const mode: "offline" | "compare" =
    rawMode === "compare" || (rawMode !== "offline" && device !== null)
      ? "compare"
      : "offline";
  const issues = parsePartitionIssues(rec.issues);
  const artifactsRec = asRecord(rec.artifacts);
  const errorCount =
    asNumber(rec.error_count ?? rec.errorCount) ??
    issues.filter((item) => item.severity === "error").length;
  const warningCount =
    asNumber(rec.warning_count ?? rec.warningCount) ??
    issues.filter((item) => item.severity === "warning").length;

  return {
    mode,
    ok:
      asBoolean(rec.ok) ??
      (errorCount === 0 && !(device?.erased ?? false) && (device?.diff.length ?? 0) === 0),
    summary: asString(rec.summary) ?? "",
    projectDir: asString(rec.projectDir) ?? "",
    environment: asString(rec.environment) ?? null,
    board: asString(rec.board) ?? null,
    mcu: asString(rec.mcu) ?? null,
    port: asString(rec.port) ?? (device?.port || null),
    tableOffset: asNumber(rec.table_offset ?? rec.tableOffset) ?? null,
    tableEnd: asNumber(rec.table_end ?? rec.tableEnd) ?? null,
    flashSize: asNumber(rec.flash_size ?? rec.flashSize) ?? null,
    firmwareSize: asNumber(rec.firmware_size ?? rec.firmwareSize) ?? null,
    tableSource: asString(rec.table_source ?? rec.tableSource) ?? null,
    comparisonSource:
      asString(rec.comparison_source ?? rec.comparisonSource) ?? null,
    errorCount,
    warningCount,
    partitions: parsePartitionEntries(rec.partitions),
    applicationFit: parsePartitionAppFit(
      rec.application_fit ?? rec.applicationFit,
    ),
    issues,
    artifacts: {
      table: artifactsRec ? parseArtifactRef(artifactsRec.table) : null,
      firmware: artifactsRec ? parseArtifactRef(artifactsRec.firmware) : null,
      observedTable: artifactsRec
        ? parseArtifactRef(
            artifactsRec.observed_table ?? artifactsRec.observedTable,
          )
        : null,
    },
    comparison: parsePartitionDiffEntries(rec.comparison),
    device,
  };
}

/**
 * Normalizes an arbitrary `widget === "pin-audit"` structuredContent object into
 * {@link PinAuditPayload}.
 *
 * @param raw - Untyped `toolResult.structuredContent` object.
 * @returns Normalized GPIO pin safety audit payload.
 */
export function parsePinAuditWidgetPayload(raw: unknown): PinAuditPayload {
  const rec = asRecord(raw) ?? {};
  const findings = parsePinAuditFindings(rec.findings);
  return {
    projectDir: asString(rec.projectDir) ?? "",
    environment: asString(rec.environment) ?? null,
    boardId: asString(rec.boardId) ?? "unknown",
    findingCount: asNumber(rec.findingCount) ?? findings.length,
    findings,
    boardReport: parseBoardReport(rec.boardReport),
    esp32Profile: parseEsp32Profile(rec.esp32Profile),
  };
}

/**
 * Extracts a concise human-readable error message from a failed MCP `CallToolResult`.
 *
 * @param result - Tool result with `isError: true` or undefined.
 * @param fallback - Fallback message when no structured or text error is present.
 * @returns Non-empty error summary string.
 */
export function extractDiagnosticsErrorMessage(
  result: CallToolResult | undefined,
  fallback: string,
): string {
  if (!result) {
    return fallback;
  }
  const structured = asRecord(result.structuredContent);
  if (structured) {
    const msg = asString(structured.message);
    if (msg && msg.trim().length > 0) {
      return msg;
    }
  }
  const textBlock = result.content?.find((item) => item.type === "text");
  if (
    textBlock &&
    textBlock.type === "text" &&
    textBlock.text.trim().length > 0
  ) {
    return textBlock.text;
  }
  return fallback;
}
