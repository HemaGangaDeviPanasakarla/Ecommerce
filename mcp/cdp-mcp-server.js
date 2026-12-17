// cdp-mcp-server.js
// A small MCP (stdio) server that connects to a running Chrome over the
// Chrome DevTools Protocol (CDP) and exposes the store's WebMCP tools
// (document.modelContext.getTools / executeTool) as MCP tools.
// It drives Chrome over CDP. All logs go to stderr (stdout is MCP only).

import http from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import WebSocket from 'ws';

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------
const CDP_BASE = process.env.CDP_URL || 'http://127.0.0.1:9222';
const STORE_URL = process.env.STORE_URL || 'http://localhost:5173/Ecommerce/';
const TOOLS_TIMEOUT_MS = 8000;
const REQUEST_TIMEOUT_MS = 15000;
const POLL_INTERVAL_MS = 400;

// ---------------------------------------------------------------------------
// Small HTTP helpers against the CDP /json endpoints
// ---------------------------------------------------------------------------
function httpRequest(method, path) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${CDP_BASE}${path}`);
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers: { 'Content-Type': 'application/json', 'Content-Length': 0 }
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`CDP ${method} ${path} returned HTTP ${res.statusCode}`));
            return;
          }
          if (!body) {
            resolve(null);
            return;
          }
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(new Error(`CDP ${method} ${path} returned invalid JSON: ${err.message}`));
          }
        });
      }
    );

    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.destroy(new Error(`CDP ${method} ${path} timed out after ${REQUEST_TIMEOUT_MS}ms`));
    });

    req.on('error', (err) => {
      if (err && err.code === 'ECONNREFUSED') {
        reject(new Error(`Cannot reach Chrome at ${CDP_BASE}. Start Chrome with --remote-debugging-port=9222 and open ${STORE_URL}.`));
        return;
      }
      reject(err);
    });

    req.end();
  });
}

function httpGetJson(path) {
  return httpRequest('GET', path);
}

function httpPut(path) {
  return httpRequest('PUT', path);
}

// ---------------------------------------------------------------------------
// Target discovery
// ---------------------------------------------------------------------------
function isStoreTarget(target) {
  if (!target || target.type !== 'page' || !target.url) return false;
  let url;
  try {
    url = new URL(target.url);
  } catch {
    return false;
  }
  if (!url.pathname.includes('/Ecommerce')) return false;
  const host = url.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.github.io');
}

async function listTargets() {
  const targets = await httpGetJson('/json');
  return Array.isArray(targets) ? targets : [];
}

async function findStoreTarget() {
  const targets = await listTargets();
  return targets.find(isStoreTarget) || null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function openStoreTab() {
  let created = null;
  const newPath = `/json/new?url=${encodeURIComponent(STORE_URL)}`;
  try {
    created = await httpPut(newPath);
  } catch (err) {
    // Some Chrome versions only accept GET here; retry once with GET.
    try {
      created = await httpGetJson(newPath);
    } catch (err2) {
      throw new Error(`Could not open a store tab: ${err2.message || err.message}`);
    }
  }

  // Poll until a matching store target shows up.
  const deadline = Date.now() + TOOLS_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const target = await findStoreTarget();
    if (target) return target;
    await sleep(POLL_INTERVAL_MS);
  }
  if (created && isStoreTarget(created)) return created;
  throw new Error(`Opened a tab but no store page matched ${STORE_URL} within ${TOOLS_TIMEOUT_MS}ms.`);
}

// ---------------------------------------------------------------------------
// Minimal CDP WebSocket connection
// ---------------------------------------------------------------------------
class CdpConnection {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;

      ws.on('open', () => resolve());
      ws.on('error', (err) => reject(err));
      ws.on('close', () => {
        // Reject anything still waiting on this closed socket.
        for (const { reject: rejectPending, timer } of this.pending.values()) {
          clearTimeout(timer);
          rejectPending(new Error('CDP WebSocket closed before a response arrived.'));
        }
        this.pending.clear();
      });

      // Handle every CDP message: resolve/reject by id, ignore events.
      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.id === undefined || msg.id === null) return; // event
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(new Error(msg.error.message || 'CDP error'));
        } else {
          entry.resolve(msg.result);
        }
      });
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.isOpen()) {
        reject(new Error('CDP WebSocket is not open.'));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${REQUEST_TIMEOUT_MS}ms.`));
      }, REQUEST_TIMEOUT_MS);

      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    });
    if (result && result.exceptionDetails) {
      const details = result.exceptionDetails;
      const text =
        (details.exception && (details.exception.description || details.exception.value)) ||
        details.text ||
        'Unknown evaluation exception';
      throw new Error(String(text));
    }
    return result && result.result ? result.result.value : undefined;
  }

  isOpen() {
    return Boolean(this.ws) && this.ws.readyState === WebSocket.OPEN;
  }

  close() {
    if (!this.ws) return;
    try {
      this.ws.close();
    } catch {
      // ignore close errors
    }
    this.ws = null;
  }
}

// ---------------------------------------------------------------------------
// Connection management (reuse a live store tab when possible)
// ---------------------------------------------------------------------------
let connection = null;
let connectedTargetId = null;

async function getConnection() {
  if (connection && connection.isOpen() && connectedTargetId) {
    try {
      const targets = await listTargets();
      const stillExists = targets.some((t) => t.id === connectedTargetId && isStoreTarget(t));
      if (stillExists) return connection;
    } catch {
      // fall through and reconnect
    }
  }

  if (connection) {
    connection.close();
    connection = null;
    connectedTargetId = null;
  }

  let target = await findStoreTarget();
  if (!target) {
    target = await openStoreTab();
  }
  if (!target || !target.webSocketDebuggerUrl) {
    throw new Error(`No debuggable store tab found at ${STORE_URL}. Start Chrome with --remote-debugging-port=9222 and open the store.`);
  }

  const conn = new CdpConnection(target.webSocketDebuggerUrl);
  await conn.connect();

  // Runtime.enable is best-effort; ignore failures.
  try {
    await conn.send('Runtime.enable', {});
  } catch {
    // ignore
  }

  connection = conn;
  connectedTargetId = target.id;
  return connection;
}

// ---------------------------------------------------------------------------
// Page expressions (WebMCP lives on document.modelContext / navigator.modelContext)
// ---------------------------------------------------------------------------
const GET_TOOLS_EXPR = `(async () => {
  const mc = (typeof document !== 'undefined' && document.modelContext) || (typeof navigator !== 'undefined' && navigator.modelContext) || (typeof window !== 'undefined' && window.modelContext);
  if (!mc || typeof mc.getTools !== 'function') return { ok: false, reason: 'WebMCP is not available on this page yet.' };
  try {
    const tools = await mc.getTools();
    return { ok: true, tools: (Array.isArray(tools) ? tools : []).map((t) => ({ name: t.name, title: t.title ?? null, description: t.description, inputSchema: t.inputSchema ?? null })) };
  } catch (e) { return { ok: false, reason: String(e && e.message ? e.message : e) }; }
})()`;

function buildExecuteExpr(name, args) {
  return `(async () => {
    const mc = (typeof document !== 'undefined' && document.modelContext) || (typeof navigator !== 'undefined' && navigator.modelContext) || (typeof window !== 'undefined' && window.modelContext);
    if (!mc || typeof mc.executeTool !== 'function') return { ok: false, reason: 'WebMCP is not available on this page yet.' };
    const toolName = ${JSON.stringify(name)};
    const toolArgs = ${JSON.stringify(args || {})};
    try {
      let raw;
      try {
        // The site polyfill accepts a tool name string.
        raw = await mc.executeTool(toolName, toolArgs);
      } catch (primaryError) {
        // Chrome's native modelContext requires the Tool object itself, not a name.
        const tools = typeof mc.getTools === 'function' ? await mc.getTools().catch(() => []) : [];
        const match = Array.isArray(tools) ? tools.find((t) => t && t.name === toolName) : null;
        if (!match) throw primaryError;
        raw = await mc.executeTool(match, toolArgs);
      }
      let data = raw;
      if (typeof raw === 'string') { try { data = JSON.parse(raw); } catch { data = { message: raw }; } }
      return { ok: true, data };
    } catch (e) { return { ok: false, reason: String(e && e.message ? e.message : e) }; }
  })()`;
}

// Poll until the page has registered at least one WebMCP tool.
async function waitForTools(conn) {
  const deadline = Date.now() + TOOLS_TIMEOUT_MS;
  let last = { ok: false, reason: 'No tools discovered yet.' };
  while (Date.now() < deadline) {
    try {
      const result = await conn.evaluate(GET_TOOLS_EXPR);
      last = result;
      if (result && result.ok && Array.isArray(result.tools) && result.tools.length > 0) {
        return result;
      }
    } catch (err) {
      last = { ok: false, reason: err && err.message ? err.message : String(err) };
    }
    await sleep(POLL_INTERVAL_MS);
  }
  return last;
}

// ---------------------------------------------------------------------------
// High-level discovery + execution
// ---------------------------------------------------------------------------
async function discoverTools() {
  const conn = await getConnection();
  const result = await waitForTools(conn);
  if (!result || !result.ok) {
    throw new Error(
      `No WebMCP tools found on ${STORE_URL} after ${TOOLS_TIMEOUT_MS}ms: ${(result && result.reason) || 'no reason given'}`
    );
  }
  return result.tools;
}

async function callStoreTool(name, args) {
  const conn = await getConnection();
  const result = await conn.evaluate(buildExecuteExpr(name, args));
  if (!result || !result.ok) {
    throw new Error((result && result.reason) || `Tool ${name} failed.`);
  }
  return result.data;
}

// ---------------------------------------------------------------------------
// Fallback tool list (shown when Chrome / the store is not reachable)
// ---------------------------------------------------------------------------
const FALLBACK_TOOLS = [
  {
    name: 'filter_products',
    description: 'Filter products on the Products page by category, price range, minimum rating and keyword, then navigate there.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        category: { type: 'string', enum: ['All', "men's clothing", "women's clothing", 'jewelery', 'electronics'] },
        minPrice: { type: 'number' },
        maxPrice: { type: 'number' },
        minRating: { type: 'number' },
        limit: { type: 'integer' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'set_product_filters',
    description: 'Set product filters by category, price range, minimum rating and keyword, then show the Products page.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        category: { type: 'string', enum: ['All', "men's clothing", "women's clothing", 'jewelery', 'electronics'] },
        minPrice: { type: 'number' },
        maxPrice: { type: 'number' },
        minRating: { type: 'number' },
        limit: { type: 'integer' }
      },
      additionalProperties: true
    }
  },
  {
    name: 'search_products',
    description: 'Search products by title keyword and show results.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        category: { type: 'string' },
        minPrice: { type: 'number' },
        maxPrice: { type: 'number' },
        limit: { type: 'integer' }
      },
      required: ['query'],
      additionalProperties: true
    }
  },
  {
    name: 'get_product_filters',
    description: 'Read the filters currently applied.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: true }
  },
  {
    name: 'get_product_details',
    description: 'Get details for a product by id.',
    inputSchema: {
      type: 'object',
      properties: { productId: { type: 'integer' } },
      required: ['productId'],
      additionalProperties: true
    }
  },
  {
    name: 'get_cart',
    description: 'Read the current shopping cart.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: true }
  },
  {
    name: 'add_to_cart',
    description: 'Add a product to the cart. Requires confirmed:true to commit.',
    inputSchema: {
      type: 'object',
      properties: {
        productId: { type: 'integer' },
        quantity: { type: 'integer' },
        confirmed: { type: 'boolean' }
      },
      required: ['productId'],
      additionalProperties: true
    }
  },
  {
    name: 'update_cart',
    description: 'Change the quantity of a cart item (0 removes it).',
    inputSchema: {
      type: 'object',
      properties: {
        productId: { type: 'integer' },
        quantity: { type: 'integer' }
      },
      required: ['productId', 'quantity'],
      additionalProperties: true
    }
  },
  {
    name: 'remove_from_cart',
    description: 'Remove a product from the cart.',
    inputSchema: {
      type: 'object',
      properties: { productId: { type: 'integer' } },
      required: ['productId'],
      additionalProperties: true
    }
  },
  {
    name: 'apply_coupon',
    description: 'Apply a coupon code (the store API reports it as UNAVAILABLE).',
    inputSchema: {
      type: 'object',
      properties: { code: { type: 'string' } },
      required: ['code'],
      additionalProperties: true
    }
  },
  {
    name: 'start_checkout',
    description: 'Open the checkout screen. Requires confirmed:true.',
    inputSchema: {
      type: 'object',
      properties: { confirmed: { type: 'boolean' } },
      additionalProperties: true
    }
  },
  {
    name: 'get_checkout_form',
    description: 'Read the current checkout form values.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: true }
  },
  {
    name: 'fill_checkout_form',
    description: 'Fill checkout fields (name, email, address, paymentOption).',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        email: { type: 'string' },
        address: { type: 'string' },
        paymentOption: { type: 'string', enum: ['Phone Pay', 'Gpay', 'Cash on Delivery'] }
      },
      additionalProperties: true
    }
  },
  {
    name: 'submit_checkout_form',
    description: 'Place the order. Requires confirmed:true.',
    inputSchema: {
      type: 'object',
      properties: { confirmed: { type: 'boolean' } },
      additionalProperties: true
    }
  }
];

// ---------------------------------------------------------------------------
// MCP server wiring
// ---------------------------------------------------------------------------
const server = new Server(
  { name: 'store-cdp', version: '1.0.0' },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  try {
    const tools = await discoverTools();
    return {
      tools: tools.map((t) => ({
        name: t.name,
        description: t.description || t.name,
        inputSchema: t.inputSchema || { type: 'object', properties: {}, additionalProperties: true }
      }))
    };
  } catch (err) {
    console.error('[store-cdp] live discovery failed, using fallback tools:', err.message);
    return { tools: FALLBACK_TOOLS };
  }
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const name = request.params.name;
  const args = request.params.arguments || {};
  try {
    const data = await callStoreTool(name, args);
    return { content: [{ type: 'text', text: JSON.stringify(data ?? null, null, 2) }] };
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    return {
      isError: true,
      content: [{
        type: 'text',
        text: JSON.stringify({
          error: true,
          tool: name,
          message,
          hint: `Make sure the store is running (npm run dev), Chrome was started with --remote-debugging-port=9222, and ${STORE_URL} is open. Then retry.`
        }, null, 2)
      }]
    };
  }
});

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[store-cdp] MCP server ready. Chrome CDP at', CDP_BASE);
}

main().catch((err) => {
  console.error('[store-cdp] fatal:', err);
  process.exit(1);
});
