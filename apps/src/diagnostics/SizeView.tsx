/**
 * Firmware ELF Size & Symbol Footprint Diagnostic View
 * Renders `pio_size_report` metrics (ELF SHA-256 badge, memory source, Flash/RAM
 * gauges or GNU size estimates, proportional ELF section bars, and `topFiles` summary)
 * plus a debounced, paginated symbol browser backed by `pio_app_query_size_symbols`
 * via `RpcQueue.enqueueInteractive`.
 *
 * Provides:
 * - SizeViewProps: Component props for `<SizeView />`.
 * - SizeView: React component rendering firmware size breakdown and symbol browser.
 */

import type { App } from "@modelcontextprotocol/ext-apps";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type JSX,
} from "react";
import { openWorkspaceFile, type RpcQueue } from "../shared/bridge";
import {
  extractDiagnosticsErrorMessage,
  formatByteCount,
  formatFileLocation,
  isAbsoluteFilePath,
  parseQuerySizeSymbolsPayload,
  type SizeMemoryRegion,
  type SizeReportPayload,
  type SizeSymbolEntry,
} from "./types";

const DEFAULT_PAGE_LIMIT = 50;
const DEFAULT_SEARCH_DEBOUNCE_MS = 250;
const SECTION_OPTIONS = [
  { value: "all", label: "All sections" },
  { value: "code", label: "code (.text)" },
  { value: "rodata", label: "rodata (.rodata)" },
  { value: "data", label: "data (.data)" },
  { value: "bss", label: "bss (.bss)" },
  { value: "weak", label: "weak" },
  { value: "common", label: "common" },
  { value: "other", label: "other" },
] as const;

/**
 * Props accepted by {@link SizeView}.
 */
export interface SizeViewProps {
  app: App | null; // Connected MCP App instance
  queue: RpcQueue; // Shared bounded RPC queue for interactive symbol queries
  payload: SizeReportPayload; // Normalized pio_size_report payload
  isGlobalSurface: boolean; // True when rendered in capability-restricted global sidebar
  searchDebounceMs?: number; // Debounce interval for live symbol search input
}

interface PathFallbackState {
  location: string;
  copied: boolean;
}

function joinWorkspacePath(projectDir: string, relPath: string): string {
  const trimmedBase = projectDir.replace(/[\\/]+$/, "");
  const sep = trimmedBase.includes("\\") ? "\\" : "/";
  const cleanRel = relPath.replace(/^[\\/]+/, "");
  return `${trimmedBase}${sep}${cleanRel}`;
}

function getGaugeClass(percent: number): string {
  if (percent >= 90) return "agy-diag-gauge-fill--danger";
  if (percent >= 75) return "agy-diag-gauge-fill--warning";
  return "agy-diag-gauge-fill--ok";
}

function renderMemoryGauge(
  label: string,
  region: SizeMemoryRegion | null | undefined,
  estimateBytes: number | undefined,
): JSX.Element {
  if (region) {
    const clampedPct = Math.min(100, Math.max(0, region.percent));
    return (
      <div className="agy-diag-gauge-card">
        <div className="agy-diag-gauge-head">
          <span className="agy-panel-title">{label}</span>
          <span className="agy-mono agy-diag-gauge-pct">
            {region.percent.toFixed(1)}%
          </span>
        </div>
        <div
          className="agy-diag-gauge-track"
          role="progressbar"
          aria-label={`${label} usage`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Number(region.percent.toFixed(1))}
        >
          <div
            className={`agy-diag-gauge-fill ${getGaugeClass(region.percent)}`}
            style={{ width: `${clampedPct}%` }}
          />
        </div>
        <div className="agy-subtitle agy-mono">
          {formatByteCount(region.usedBytes)} /{" "}
          {formatByteCount(region.totalBytes)}
        </div>
      </div>
    );
  }

  return (
    <div className="agy-diag-gauge-card">
      <div className="agy-diag-gauge-head">
        <span className="agy-panel-title">{label} (Estimate)</span>
        <span className="agy-badge agy-badge--warning">No capacity limit</span>
      </div>
      <div className="agy-mono agy-diag-estimate-val">
        {estimateBytes !== undefined ? formatByteCount(estimateBytes) : "N/A"}
      </div>
    </div>
  );
}

/**
 * Interactive ELF size breakdown and symbol browser powered by `pio_size_report`
 * and `pio_app_query_size_symbols`.
 *
 * @param props - Connected app, RpcQueue, normalized size report, and options.
 * @returns Size diagnostic view with gauges, section bars, file summary, and symbol query table.
 */
export function SizeView({
  app,
  queue,
  payload,
  isGlobalSurface,
  searchDebounceMs = DEFAULT_SEARCH_DEBOUNCE_MS,
}: SizeViewProps): JSX.Element {
  const [query, setQuery] = useState<string>(payload.filter ?? "");
  const [section, setSection] = useState<string>("all");
  const [offset, setOffset] = useState<number>(0);
  const [limit, setLimit] = useState<number>(DEFAULT_PAGE_LIMIT);
  const [symbols, setSymbols] = useState<SizeSymbolEntry[]>(payload.topSymbols);
  const [totalMatched, setTotalMatched] = useState<number>(payload.symbolCount);
  const [loadingSymbols, setLoadingSymbols] = useState<boolean>(false);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [pathFallback, setPathFallback] = useState<PathFallbackState | null>(
    null,
  );

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeqRef = useRef<number>(0);

  useEffect(() => {
    setQuery(payload.filter ?? "");
    setSection("all");
    setOffset(0);
    setLimit(DEFAULT_PAGE_LIMIT);
    setSymbols(payload.topSymbols);
    setTotalMatched(payload.symbolCount);
    setQueryError(null);
    setPathFallback(null);
  }, [payload]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const elfSha = payload.elf?.sha256 ?? payload.elfSha256;
  const validExpectedSha =
    elfSha && /^[a-fA-F0-9]{64}$/.test(elfSha) ? elfSha : undefined;

  const runSymbolQuery = useCallback(
    async (
      nextQuery: string,
      nextSection: string,
      nextOffset: number,
    ): Promise<void> => {
      if (!app || !payload.projectDir || !payload.environment) {
        return;
      }

      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      setLoadingSymbols(true);
      setQueryError(null);

      const trimmedQuery = nextQuery.trim();
      const args: Record<string, unknown> = {
        projectDir: payload.projectDir,
        environment: payload.environment,
        offset: nextOffset,
        limit: DEFAULT_PAGE_LIMIT,
      };
      if (trimmedQuery.length > 0) {
        args.query = trimmedQuery;
      }
      if (nextSection !== "all") {
        args.section = nextSection;
      }
      if (validExpectedSha) {
        args.expectedElfSha256 = validExpectedSha;
      }

      try {
        const rawResult = await queue.callServerTool(
          app,
          {
            name: "pio_app_query_size_symbols",
            arguments: args,
          },
          "interactive",
        );

        if (seq !== requestSeqRef.current) {
          return;
        }

        if (rawResult.isError) {
          setQueryError(
            extractDiagnosticsErrorMessage(
              rawResult,
              "Failed to query ELF symbols.",
            ),
          );
          return;
        }

        const parsed = parseQuerySizeSymbolsPayload(
          rawResult.structuredContent,
        );
        if (!parsed) {
          setQueryError("Received malformed symbol query payload.");
          return;
        }

        setSymbols(parsed.symbols);
        setTotalMatched(parsed.totalMatched);
        setOffset(parsed.offset);
        setLimit(parsed.limit > 0 ? parsed.limit : DEFAULT_PAGE_LIMIT);
      } catch (error: unknown) {
        if (seq !== requestSeqRef.current) {
          return;
        }
        setQueryError(
          error instanceof Error ? error.message : String(error),
        );
      } finally {
        if (seq === requestSeqRef.current) {
          setLoadingSymbols(false);
        }
      }
    },
    [app, payload.environment, payload.projectDir, queue, validExpectedSha],
  );

  const handleSearchChange = (event: ChangeEvent<HTMLInputElement>): void => {
    const nextValue = event.target.value;
    setQuery(nextValue);

    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
    }

    if (searchDebounceMs <= 0) {
      void runSymbolQuery(nextValue, section, 0);
      return;
    }

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      void runSymbolQuery(nextValue, section, 0);
    }, searchDebounceMs);
  };

  const handleSectionChange = (event: ChangeEvent<HTMLSelectElement>): void => {
    const nextSection = event.target.value;
    setSection(nextSection);
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    void runSymbolQuery(query, nextSection, 0);
  };

  const handleOpenFile = async (
    rawFile: string,
    line: number | null,
  ): Promise<void> => {
    const targetPath = isAbsoluteFilePath(rawFile)
      ? rawFile
      : payload.projectDir
        ? joinWorkspacePath(payload.projectDir, rawFile)
        : rawFile;
    const location = formatFileLocation(targetPath, line);
    const opened = await openWorkspaceFile(app, targetPath);
    if (opened) {
      setPathFallback(null);
      return;
    }
    setPathFallback({ location, copied: false });
  };

  const handleCopyFallback = async (): Promise<void> => {
    if (!pathFallback) {
      return;
    }
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pathFallback.location);
      }
      setPathFallback({ ...pathFallback, copied: true });
    } catch {
      setPathFallback({ ...pathFallback, copied: false });
    }
  };

  const maxSectionSize = payload.sections.reduce(
    (max, item) => (item.size > max ? item.size : max),
    1,
  );
  const canQueryServer = Boolean(app && payload.projectDir && payload.environment);
  const canPrev = canQueryServer && offset > 0 && !loadingSymbols;
  const canNext =
    canQueryServer && offset + symbols.length < totalMatched && !loadingSymbols;
  const rangeStart = totalMatched === 0 || symbols.length === 0 ? 0 : offset + 1;
  const rangeEnd = offset + symbols.length;

  return (
    <div className="agy-diag-view" data-testid="size-view">
      <section className="agy-card">
        <div className="agy-header">
          <div className="agy-diag-title-group">
            <h1 className="agy-title">Firmware Size Report</h1>
            {payload.environment && (
              <span className="agy-badge agy-badge--info">
                {payload.environment}
              </span>
            )}
            <span
              className={`agy-badge ${
                payload.memorySource === "platformio"
                  ? "agy-badge--success"
                  : "agy-badge--warning"
              }`}
            >
              {payload.memorySource === "platformio"
                ? "platformio"
                : "estimate_from_size"}
            </span>
          </div>

          <div className="agy-diag-badges">
            {elfSha && (
              <span
                className="agy-badge agy-mono"
                title={`ELF SHA-256: ${elfSha}`}
              >
                ELF {elfSha.slice(0, 12)}
              </span>
            )}
            {isGlobalSurface && (
              <span className="agy-badge">Global Surface</span>
            )}
          </div>
        </div>

        <div className="agy-diag-gauge-grid">
          {renderMemoryGauge(
            "Flash",
            payload.memory?.flash,
            payload.totals?.flashEstimate,
          )}
          {renderMemoryGauge(
            "RAM",
            payload.memory?.ram,
            payload.totals?.ramEstimate,
          )}
        </div>

        {payload.totals && (
          <div className="agy-diag-meta-row">
            <span className="agy-badge agy-mono">
              .text: {formatByteCount(payload.totals.text)}
            </span>
            <span className="agy-badge agy-mono">
              .data: {formatByteCount(payload.totals.data)}
            </span>
            <span className="agy-badge agy-mono">
              .bss: {formatByteCount(payload.totals.bss)}
            </span>
          </div>
        )}
      </section>

      {pathFallback && (
        <section
          className="agy-card agy-diag-path-fallback"
          aria-label="Copyable File Location Fallback"
        >
          <span className="agy-subtitle">
            Side-pane jump unavailable; copy path manually:
          </span>
          <code className="agy-mono agy-diag-fallback-code">
            {pathFallback.location}
          </code>
          <button
            type="button"
            className="agy-btn agy-btn--xs"
            onClick={() => void handleCopyFallback()}
          >
            {pathFallback.copied ? "Copied" : "Copy Path"}
          </button>
        </section>
      )}

      {payload.sections.length > 0 && (
        <section className="agy-card" aria-label="ELF Sections">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">
              ELF Sections ({payload.sections.length})
            </h2>
          </div>
          <div className="agy-diag-section-bars">
            {payload.sections.map((sec) => {
              const pct = Math.max(2, Math.round((sec.size / maxSectionSize) * 100));
              return (
                <div key={`${sec.section}-${sec.address}`} className="agy-diag-bar-row">
                  <div className="agy-diag-bar-meta">
                    <span className="agy-mono agy-diag-bar-name">
                      {sec.section}
                    </span>
                    <span className="agy-badge">{sec.region}</span>
                    <span className="agy-mono agy-diag-bar-size">
                      {formatByteCount(sec.size)}
                    </span>
                  </div>
                  <div className="agy-diag-bar-track">
                    <div
                      className={`agy-diag-bar-fill agy-diag-bar-fill--${sec.region}`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {payload.topFiles.length > 0 && (
        <section className="agy-card" aria-label="Top Source Files">
          <div className="agy-panel-header">
            <h2 className="agy-panel-title">
              Top Source Files ({payload.topFiles.length})
            </h2>
          </div>
          <ul className="agy-diag-file-list">
            {payload.topFiles.map((fileEntry) => {
              const clickable =
                fileEntry.file !== "<no debug info>" &&
                (isAbsoluteFilePath(fileEntry.file) || Boolean(payload.projectDir));
              return (
                <li key={fileEntry.file} className="agy-diag-file-row">
                  <div className="agy-diag-file-main">
                    {clickable ? (
                      <button
                        type="button"
                        className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                        onClick={() => void handleOpenFile(fileEntry.file, null)}
                      >
                        {fileEntry.file}
                      </button>
                    ) : (
                      <span className="agy-mono">{fileEntry.file}</span>
                    )}
                    <span className="agy-mono agy-diag-bar-size">
                      {formatByteCount(fileEntry.size)}
                    </span>
                  </div>
                  <div className="agy-diag-file-sub agy-mono">
                    {fileEntry.symbols} sym · code {fileEntry.code} B · rodata{" "}
                    {fileEntry.rodata} B · data {fileEntry.data} B · bss{" "}
                    {fileEntry.bss} B
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="agy-card" aria-label="ELF Symbol Browser">
        <div className="agy-panel-header">
          <h2 className="agy-panel-title">
            Symbols ({totalMatched} matched)
          </h2>
          <div className="agy-diag-symbol-controls">
            <input
              type="search"
              className="agy-input"
              aria-label="Filter symbols"
              placeholder="Filter symbols or files..."
              value={query}
              onChange={handleSearchChange}
            />
            <select
              className="agy-select"
              aria-label="Filter by section"
              value={section}
              onChange={handleSectionChange}
            >
              {SECTION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {queryError && <p className="agy-error-note">{queryError}</p>}

        {symbols.length === 0 ? (
          <p className="agy-empty-note">
            {loadingSymbols
              ? "Querying ELF symbols..."
              : "No symbols match the current filter."}
          </p>
        ) : (
          <ul className="agy-diag-symbol-list">
            {symbols.map((sym, idx) => {
              const loc = formatFileLocation(sym.file, sym.line);
              const canJump = isAbsoluteFilePath(sym.file);
              return (
                <li
                  key={`${sym.address}-${sym.name}-${idx}`}
                  className="agy-diag-symbol-row"
                >
                  <div className="agy-diag-symbol-top">
                    <span className="agy-mono agy-diag-symbol-name">
                      {sym.name}
                    </span>
                    <div className="agy-diag-symbol-badges">
                      <span className="agy-badge agy-mono">{sym.kind}</span>
                      <span className="agy-mono agy-diag-bar-size">
                        {formatByteCount(sym.size)}
                      </span>
                    </div>
                  </div>
                  <div className="agy-diag-symbol-bottom">
                    <span className="agy-mono agy-diag-addr">{sym.address}</span>
                    {canJump && sym.file ? (
                      <button
                        type="button"
                        className="agy-btn agy-btn--xs agy-mono agy-diag-file-link"
                        onClick={() =>
                          void handleOpenFile(sym.file!, sym.line)
                        }
                      >
                        {loc}
                      </button>
                    ) : (
                      <span className="agy-mono agy-diag-file-muted">{loc}</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="agy-diag-pagination">
          <span className="agy-subtitle agy-mono">
            Showing {rangeStart}–{rangeEnd} of {totalMatched}
          </span>
          <div className="agy-diag-pagination-btns">
            <button
              type="button"
              className="agy-btn agy-btn--xs"
              disabled={!canPrev}
              onClick={() =>
                void runSymbolQuery(query, section, Math.max(0, offset - limit))
              }
            >
              Prev
            </button>
            <button
              type="button"
              className="agy-btn agy-btn--xs"
              disabled={!canNext}
              onClick={() =>
                void runSymbolQuery(query, section, offset + limit)
              }
            >
              Next
            </button>
          </div>
        </div>
      </section>

      {payload.notes.length > 0 && (
        <section className="agy-card" aria-label="Accounting Notes">
          <ul className="agy-diag-notes-list">
            {payload.notes.map((note, idx) => (
              <li key={idx} className="agy-subtitle">
                {note}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
