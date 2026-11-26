/**
 * PIO Firmware Diagnostics Type Definitions & Payload Normalizers
 * Defines strongly typed client-side contracts for `pio_decode_backtrace` (both
 * `backtrace` and `coredump` modes), `pio_size_report`, `pio_app_query_size_symbols`,
 * `pio_partition_table`, `pio_partition_compare`, `pio_pin_audit`,
 * `pio_telemetry_profile`, `pio_build`, `pio_flash`, `pio_test`, and `pio_devices`,
 * along with defensive structuredContent parsers and path formatting helpers.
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
 * - PowerTimelineBucket: Single current bucket in a power telemetry timeline.
 * - PowerAnalysisStats: Normalized current/energy/sleep statistics from `analyzePowerObservations`.
 * - PowerTelemetryPayload: Typed `mode === "power"` payload from `pio_telemetry_profile`.
 * - MemoryMetricStats: Per-metric heap trend statistics from `memoryMetricStatistics`.
 * - MemoryTaskStack: Per-task stack high-water mark summary with unit provenance.
 * - MemoryFragmentationInfo: Paired free-heap / largest-block fragmentation hint.
 * - MemoryTelemetrySampleEntry: Single chronological memory telemetry sample.
 * - MemoryTelemetryPayload: Typed `mode === "memory"` payload from `pio_telemetry_profile`.
 * - ParsedTelemetryWidget: Discriminated union for power vs memory telemetry payloads.
 * - isAbsoluteFilePath: Validates POSIX/Windows/UNC absolute file paths for `openWorkspaceFile`.
 * - resolveWorkspacePath: Resolves relative workspace file paths against `projectDir`.
 * - formatFileLocation: Formats `file:line` labels safely.
 * - formatByteCount: Formats human-readable byte counts with exact KiB helper.
 * - parseBacktraceWidget: Normalizes unknown structuredContent into {@link ParsedBacktraceWidget}.
 * - parseSizeReportPayload: Normalizes unknown structuredContent into {@link SizeReportPayload}.
 * - parseQuerySizeSymbolsPayload: Normalizes `pio_app_query_size_symbols` responses.
 * - parsePartitionWidgetPayload: Normalizes unknown structuredContent into {@link PartitionReportPayload}.
 * - parsePinAuditWidgetPayload: Normalizes unknown structuredContent into {@link PinAuditPayload}.
 * - parseTelemetryWidgetPayload: Normalizes unknown structuredContent into {@link ParsedTelemetryWidget}.
 * - PipelineOperation: Supported pipeline view operation modes.
 * - PipelineStructuredError: Normalized compiler/build error entry.
 * - PipelineDiagnosticInfo: Normalized build/upload diagnostic summary.
 * - PipelineTestCase: Single unit test case outcome.
 * - PipelineTestSuite: Single unit test suite summary.
 * - PipelineTestReport: Normalized `pio_test` report summary.
 * - PipelineReportPayload: Typed `widget === "pipeline"` normalized payload.
 * - DeviceEntry: Normalized serial hardware device with parsed USB VID/PID/serial.
 * - DevicesTargetCandidate: Candidate device or environment from target resolution.
 * - DevicesTargetResolution: Normalized `resolveTarget` outcome.
 * - DevicesSpoolerEntry: Active serial monitor spooler metadata.
 * - DevicesLockState: Hardware lock custody state.
 * - DevicesPortHolder: OS process holding a serial port.
 * - DevicesPortDiagnosis: Normalized `diagnoseTargetPortFailure` output.
 * - DevicesWidgetPayload: Typed `widget === "devices"` normalized payload.
 * - parsePipelineWidgetPayload: Normalizes unknown structuredContent into {@link PipelineReportPayload}.
 * - parseDevicesWidgetPayload: Normalizes unknown structuredContent into {@link DevicesWidgetPayload}.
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

/**
 * Single time-bucketed average current measurement from power telemetry analysis.
 */
export interface PowerTimelineBucket {
  tS: number; // Elapsed timestamp at bucket start in seconds
  avgMa: number | null; // Mean bucket current in mA, or null for empty gap buckets
}

/**
 * Normalized current, energy, sleep-state, and timeline statistics for power telemetry.
 */
export interface PowerAnalysisStats {
  averageMa: number; // Mean current across captured observations in mA
  minMa: number; // Minimum observed current in mA
  maxMa: number; // Maximum observed current in mA
  p95Ma: number | null; // 95th-percentile current in mA
  sampleCount: number; // Number of analyzed current observations
  durationS: number; // Observation span in seconds
  voltageMv: number | null; // Reference or parsed supply voltage in mV
  chargeUah: number | null; // Estimated charge consumed in uAh
  energyMwh: number | null; // Estimated energy consumed in mWh
  thresholdMa: number; // Sleep vs active threshold in mA
  thresholdSource: string | null; // Threshold origin (argument, auto_bimodal, auto_median)
  sleepFraction: number | null; // Fraction of samples at or below threshold
  sleepAvgMa: number | null; // Mean current during sleep-state samples in mA
  activeAvgMa: number | null; // Mean current during active-state samples in mA
  timeline: PowerTimelineBucket[]; // Time-bucketed current waveform series
  battery1000MahHours: number | null; // Server-computed ideal 1000 mAh runtime estimate in hours
  provenance: string | null; // Measurement provenance (external_meter, firmware_estimate, etc.)
  batteryEstimateBasis: string | null; // Explicit disclaimer basis for battery runtime estimate
}

/**
 * Typed `mode === "power"` payload from `pio_telemetry_profile` (`ppk2`, `serial`, `session`, `lines`).
 */
export interface PowerTelemetryPayload {
  mode: "power"; // Discriminator for current/power profiling telemetry
  source: string; // Measurement source (`ppk2`, `serial`, `session`, `lines`)
  ok: boolean; // True when collection succeeded with >= 1 valid observation
  projectDir: string; // Validated project workspace root
  summary: string; // Concise diagnostic summary sentence
  ppk2Mode: string | null; // PPK2 operating mode (strictly `"ampere"` passive mode)
  port: string | null; // Serial or PPK2 meter port path
  dutPort: string | null; // Optional device-under-test serial port bound alongside PPK2
  sessionId: string | null; // Serial session ID when captured from an active session
  seconds: number | null; // Requested capture window in seconds
  rawSampleCount: number | null; // Raw 100 kHz PPK2 sample count when reported
  collectionComplete: boolean | null; // True when capture completed without drops/truncation
  outputOffWritten: boolean | null; // True when PPK2 cleanup sent output-off command
  currentLimitMa: number | null; // Software trip current limit in mA
  voltageMv: number | null; // Calibration/measured voltage in mV
  provenance: string | null; // Top-level measurement provenance
  lineCount: number | null; // Total serial lines inspected (lines/serial/session)
  unparsedLines: number | null; // Unrecognized lines skipped during parsing
  error: string | null; // Optional error code when capture failed or was incomplete
  analysis: PowerAnalysisStats | null; // Normalized power statistics (null when 0 readings)
}

/**
 * Bounded byte-valued memory metric summary computed by `memoryMetricStatistics`.
 */
export interface MemoryMetricStats {
  metric: string; // Metric key (e.g. `free_heap`, `largest_free_block`)
  unit: string; // Unit label (`"bytes"`)
  samples: number; // Number of valid byte observations for this metric
  first: number; // First observed byte value
  last: number; // Most recent observed byte value
  min: number; // Minimum observed byte value
  max: number; // Maximum observed byte value
  fittedChange: number; // Linear trend delta across the sample window in bytes
  bytesPerSample: number; // Linear slope per sample index
  bytesPerSecond: number | null; // Linear slope per second when monotonic timestamps exist
  verdict: string; // Window verdict (`stable`, `growing`, `shrinking`, `insufficient_samples`)
  leakSuspected: boolean; // Heuristic flag when free heap shrinks or allocated grows
}

/**
 * Per-task FreeRTOS stack high-water mark summary with unit provenance.
 */
export interface MemoryTaskStack {
  task: string; // Task name
  samples: number; // Total stack samples observed for this task
  knownByteSamples: number; // Samples with unambiguous byte units
  unknownUnitSamples: number; // Samples whose unit (bytes vs words) was unknown
  stackFreeBytes: number | null; // Minimum observed free stack bytes, or null when unit unknown
  warning: boolean | null; // True when free bytes fell below stackWarnBytes threshold
  lastBytes: number | null; // Most recent free stack bytes, or null when unit unknown
}

/**
 * Paired `free_heap` and `largest_free_block` fragmentation hint.
 */
export interface MemoryFragmentationInfo {
  available: boolean; // True when valid paired observations established a ratio
  ratio: number | null; // `largestFreeBlock / freeHeap` ratio (0..1)
  fragmented: boolean | null; // True when ratio < 0.5
  freeHeap: number | null; // Paired free heap bytes
  largestFreeBlock: number | null; // Paired largest allocatable block bytes
  reason: string | null; // Reason unavailable when `available === false`
  line: number | null; // Zero-based source line index of the paired observation
}

/**
 * Single parsed heap or stack observation from `parseMemoryTelemetry`.
 */
export interface MemoryTelemetrySampleEntry {
  line: number; // Zero-based input line number
  metric: string; // Normalized metric identifier
  value: number; // Parsed numeric value (bytes when unit === "bytes")
  unit: string; // `"bytes"` or `"unknown"`
  task: string | null; // Optional RTOS task name for stack watermarks
  elapsedSeconds: number | null; // Optional monotonic sample timestamp in seconds
}

/**
 * Typed `mode === "memory"` payload from `pio_telemetry_profile`.
 */
export interface MemoryTelemetryPayload {
  mode: "memory"; // Discriminator for heap/stack memory profiling telemetry
  source: string; // Capture source (`lines`, `session`, `serial`)
  ok: boolean | null; // Collection health status when captured from serial/session
  recognized: boolean; // True when >= 1 memory observation was parsed
  formats: string[]; // Detected telemetry parser formats
  sampleCount: number; // Total recognized observations
  metrics: Record<string, MemoryMetricStats>; // Per-metric statistical summaries
  stacks: MemoryTaskStack[]; // Per-task stack high-water mark rows
  fragmentation: MemoryFragmentationInfo | null; // Paired fragmentation hint or null
  samples: MemoryTelemetrySampleEntry[]; // Up to last 200 chronological parsed samples
  samplesTruncated: boolean; // True when sample history exceeded 200 points
  unknownUnitSamples: number; // Count of samples with ambiguous bytes-vs-words units
  lineCount: number; // Total input lines scanned
  summary: string; // Human-readable window summary
  projectDir: string; // Validated project workspace root
  sessionId: string | null; // Serial session ID when captured from an active session
  port: string | null; // Serial port when captured via serial
  durationSeconds: number | null; // Collection duration in seconds
  collectionComplete: boolean | null; // True when capture completed without drops/truncation
}

/**
 * Discriminated union covering both `power` and `memory` telemetry modes.
 */
export type ParsedTelemetryWidget =
  | PowerTelemetryPayload
  | MemoryTelemetryPayload;

/**
 * Supported pipeline view operation modes inferred from `pio_build`, `pio_flash`, and `pio_test`.
 */
export type PipelineOperation =
  | "build"
  | "flash"
  | "filesystem"
  | "ota"
  | "verify"
  | "test";

/**
 * Categorized compiler or linker error entry emitted by `parseStructuredBuildErrors`.
 */
export interface PipelineStructuredError {
  category: string; // Diagnostic error category (syntax, missing_header, linker, etc.)
  message: string; // Concise compiler/linker diagnostic message
  file: string | null; // Optional source file path
  line: number | null; // Optional 1-based source line number
  raw: string; // Raw compiler error line
}

/**
 * Structured build or upload diagnostic classification summary.
 */
export interface PipelineDiagnosticInfo {
  stage: string; // Pipeline stage (`build`, `upload`, `monitor`, `test`, `unknown`)
  errorType: string | null; // Classified diagnostic error type token
  severity: "info" | "warning" | "error" | "critical"; // Diagnostic severity level
  summary: string; // Concise diagnostic summary sentence
  evidence: string[]; // Extracted supporting log evidence lines
  recommendedAction: string; // Suggested remediation step
  safeToAutoRetry: boolean; // True when transient retry is safe
  rawLogPath: string | null; // Path to retained raw command log
}

/**
 * Single unit test case outcome from `summarizeTestOutput`.
 */
export interface PipelineTestCase {
  name: string; // Test case name
  status: string; // Case outcome (`PASSED`, `FAILED`, `ERRORED`, `SKIPPED`, `WARNED`)
  message: string | null; // Optional failure or assertion message
  file: string | null; // Optional source file path
  line: number | null; // Optional 1-based source line number
}

/**
 * Single unit test suite breakdown from `summarizeTestOutput`.
 */
export interface PipelineTestSuite {
  env: string | null; // PlatformIO environment name
  test: string | null; // Test suite name
  status: string; // Suite status token
  durationS: number; // Suite duration in seconds
  cases: PipelineTestCase[]; // Ordered test cases in this suite
}

/**
 * Validated foreground unit test summary emitted by `summarizeTestOutput`.
 */
export interface PipelineTestReport {
  total: number; // Total test cases executed
  failed: number; // Count of failed test cases
  errored: number; // Count of errored test cases
  skipped: number; // Count of skipped test cases
  warned: number; // Count of warned test cases
  durationS: number; // Total test run duration in seconds
  suites: PipelineTestSuite[]; // Per-suite test case breakdowns
}

/**
 * Typed `widget === "pipeline"` payload normalized across `pio_build`, `pio_flash`, and `pio_test`.
 */
export interface PipelineReportPayload {
  operation: PipelineOperation; // Inferred pipeline operation mode
  projectDir: string; // Validated project workspace root
  environment: string | null; // Targeted PlatformIO environment
  success: boolean | null; // Overall completion outcome (`null` while running)
  status: string | null; // Execution status token (e.g. `"running"`)
  taskId: string | null; // Background task identifier when dispatched asynchronously
  pid: number | null; // Background process identifier if reported
  message: string | null; // Optional human-readable status or summary message
  error: string | null; // Optional machine-readable error code (e.g. `build_failed`)
  cacheHit: boolean; // True when served from content-hash build cache
  port: string | null; // Serial or OTA port used for transfer
  host: string | null; // Requested OTA hostname or IP
  targetHost: string | null; // Resolved OTA target IP/address
  firmwarePath: string | null; // Built or flashed firmware artifact path
  firmwareBytes: number | null; // Firmware binary size in bytes
  firmwareSha256: string | null; // Firmware binary SHA-256 digest
  elfCorrespondence: string | null; // OTA ELF identity verification status
  reachable: boolean | null; // OTA host ICMP reachability result
  reachabilityStatus: string | null; // OTA reachability classification token
  durationSeconds: number | null; // Execution duration in seconds
  ramUsageBytes: number | null; // Static RAM bytes used
  ramTotalBytes: number | null; // Total RAM capacity bytes when known
  flashUsageBytes: number | null; // Flash bytes used
  flashTotalBytes: number | null; // Total flash capacity bytes when known
  structuredErrors: PipelineStructuredError[]; // Categorized compiler/linker diagnostics
  errors: string[]; // Legacy flat error strings
  nextSteps: string[]; // Recommended follow-up actions
  diagnostic: PipelineDiagnosticInfo | null; // Structured stage diagnostic classification
  logPath: string | null; // Canonical raw command or monitor log path
  output: string | null; // Raw or tailed command output string
  flashSuccess: boolean | null; // HIL flash phase status
  monitorSuccess: boolean | null; // HIL serial monitor capture status
  verificationStatus: string | null; // HIL verification verdict (`passed`, `failed`, `inconclusive`, `flash_failed`)
  matchedExpectations: string[]; // Expected runtime regexes matched in serial output
  unmatchedExpectations: string[]; // Expected runtime regexes missing from serial output
  rejectedPatterns: string[]; // Rejected runtime regexes triggered in serial output
  detectedRuntimeErrors: string[]; // Built-in panic/brownout/watchdog errors detected
  monitorSnippet: string | null; // Tail serial monitor snippet captured during HIL verify
  targetBindingDigest: string | null; // Short-lived physical target binding digest
  testReport: PipelineTestReport | null; // Structured unit test suite report
  testReportError: string | null; // Explicit missing/invalid test report error
}

/**
 * Connected serial device descriptor enriched with parsed USB VID/PID/serial tokens.
 */
export interface DeviceEntry {
  port: string; // OS serial port path (e.g. `/dev/cu.usbserial-0001`)
  description: string; // Human-readable USB adapter description
  hwid: string; // Raw hardware ID string
  detectedBoard: string | null; // PlatformIO auto-detected board ID if recognized
  claim: string | null; // Active port claim summary when claimed
  vid: string | null; // Parsed 4-hex USB Vendor ID
  pid: string | null; // Parsed 4-hex USB Product ID
  serialNumber: string | null; // Parsed USB serial token from `SER=`
  isTtyAlias: boolean; // True when port uses macOS `/dev/tty.*` instead of `/dev/cu.*`
}

/**
 * Candidate environment or physical port surfaced during target resolution.
 */
export interface DevicesTargetCandidate {
  environment: string | null; // Candidate PlatformIO environment
  board: string | null; // Candidate board identifier
  port: string | null; // Candidate serial port path
  description: string | null; // Candidate USB description
  deviceFingerprint: string | null; // Port-independent physical device fingerprint
}

/**
 * Normalized target resolution outcome from `resolveTarget`.
 */
export interface DevicesTargetResolution {
  success: boolean; // True when exactly one target resolved cleanly
  status: string; // `resolved`, `ambiguous`, `unavailable`, or `invalid_config`
  confidence: string; // `exact`, `high`, `medium`, or `none`
  projectDir: string; // Validated project workspace root
  environment: string | null; // Resolved environment name
  board: string | null; // Resolved board ID
  port: string | null; // Resolved physical serial port
  bindingDigest: string | null; // Short-lived target binding SHA-256 digest
  bindingExpiresAt: string | null; // ISO expiration timestamp for the binding
  candidates: DevicesTargetCandidate[]; // Plausible candidate environments or ports
  summary: string; // Human-readable resolution summary
  nextSteps: string[]; // Suggested next steps
}

/**
 * Active serial monitor daemon metadata from `getSpoolerStates`.
 */
export interface DevicesSpoolerEntry {
  port: string; // Monitored serial port path
  baudRate: number | null; // Configured serial baud rate
  environment: string | null; // Associated PlatformIO environment
  logFile: string | null; // Spooler log file path on disk
  taskId: string | null; // Associated background task UUID
  projectDir: string | null; // Owning project workspace path
  startedAt: string | null; // Monitor start ISO timestamp
  lastActivityAt: string | null; // Last log write ISO timestamp
}

/**
 * Global hardware lock custody snapshot from `hardwareLockManager.getLockStatus`.
 */
export interface DevicesLockState {
  isLocked: boolean; // True when a hardware operation holds the global lock
  sessionId: string | null; // Owning session identifier
  reason: string | null; // Lock acquisition reason
  lockedAt: number | null; // Epoch millisecond acquisition timestamp
  pid: number | null; // Owning process ID when reported
}

/**
 * OS process holding an open handle on a serial port.
 */
export interface DevicesPortHolder {
  pid: number; // OS process ID
  command: string | null; // Process command name
}

/**
 * Read-only OS port diagnostic observation from `diagnoseTargetPortFailure`.
 */
export interface DevicesPortDiagnosis {
  port: string | null; // Inspected serial port path
  hint: string | null; // Actionable diagnostic hint
  diagnosisStatus: string; // `observed`, `not_authorized`, `unavailable`, `no_selected_port`
  exists: boolean | null; // True if character device exists on disk
  inDeviceList: boolean | null; // True if present in current device scan
  permission: { readable: boolean; writable: boolean } | null; // Current process R/W access
  heldByProcesses: DevicesPortHolder[]; // Processes holding the port open
  processCheck: string | null; // Inspection method (`lsof`, `fuser`, `skipped`, `unavailable`)
  processCheckComplete: boolean | null; // True when process inspection completed cleanly
  platform: string | null; // Host OS platform token
}

/**
 * Typed `widget === "devices"` payload returned by `pio_devices`.
 */
export interface DevicesWidgetPayload {
  devices: DeviceEntry[]; // Connected serial adapters
  count: number; // Total discovered device count
  projectDir: string | null; // Optional workspace context path
  environment: string | null; // Optional target environment filter
  targetResolution: DevicesTargetResolution | null; // Optional project target resolution
  spoolers: DevicesSpoolerEntry[]; // Active serial monitor spoolers
  lockState: DevicesLockState; // Global hardware lock custody state
  portDiagnosis: DevicesPortDiagnosis | null; // Optional targeted port diagnostic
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

function parsePowerTimeline(value: unknown): PowerTimelineBucket[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const buckets: PowerTimelineBucket[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const rec = asRecord(value[i]);
    if (!rec) continue;
    const tS = asNumber(rec.t_s ?? rec.tS) ?? i;
    const avgMa = asNumber(rec.avg_ma ?? rec.avgMa) ?? null;
    buckets.push({ tS, avgMa });
  }
  return buckets;
}

function parsePowerAnalysis(
  statsRec: Record<string, unknown>,
  fallbackRec: Record<string, unknown>,
): PowerAnalysisStats | null {
  const averageMa = asNumber(statsRec.average_ma ?? statsRec.averageMa);
  const minMa = asNumber(statsRec.min_ma ?? statsRec.minMa);
  const maxMa = asNumber(statsRec.max_ma ?? statsRec.maxMa);
  const timeline = parsePowerTimeline(statsRec.timeline);

  if (
    averageMa === undefined &&
    minMa === undefined &&
    maxMa === undefined &&
    timeline.length === 0
  ) {
    return null;
  }

  const validBucketVals = timeline
    .map((b) => b.avgMa)
    .filter((v): v is number => v !== null);
  const fallbackMean =
    validBucketVals.length > 0
      ? validBucketVals.reduce((sum, v) => sum + v / validBucketVals.length, 0)
      : 0;
  const resolvedAvg = averageMa ?? fallbackMean;
  const resolvedMin =
    minMa ??
    (validBucketVals.length > 0 ? Math.min(...validBucketVals) : resolvedAvg);
  const resolvedMax =
    maxMa ??
    (validBucketVals.length > 0 ? Math.max(...validBucketVals) : resolvedAvg);

  return {
    averageMa: resolvedAvg,
    minMa: resolvedMin,
    maxMa: resolvedMax,
    p95Ma: asNumber(statsRec.p95_ma ?? statsRec.p95Ma) ?? null,
    sampleCount:
      asNumber(
        statsRec.sample_count ??
          statsRec.sampleCount ??
          fallbackRec.sample_count ??
          fallbackRec.sampleCount,
      ) ?? 0,
    durationS:
      asNumber(
        statsRec.duration_s ??
          statsRec.durationS ??
          fallbackRec.collection_duration_s ??
          fallbackRec.collectionDurationSeconds,
      ) ?? 0,
    voltageMv:
      asNumber(
        statsRec.voltage_mv ??
          statsRec.voltageMv ??
          fallbackRec.voltage_mv ??
          fallbackRec.voltageMv,
      ) ?? null,
    chargeUah:
      asNumber(
        statsRec.charge_uah ??
          statsRec.chargeUah ??
          fallbackRec.charge_uah ??
          fallbackRec.chargeUah,
      ) ?? null,
    energyMwh:
      asNumber(
        statsRec.energy_mwh ??
          statsRec.energyMwh ??
          fallbackRec.energy_mwh ??
          fallbackRec.energyMwh,
      ) ?? null,
    thresholdMa:
      asNumber(statsRec.threshold_ma ?? statsRec.thresholdMa) ??
      (resolvedMin + resolvedMax) / 2,
    thresholdSource:
      asString(statsRec.threshold_source ?? statsRec.thresholdSource) ?? null,
    sleepFraction:
      asNumber(statsRec.sleep_fraction ?? statsRec.sleepFraction) ?? null,
    sleepAvgMa:
      asNumber(statsRec.sleep_avg_ma ?? statsRec.sleepAvgMa) ?? null,
    activeAvgMa:
      asNumber(statsRec.active_avg_ma ?? statsRec.activeAvgMa) ?? null,
    timeline,
    battery1000MahHours:
      asNumber(
        statsRec.battery_1000mah_hours ?? statsRec.battery1000MahHours,
      ) ?? null,
    provenance:
      asString(statsRec.provenance ?? fallbackRec.provenance) ?? null,
    batteryEstimateBasis:
      asString(
        statsRec.battery_estimate_basis ?? statsRec.batteryEstimateBasis,
      ) ?? null,
  };
}

function parseMemoryMetrics(
  value: unknown,
): Record<string, MemoryMetricStats> {
  const rec = asRecord(value);
  if (!rec) {
    return {};
  }
  const result: Record<string, MemoryMetricStats> = {};
  for (const [key, entryRaw] of Object.entries(rec)) {
    const entry = asRecord(entryRaw);
    if (!entry) continue;
    const metric = asString(entry.metric) ?? key;
    const first = asNumber(entry.first) ?? 0;
    const last = asNumber(entry.last) ?? first;
    const min = asNumber(entry.min) ?? Math.min(first, last);
    const max = asNumber(entry.max) ?? Math.max(first, last);
    result[key] = {
      metric,
      unit: asString(entry.unit) ?? "bytes",
      samples: asNumber(entry.samples) ?? 0,
      first,
      last,
      min,
      max,
      fittedChange: asNumber(entry.fittedChange ?? entry.fitted_change) ?? 0,
      bytesPerSample:
        asNumber(entry.bytesPerSample ?? entry.bytes_per_sample) ?? 0,
      bytesPerSecond:
        asNumber(entry.bytesPerSecond ?? entry.bytes_per_second) ?? null,
      verdict: asString(entry.verdict) ?? "insufficient_samples",
      leakSuspected:
        asBoolean(entry.leakSuspected ?? entry.leak_suspected) ?? false,
    };
  }
  return result;
}

function parseMemoryStacks(value: unknown): MemoryTaskStack[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const stacks: MemoryTaskStack[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    const task = asString(rec.task);
    if (!task) continue;
    stacks.push({
      task,
      samples: asNumber(rec.samples) ?? 0,
      knownByteSamples:
        asNumber(rec.knownByteSamples ?? rec.known_byte_samples) ?? 0,
      unknownUnitSamples:
        asNumber(rec.unknownUnitSamples ?? rec.unknown_unit_samples) ?? 0,
      stackFreeBytes:
        asNumber(rec.stackFreeBytes ?? rec.stack_free_bytes) ?? null,
      warning: asBoolean(rec.warning) ?? null,
      lastBytes: asNumber(rec.lastBytes ?? rec.last_bytes) ?? null,
    });
  }
  return stacks;
}

function parseMemoryFragmentation(
  value: unknown,
): MemoryFragmentationInfo | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  return {
    available: asBoolean(rec.available) ?? false,
    ratio: asNumber(rec.ratio) ?? null,
    fragmented: asBoolean(rec.fragmented) ?? null,
    freeHeap: asNumber(rec.freeHeap ?? rec.free_heap) ?? null,
    largestFreeBlock:
      asNumber(rec.largestFreeBlock ?? rec.largest_free_block) ?? null,
    reason: asString(rec.reason) ?? null,
    line: asNumber(rec.line) ?? null,
  };
}

function parseMemorySamples(value: unknown): MemoryTelemetrySampleEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const samples: MemoryTelemetrySampleEntry[] = [];
  for (let i = 0; i < value.length; i += 1) {
    const rec = asRecord(value[i]);
    if (!rec) continue;
    const metric = asString(rec.metric);
    const numValue = asNumber(rec.value);
    if (!metric || numValue === undefined) continue;
    samples.push({
      line: asNumber(rec.line) ?? i,
      metric,
      value: numValue,
      unit: asString(rec.unit) ?? "unknown",
      task: asString(rec.task) ?? null,
      elapsedSeconds:
        asNumber(rec.elapsedSeconds ?? rec.elapsed_seconds) ?? null,
    });
  }
  return samples;
}

/**
 * Normalizes an arbitrary `widget === "telemetry"` structuredContent object into
 * either {@link PowerTelemetryPayload} or {@link MemoryTelemetryPayload}.
 * Handles nested `analysis` (`lines`/`serial`/`session`), flat `ppk2` (`ampere`),
 * empty/zero-reading `analysis: null` states, and partial memory telemetry safely.
 *
 * @param raw - Untyped `toolResult.structuredContent` object.
 * @returns Normalized power or memory telemetry payload.
 */
export function parseTelemetryWidgetPayload(
  raw: unknown,
): ParsedTelemetryWidget {
  const rec = asRecord(raw) ?? {};
  const isMemory =
    rec.mode === "memory" ||
    "metrics" in rec ||
    "stacks" in rec ||
    "fragmentation" in rec ||
    "recognized" in rec;

  if (isMemory) {
    const samples = parseMemorySamples(rec.samples);
    return {
      mode: "memory",
      source: asString(rec.source) ?? "lines",
      ok: asBoolean(rec.ok) ?? null,
      recognized: asBoolean(rec.recognized) ?? samples.length > 0,
      formats: asStringArray(rec.formats),
      sampleCount:
        asNumber(rec.sampleCount ?? rec.sample_count) ?? samples.length,
      metrics: parseMemoryMetrics(rec.metrics),
      stacks: parseMemoryStacks(rec.stacks),
      fragmentation: parseMemoryFragmentation(rec.fragmentation),
      samples,
      samplesTruncated:
        asBoolean(rec.samplesTruncated ?? rec.samples_truncated) ?? false,
      unknownUnitSamples:
        asNumber(rec.unknownUnitSamples ?? rec.unknown_unit_samples) ?? 0,
      lineCount: asNumber(rec.lineCount ?? rec.line_count) ?? 0,
      summary: asString(rec.summary) ?? "",
      projectDir: asString(rec.projectDir) ?? "",
      sessionId: asString(rec.sessionId ?? rec.session_id) ?? null,
      port: asString(rec.port) ?? null,
      durationSeconds:
        asNumber(rec.durationSeconds ?? rec.duration_seconds) ?? null,
      collectionComplete:
        asBoolean(rec.collectionComplete ?? rec.collection_complete) ?? null,
    };
  }

  const explicitNullAnalysis = "analysis" in rec && rec.analysis === null;
  const statsRec = explicitNullAnalysis
    ? null
    : (asRecord(rec.analysis) ?? rec);
  const analysis = statsRec ? parsePowerAnalysis(statsRec, rec) : null;
  const source = asString(rec.source) ?? "serial";
  const ppk2Mode =
    asString(
      rec.ppk2Mode ??
        (source === "ppk2" && rec.mode !== "power" ? rec.mode : undefined),
    ) ?? null;

  return {
    mode: "power",
    source,
    ok: asBoolean(rec.ok) ?? analysis !== null,
    projectDir: asString(rec.projectDir) ?? "",
    summary: asString(rec.summary) ?? "",
    ppk2Mode,
    port: asString(rec.port) ?? null,
    dutPort: asString(rec.dutPort ?? rec.dut_port) ?? null,
    sessionId: asString(rec.sessionId ?? rec.session_id) ?? null,
    seconds: asNumber(rec.seconds) ?? null,
    rawSampleCount:
      asNumber(rec.raw_sample_count ?? rec.rawSampleCount) ?? null,
    collectionComplete:
      asBoolean(rec.collectionComplete ?? rec.collection_complete) ?? null,
    outputOffWritten:
      asBoolean(rec.output_off_written ?? rec.outputOffWritten) ?? null,
    currentLimitMa:
      asNumber(rec.current_limit_ma ?? rec.currentLimitMa) ?? null,
    voltageMv:
      analysis?.voltageMv ??
      asNumber(rec.voltage_mv ?? rec.voltageMv) ??
      null,
    provenance:
      analysis?.provenance ?? asString(rec.provenance) ?? null,
    lineCount: asNumber(rec.lineCount ?? rec.line_count) ?? null,
    unparsedLines:
      asNumber(rec.unparsedLines ?? rec.unparsed_lines) ?? null,
    error: asString(rec.error) ?? null,
    analysis,
  };
}

function parseStructuredErrors(value: unknown): PipelineStructuredError[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const list: PipelineStructuredError[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    const message = asString(rec.message) ?? asString(rec.raw);
    if (!message) continue;
    list.push({
      category: asString(rec.category) ?? "error",
      message,
      file: asString(rec.file) ?? null,
      line: asNumber(rec.line) ?? null,
      raw: asString(rec.raw) ?? message,
    });
  }
  return list;
}

function parsePipelineDiagnostic(value: unknown): PipelineDiagnosticInfo | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  const rawSev = asString(rec.severity);
  const severity: PipelineDiagnosticInfo["severity"] =
    rawSev === "info" ||
    rawSev === "warning" ||
    rawSev === "error" ||
    rawSev === "critical"
      ? rawSev
      : "info";
  return {
    stage: asString(rec.stage) ?? "unknown",
    errorType: asString(rec.errorType) ?? null,
    severity,
    summary: asString(rec.summary) ?? "",
    evidence: asStringArray(rec.evidence),
    recommendedAction: asString(rec.recommendedAction) ?? "",
    safeToAutoRetry: asBoolean(rec.safeToAutoRetry) ?? false,
    rawLogPath: asString(rec.rawLogPath) ?? null,
  };
}

function parsePipelineTestReport(value: unknown): PipelineTestReport | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  const total = asNumber(rec.total);
  const rawSuites = Array.isArray(rec.suites) ? rec.suites : [];
  if (total === undefined && rawSuites.length === 0) {
    return null;
  }
  const suites: PipelineTestSuite[] = [];
  for (const suiteRaw of rawSuites) {
    const suiteRec = asRecord(suiteRaw);
    if (!suiteRec) continue;
    const rawCases = Array.isArray(suiteRec.cases) ? suiteRec.cases : [];
    const cases: PipelineTestCase[] = [];
    for (const caseRaw of rawCases) {
      const c = asRecord(caseRaw);
      if (!c) continue;
      cases.push({
        name: asString(c.name) ?? "unnamed_case",
        status: asString(c.status) ?? "UNKNOWN",
        message: asString(c.message) ?? null,
        file: asString(c.file) ?? null,
        line: asNumber(c.line) ?? null,
      });
    }
    suites.push({
      env: asString(suiteRec.env) ?? null,
      test: asString(suiteRec.test) ?? null,
      status: asString(suiteRec.status) ?? "UNKNOWN",
      durationS: asNumber(suiteRec.duration_s ?? suiteRec.durationS) ?? 0,
      cases,
    });
  }
  return {
    total: total ?? suites.reduce((sum, s) => sum + s.cases.length, 0),
    failed: asNumber(rec.failed) ?? 0,
    errored: asNumber(rec.errored) ?? 0,
    skipped: asNumber(rec.skipped) ?? 0,
    warned: asNumber(rec.warned) ?? 0,
    durationS: asNumber(rec.duration_s ?? rec.durationS) ?? 0,
    suites,
  };
}

function inferPipelineOperation(
  rec: Record<string, unknown>,
  diagnostic: PipelineDiagnosticInfo | null,
  testReport: PipelineTestReport | null,
  testReportError: string | null,
): PipelineOperation {
  const explicitOp = asString(rec.operation);
  if (
    explicitOp === "build" ||
    explicitOp === "flash" ||
    explicitOp === "filesystem" ||
    explicitOp === "ota" ||
    explicitOp === "verify" ||
    explicitOp === "test"
  ) {
    return explicitOp;
  }
  if (
    rec.verified === true ||
    asString(rec.verificationStatus) !== undefined ||
    Array.isArray(rec.matchedExpectations) ||
    Array.isArray(rec.unmatchedExpectations) ||
    Array.isArray(rec.rejectedPatterns)
  ) {
    return "verify";
  }
  if (
    rec.target === "ota" ||
    asString(rec.target_host ?? rec.targetHost) !== undefined ||
    asString(rec.host) !== undefined ||
    rec.reachability_status !== undefined ||
    rec.reachabilityStatus !== undefined ||
    rec.firmware_sha256 !== undefined ||
    rec.firmwareSha256 !== undefined
  ) {
    return "ota";
  }
  if (rec.target === "filesystem" || rec.filesystem === true) {
    return "filesystem";
  }
  if (
    testReport !== null ||
    testReportError !== null ||
    diagnostic?.stage === "test"
  ) {
    return "test";
  }
  if (
    rec.target === "firmware" ||
    diagnostic?.stage === "upload" ||
    asString(rec.port) !== undefined
  ) {
    return "flash";
  }
  return "build";
}

/**
 * Normalizes an arbitrary `widget === "pipeline"` structuredContent object from
 * `pio_build`, `pio_flash` (USB/filesystem/OTA/verify), or `pio_test` into
 * {@link PipelineReportPayload}.
 *
 * @param raw - Untyped `toolResult.structuredContent` object.
 * @returns Normalized pipeline payload safe for rendering partial or running results.
 */
export function parsePipelineWidgetPayload(
  raw: unknown,
): PipelineReportPayload {
  const rec = asRecord(raw) ?? {};
  const diagnostic = parsePipelineDiagnostic(rec.diagnostic);
  const testReport = parsePipelineTestReport(rec.testReport);
  const testReportError = asString(rec.testReportError) ?? null;
  const operation = inferPipelineOperation(
    rec,
    diagnostic,
    testReport,
    testReportError,
  );

  const memRec = asRecord(rec.memory);
  const ramRec = asRecord(memRec?.ram);
  const flashRec = asRecord(memRec?.flash);
  const logPaths = asStringArray(rec.logPaths);

  const nextSteps = [...asStringArray(rec.nextSteps)];
  const recommendedNext = asString(rec.recommendedNextAction);
  if (recommendedNext && !nextSteps.includes(recommendedNext)) {
    nextSteps.push(recommendedNext);
  }

  return {
    operation,
    projectDir: asString(rec.projectDir) ?? "",
    environment: asString(rec.environment ?? rec.env) ?? null,
    success: asBoolean(rec.ok ?? rec.success) ?? null,
    status: asString(rec.status) ?? null,
    taskId: asString(rec.taskId) ?? null,
    pid: asNumber(rec.pid) ?? null,
    message: asString(rec.message ?? rec.summary) ?? null,
    error: asString(rec.error) ?? null,
    cacheHit: asBoolean(rec.cacheHit) ?? false,
    port: asStringOrNumber(rec.port) ?? null,
    host: asString(rec.host) ?? null,
    targetHost: asString(rec.targetHost ?? rec.target_host) ?? null,
    firmwarePath: asString(rec.firmwarePath ?? rec.firmware_path) ?? null,
    firmwareBytes: asNumber(rec.firmwareBytes ?? rec.firmware_bytes) ?? null,
    firmwareSha256: asString(rec.firmwareSha256 ?? rec.firmware_sha256) ?? null,
    elfCorrespondence:
      asString(rec.elfCorrespondence ?? rec.elf_correspondence) ?? null,
    reachable: asBoolean(rec.reachable) ?? null,
    reachabilityStatus:
      asString(rec.reachabilityStatus ?? rec.reachability_status) ?? null,
    durationSeconds: asNumber(rec.durationSeconds ?? rec.duration_s) ?? null,
    ramUsageBytes:
      asNumber(
        rec.ramUsageBytes ??
          ramRec?.usedBytes ??
          ramRec?.used_bytes ??
          memRec?.ram_bytes,
      ) ?? null,
    ramTotalBytes:
      asNumber(ramRec?.totalBytes ?? ramRec?.total_bytes) ?? null,
    flashUsageBytes:
      asNumber(
        rec.flashUsageBytes ??
          flashRec?.usedBytes ??
          flashRec?.used_bytes ??
          memRec?.flash_bytes,
      ) ?? null,
    flashTotalBytes:
      asNumber(flashRec?.totalBytes ?? flashRec?.total_bytes) ?? null,
    structuredErrors: parseStructuredErrors(rec.structuredErrors),
    errors: asStringArray(rec.errors),
    nextSteps,
    diagnostic,
    logPath:
      asString(
        rec.rawLogPath ?? rec.rawMonitorLogPath ?? rec.log_path ?? rec.logPath,
      ) ??
      diagnostic?.rawLogPath ??
      logPaths[0] ??
      null,
    output: asString(rec.output ?? rec.output_tail) ?? null,
    flashSuccess: asBoolean(rec.flashSuccess) ?? null,
    monitorSuccess: asBoolean(rec.monitorSuccess) ?? null,
    verificationStatus: asString(rec.verificationStatus) ?? null,
    matchedExpectations: asStringArray(rec.matchedExpectations),
    unmatchedExpectations: asStringArray(rec.unmatchedExpectations),
    rejectedPatterns: asStringArray(rec.rejectedPatterns),
    detectedRuntimeErrors: asStringArray(rec.detectedRuntimeErrors),
    monitorSnippet: asString(rec.monitorSnippet) ?? null,
    targetBindingDigest: asString(rec.targetBindingDigest) ?? null,
    testReport,
    testReportError,
  };
}

function extractHwidTokens(hwid: string): {
  vid: string | null;
  pid: string | null;
  serialNumber: string | null;
} {
  const vidPidMatch = /VID:PID=([0-9A-Fa-f]{4}):([0-9A-Fa-f]{4})/i.exec(hwid);
  const vid =
    vidPidMatch?.[1]?.toUpperCase() ??
    /VID=([0-9A-Fa-f]{4})/i.exec(hwid)?.[1]?.toUpperCase() ??
    null;
  const pid =
    vidPidMatch?.[2]?.toUpperCase() ??
    /PID=([0-9A-Fa-f]{4})/i.exec(hwid)?.[1]?.toUpperCase() ??
    null;
  const serialNumber = /SER=([^\s]+)/i.exec(hwid)?.[1] ?? null;
  return { vid, pid, serialNumber };
}

function formatClaimLabel(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  const owner = asString(rec.sessionId ?? rec.owner ?? rec.operation);
  const pid = asNumber(rec.pid);
  if (owner && pid !== undefined) {
    return `${owner} (PID ${pid})`;
  }
  if (owner) {
    return owner;
  }
  if (pid !== undefined) {
    return `PID ${pid}`;
  }
  return "claimed";
}

function parseDeviceEntries(value: unknown): DeviceEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const devices: DeviceEntry[] = [];
  for (const item of value) {
    const rec = asRecord(item);
    if (!rec) continue;
    const port = asString(rec.port);
    if (!port) continue;
    const hwid = asString(rec.hwid) ?? "";
    const tokens = extractHwidTokens(hwid);
    devices.push({
      port,
      description: asString(rec.description) ?? "",
      hwid,
      detectedBoard: asString(rec.detectedBoard) ?? null,
      claim: formatClaimLabel(rec.claim),
      vid: tokens.vid,
      pid: tokens.pid,
      serialNumber: tokens.serialNumber,
      isTtyAlias: /^\/dev\/tty\./i.test(port.trim()),
    });
  }
  return devices;
}

function parseTargetResolution(value: unknown): DevicesTargetResolution | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  const bindingRec = asRecord(rec.binding);
  const rawCandidates = Array.isArray(rec.candidates) ? rec.candidates : [];
  const candidates: DevicesTargetCandidate[] = [];
  for (const item of rawCandidates) {
    const c = asRecord(item);
    if (!c) continue;
    candidates.push({
      environment: asString(c.environment) ?? null,
      board: asString(c.board) ?? null,
      port: asString(c.port) ?? null,
      description: asString(c.description) ?? null,
      deviceFingerprint: asString(c.deviceFingerprint) ?? null,
    });
  }
  return {
    success: asBoolean(rec.success) ?? false,
    status: asString(rec.status) ?? "unavailable",
    confidence: asString(rec.confidence) ?? "none",
    projectDir: asString(rec.projectDir) ?? "",
    environment: asString(rec.environment) ?? null,
    board: asString(rec.board) ?? null,
    port: asString(rec.port) ?? null,
    bindingDigest: asString(bindingRec?.digest) ?? null,
    bindingExpiresAt: asString(bindingRec?.expiresAt) ?? null,
    candidates,
    summary: asString(rec.summary) ?? "",
    nextSteps: asStringArray(rec.nextSteps),
  };
}

function parseSpoolerEntries(value: unknown): DevicesSpoolerEntry[] {
  const rec = asRecord(value);
  if (!rec) {
    return [];
  }
  const entries: DevicesSpoolerEntry[] = [];
  for (const [port, raw] of Object.entries(rec)) {
    const entry = asRecord(raw);
    if (!entry) continue;
    entries.push({
      port,
      baudRate: asNumber(entry.baudRate) ?? null,
      environment: asString(entry.environment) ?? null,
      logFile: asString(entry.logFile) ?? null,
      taskId: asString(entry.taskId) ?? null,
      projectDir: asString(entry.projectDir) ?? null,
      startedAt: asString(entry.startedAt) ?? null,
      lastActivityAt: asString(entry.lastActivityAt) ?? null,
    });
  }
  return entries.sort((a, b) => a.port.localeCompare(b.port));
}

function parseDevicesLockState(value: unknown): DevicesLockState {
  const rec = asRecord(value);
  if (!rec) {
    return {
      isLocked: false,
      sessionId: null,
      reason: null,
      lockedAt: null,
      pid: null,
    };
  }
  return {
    isLocked: asBoolean(rec.isLocked) ?? false,
    sessionId: asString(rec.sessionId) ?? null,
    reason: asString(rec.reason) ?? null,
    lockedAt: asNumber(rec.lockedAt) ?? null,
    pid: asNumber(rec.pid) ?? null,
  };
}

function parsePortDiagnosis(value: unknown): DevicesPortDiagnosis | null {
  const rec = asRecord(value);
  if (!rec) {
    return null;
  }
  const permRec = asRecord(rec.permission);
  const rawHolders = Array.isArray(rec.held_by_processes ?? rec.heldByProcesses)
    ? ((rec.held_by_processes ?? rec.heldByProcesses) as unknown[])
    : [];
  const heldByProcesses: DevicesPortHolder[] = [];
  for (const item of rawHolders) {
    const h = asRecord(item);
    const pid = h ? asNumber(h.pid) : undefined;
    if (!h || pid === undefined) continue;
    heldByProcesses.push({
      pid,
      command: asString(h.command) ?? null,
    });
  }
  return {
    port: asString(rec.port) ?? null,
    hint: asString(rec.hint) ?? null,
    diagnosisStatus:
      asString(rec.diagnosis_status ?? rec.diagnosisStatus) ?? "unknown",
    exists: asBoolean(rec.exists) ?? null,
    inDeviceList: asBoolean(rec.in_device_list ?? rec.inDeviceList) ?? null,
    permission: permRec
      ? {
          readable: Boolean(permRec.readable),
          writable: Boolean(permRec.writable),
        }
      : null,
    heldByProcesses,
    processCheck: asString(rec.process_check ?? rec.processCheck) ?? null,
    processCheckComplete:
      asBoolean(rec.process_check_complete ?? rec.processCheckComplete) ?? null,
    platform: asString(rec.platform) ?? null,
  };
}

/**
 * Normalizes an arbitrary `widget === "devices"` structuredContent object from
 * `pio_devices` into {@link DevicesWidgetPayload}.
 *
 * @param raw - Untyped `toolResult.structuredContent` object.
 * @returns Normalized serial device matrix, custody state, target resolution, and port diagnosis.
 */
export function parseDevicesWidgetPayload(
  raw: unknown,
): DevicesWidgetPayload {
  const rec = asRecord(raw) ?? {};
  const devices = parseDeviceEntries(rec.devices);
  const targetResolution = parseTargetResolution(rec.targetResolution);
  return {
    devices,
    count: asNumber(rec.count) ?? devices.length,
    projectDir: asString(rec.projectDir) ?? targetResolution?.projectDir ?? null,
    environment:
      asString(rec.environment) ?? targetResolution?.environment ?? null,
    targetResolution,
    spoolers: parseSpoolerEntries(rec.spoolers),
    lockState: parseDevicesLockState(rec.lockState),
    portDiagnosis: parsePortDiagnosis(rec.portDiagnosis),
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
