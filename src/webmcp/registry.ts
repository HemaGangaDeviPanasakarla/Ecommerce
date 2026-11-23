/**
 * WebMCP Registry Implementation
 * Handles tool lifecycle, AbortSignal cleanups, duplicate prevention, and native browser delegation.
 */

import type {
  ModelContext,
  ModelContextExecuteToolOptions,
  ModelContextRegisterToolOptions,
  RegisteredTool,
  WebMCPAnnotations,
  WebMCPTool,
  WebMCPToolExecuteOptions,
} from './types';

const TOOL_NAME_PATTERN = /^[A-Za-z0-9_.-]+$/;

interface ToolEntry {
  tool: WebMCPTool;
  cleanup?: () => void;
}

function assertValidTool(tool: WebMCPTool): void {
  if (!tool || typeof tool !== 'object') {
    throw new Error('Invalid WebMCP tool definition: expected an object.');
  }
  if (
    typeof tool.name !== 'string' ||
    tool.name.length < 1 ||
    tool.name.length > 128 ||
    !TOOL_NAME_PATTERN.test(tool.name)
  ) {
    throw new Error(
      `Invalid WebMCP tool name "${String(tool.name)}": must be 1-128 characters and match /^[A-Za-z0-9_.-]+$/.`
    );
  }
  if (typeof tool.description !== 'string' || tool.description.trim().length === 0) {
    throw new Error(`Invalid WebMCP tool "${tool.name}": description must be a non-empty string.`);
  }
  if (typeof tool.execute !== 'function') {
    throw new Error(`Invalid WebMCP tool "${tool.name}": execute must be a function.`);
  }
}

function normalizeAnnotations(tool: WebMCPTool): Required<WebMCPAnnotations> {
  return {
    readOnlyHint: tool.annotations?.readOnlyHint ?? tool.readOnlyHint ?? false,
    untrustedContentHint: tool.annotations?.untrustedContentHint ?? false,
    consequentialHint: tool.annotations?.consequentialHint ?? tool.consequentialHint ?? false,
    debugging: tool.annotations?.debugging ?? false,
  };
}

class WebMCPRegistry extends EventTarget implements ModelContext {
  private tools = new Map<string, ToolEntry>();

  constructor() {
    super();
    this.registerTool = this.registerTool.bind(this);
    this.getTools = this.getTools.bind(this);
    this.executeTool = this.executeTool.bind(this);
  }

  async registerTool(tool: WebMCPTool, options?: ModelContextRegisterToolOptions): Promise<void> {
    assertValidTool(tool);

    // Clean up any previous registration under the same name to prevent duplicates
    this.unregisterTool(tool.name);

    if (options?.signal?.aborted) return;

    let cleanup: (() => void) | undefined;

    if (options?.signal) {
      const signal = options.signal;
      const onAbort = () => this.unregisterTool(tool.name);
      signal.addEventListener('abort', onAbort, { once: true });
      cleanup = () => signal.removeEventListener('abort', onAbort);
    }

    this.tools.set(tool.name, { tool, cleanup });
    this.dispatchEvent(new Event('toolchange'));

    const nativeTool: WebMCPTool = {
      name: tool.name,
      ...(tool.title ? { title: tool.title } : {}),
      description: tool.description,
      inputSchema: tool.inputSchema,
      ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
      annotations: normalizeAnnotations(tool),
      execute: async (input: any, ctx?: WebMCPToolExecuteOptions) => {
        console.log(`[WebMCP Invocation] Tool "${tool.name}" called with:`, input);
        return await tool.execute(input, ctx);
      },
    };

    const candidates: Array<{ label: string; context: ModelContext | undefined }> = [];
    if (typeof document !== 'undefined') {
      candidates.push({ label: 'document', context: document.modelContext });
    }
    if (typeof navigator !== 'undefined') {
      candidates.push({ label: 'navigator', context: navigator.modelContext });
    }
    if (typeof window !== 'undefined') {
      candidates.push({ label: 'window', context: window.modelContext });
    }

    const seen = new Set<ModelContext>();
    for (const { label, context } of candidates) {
      if (!context || context === this || seen.has(context)) continue;
      if (typeof context.registerTool !== 'function') continue;
      seen.add(context);
      try {
        await context.registerTool(nativeTool, options);
      } catch (err) {
        const aborted = options?.signal?.aborted || (err as { name?: string })?.name === 'AbortError';
        if (aborted) continue;
        console.warn(`[WebMCP] Native ${label}.modelContext.registerTool failed for ${tool.name}:`, err);
      }
    }
  }

  private unregisterTool(name: string): boolean {
    const entry = this.tools.get(name);
    if (!entry) return false;
    entry.cleanup?.();
    const removed = this.tools.delete(name);
    if (removed) {
      this.dispatchEvent(new Event('toolchange'));
    }
    return removed;
  }

  async getTools(): Promise<RegisteredTool[]> {
    return Array.from(this.tools.values())
      .map((entry) => entry.tool)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((tool) => ({
        name: tool.name,
        title: tool.title ?? null,
        description: tool.description,
        inputSchema: tool.inputSchema,
        ...(tool.outputSchema ? { outputSchema: tool.outputSchema } : {}),
        annotations: normalizeAnnotations(tool),
      }));
  }

  async executeTool(
    toolOrName: RegisteredTool | string,
    input: Record<string, any> = {},
    options?: ModelContextExecuteToolOptions
  ): Promise<string> {
    const name = typeof toolOrName === 'string' ? toolOrName : toolOrName?.name;
    const available = Array.from(this.tools.keys()).join(', ') || '(none)';

    if (!name) {
      throw new Error(`Invalid WebMCP tool reference. Available tools: ${available}`);
    }

    const entry = this.tools.get(name);
    if (!entry) {
      throw new Error(`WebMCP tool "${name}" not found. Available tools: ${available}`);
    }

    const result = await entry.tool.execute(input, { signal: options?.signal });
    return JSON.stringify(result === undefined ? null : result);
  }
}

export const webMCPRegistry = new WebMCPRegistry();

let initializationLogged = false;

/**
 * Binds WebMCP registry to document, navigator, and window contexts if not natively provided.
 */
export function initializeWebMCP(): ModelContext {
  const isNative = (context: ModelContext | undefined): boolean =>
    Boolean(context && context !== webMCPRegistry);

  const hasNativeContext =
    (typeof document !== 'undefined' && isNative(document.modelContext)) ||
    (typeof navigator !== 'undefined' && isNative(navigator.modelContext)) ||
    (typeof window !== 'undefined' && isNative(window.modelContext));

  if (typeof document !== 'undefined' && !document.modelContext) {
    document.modelContext = webMCPRegistry;
  }
  if (typeof navigator !== 'undefined' && !navigator.modelContext) {
    navigator.modelContext = webMCPRegistry;
  }
  if (typeof window !== 'undefined' && !window.modelContext) {
    window.modelContext = webMCPRegistry;
  }

  if (!initializationLogged) {
    initializationLogged = true;
    if (hasNativeContext) {
      console.info('[WebMCP] Native modelContext detected; forwarding tool registrations to the browser.');
    } else {
      console.info('[WebMCP] No native modelContext found; installed WebMCPRegistry polyfill.');
    }
  }

  return webMCPRegistry;
}
