/**
 * Antigravity Host Context & Theme Synchronization Hook
 * Instantiates the `@modelcontextprotocol/ext-apps` `App`, registers all tool and
 * theme notification handlers prior to `app.connect()`, applies Antigravity document
 * theme and host CSS custom properties, and exposes surface capabilities.
 *
 * Provides:
 * - UseAgyHostContextOptions: Configuration options for `useAgyHostContext`.
 * - AgyHostContextState: Reactive connection, host context, tool lifecycle, and surface flags.
 * - applyThemeFromHostContext: Applies `theme` and `styles.variables` to `document.documentElement`.
 * - useAgyHostContext: React hook managing the MCP App lifecycle and theme sync.
 */

import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiAppCapabilities,
  type McpUiHostCapabilities,
  type McpUiHostContext,
  type McpUiToolInputNotification,
  type McpUiToolResultNotification,
} from "@modelcontextprotocol/ext-apps";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { Implementation } from "@modelcontextprotocol/sdk/types.js";
import { useEffect, useRef, useState } from "react";

/**
 * Configuration options accepted by {@link useAgyHostContext}.
 */
export interface UseAgyHostContextOptions {
  appInfo: Implementation; // Application name and version reported in ui/initialize
  capabilities?: McpUiAppCapabilities; // Optional MCP App client capabilities
  autoResize?: boolean; // Whether ResizeObserver auto-resize is enabled (default true)
  transport?: Transport; // Optional custom transport override (primarily for tests)
}

/**
 * Reactive MCP App connection, lifecycle, and Antigravity surface state.
 */
export interface AgyHostContextState {
  app: App | null; // Created MCP App instance
  isConnected: boolean; // True once ui/initialize handshake succeeds
  error: Error | null; // Connection/handshake error when connect() fails
  hostContext: McpUiHostContext | undefined; // Latest merged host context
  capabilities: McpUiHostCapabilities | undefined; // Host capabilities from ui/initialize
  toolInput: McpUiToolInputNotification["params"] | undefined; // Latest tool arguments
  toolResult: McpUiToolResultNotification["params"] | undefined; // Latest tool execution result
  toolCancelledReason: string | undefined; // Cancellation reason if host cancelled tool call
  isGlobalSurface: boolean; // True when connected and host lacks message + updateModelContext
}

/**
 * Applies Antigravity host theme (`light`/`dark`) and CSS variables to `document.documentElement`.
 *
 * @param ctx - Full or partial `McpUiHostContext` received on connect or `hostcontextchanged`.
 */
export function applyThemeFromHostContext(
  ctx: McpUiHostContext | undefined,
): void {
  if (!ctx) {
    return;
  }
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

/**
 * React hook managing MCP App initialization, host theme synchronization, and
 * tool lifecycle notifications (`ontoolinput`, `ontoolresult`, `ontoolcancelled`,
 * `onhostcontextchanged`), registering all handlers BEFORE `app.connect()`.
 *
 * @param options - App identification, capabilities, autoResize, and optional transport.
 * @returns Reactive {@link AgyHostContextState} consumed by Cockpit and Diagnostics UIs.
 */
export function useAgyHostContext(
  options: UseAgyHostContextOptions,
): AgyHostContextState {
  const [app, setApp] = useState<App | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [hostContext, setHostContext] = useState<McpUiHostContext | undefined>(
    undefined,
  );
  const [capabilities, setCapabilities] = useState<
    McpUiHostCapabilities | undefined
  >(undefined);
  const [toolInput, setToolInput] = useState<
    McpUiToolInputNotification["params"] | undefined
  >(undefined);
  const [toolResult, setToolResult] = useState<
    McpUiToolResultNotification["params"] | undefined
  >(undefined);
  const [toolCancelledReason, setToolCancelledReason] = useState<
    string | undefined
  >(undefined);

  const isMountedRef = useRef(false);
  const appRef = useRef<App | null>(null);
  const connectStartedRef = useRef(false);
  const initialOptionsRef = useRef(options);

  useEffect(() => {
    isMountedRef.current = true;

    let instance = appRef.current;
    if (!instance) {
      const initOpts = initialOptionsRef.current;
      instance = new App(initOpts.appInfo, initOpts.capabilities ?? {}, {
        autoResize: initOpts.autoResize ?? true,
      });

      // Register all notification handlers BEFORE connect() so initial events are never missed.
      instance.ontoolinput = (params) => {
        if (!isMountedRef.current) return;
        setToolInput(params);
        setToolCancelledReason(undefined);
      };

      instance.ontoolresult = (params) => {
        if (!isMountedRef.current) return;
        setToolResult(params);
        setToolCancelledReason(undefined);
      };

      instance.ontoolcancelled = (params) => {
        if (!isMountedRef.current) return;
        setToolCancelledReason(params.reason ?? "Cancelled");
      };

      instance.onhostcontextchanged = (ctx) => {
        applyThemeFromHostContext(ctx);
        if (!isMountedRef.current) return;
        setHostContext((prev) => ({ ...prev, ...ctx }));
      };

      appRef.current = instance;
      setApp(instance);
    }

    if (!connectStartedRef.current) {
      connectStartedRef.current = true;
      const transport = initialOptionsRef.current.transport;

      instance
        .connect(transport)
        .then(() => {
          const initialContext = instance?.getHostContext();
          const hostCaps = instance?.getHostCapabilities();
          applyThemeFromHostContext(initialContext);
          if (!isMountedRef.current) return;
          setHostContext(initialContext);
          setCapabilities(hostCaps);
          setIsConnected(true);
          setError(null);
        })
        .catch((err: unknown) => {
          if (!isMountedRef.current) return;
          setError(err instanceof Error ? err : new Error(String(err)));
        });
    }

    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const isGlobalSurface =
    isConnected && !capabilities?.message && !capabilities?.updateModelContext;

  return {
    app,
    isConnected,
    error,
    hostContext,
    capabilities,
    toolInput,
    toolResult,
    toolCancelledReason,
    isGlobalSurface,
  };
}
