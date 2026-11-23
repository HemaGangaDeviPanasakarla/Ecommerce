/**
 * React Hook for WebMCP Tool Lifecycle Management
 * Registers and cleans up tools using AbortController compliant with the WebMCP spec.
 */

import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppDispatch } from '../hooks';
import { store } from '../store';
import { initializeWebMCP, webMCPRegistry } from './registry';
import { createProductTools } from './tools/productTools';
import { createCartTools } from './tools/cartTools';
import { createCheckoutTools } from './tools/checkoutTools';

const TOOL_NAMES_EVENT = 'webmcp:ready';

function announceTools(toolCount: number, tools: string[]): void {
  (window as any).__WEBMCP_READY__ = toolCount > 0;
  document.dispatchEvent(
    new CustomEvent(TOOL_NAMES_EVENT, {
      detail: { toolCount, tools },
    })
  );
}

export function useWebMCP() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();

  useEffect(() => {
    // Ensure WebMCP is globally initialized on document, navigator, and window
    initializeWebMCP();

    // Create an AbortController for lifecycle cleanup
    const abortController = new AbortController();
    const { signal } = abortController;

    const productTools = createProductTools({
      dispatch,
      getState: () => store.getState(),
      navigate,
    });
    const cartTools = createCartTools({
      dispatch,
      getState: () => store.getState(),
    });
    const checkoutTools = createCheckoutTools({
      dispatch,
      getState: () => store.getState(),
      navigate,
    });

    const allTools = [...productTools, ...cartTools, ...checkoutTools];
    const toolNames = allTools.map((tool) => tool.name);

    // Register each tool with the AbortSignal
    Promise.all(
      allTools.map((tool) =>
        webMCPRegistry.registerTool(tool, { signal }).catch((err) => {
          console.error(`Failed to register WebMCP tool ${tool.name}:`, err);
        })
      )
    ).then(() => {
      if (signal.aborted) return;
      console.log(
        `%c[WebMCP]%c Successfully registered ${allTools.length} tools:`,
        'color: #0ea5e9; font-weight: bold;',
        'color: inherit;',
        toolNames
      );
      announceTools(allTools.length, toolNames);
    });

    return () => {
      // Abort signal automatically triggers unregistration of all tools
      abortController.abort();
      announceTools(0, []);
    };
  }, [dispatch, navigate]);
}
