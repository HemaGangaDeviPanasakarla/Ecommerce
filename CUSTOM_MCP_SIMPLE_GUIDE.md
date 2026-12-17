# Simple Guide: How This Project Works (Custom MCP Server Explained)

This guide is written in plain English for a fresher. It explains:
1. What this project is
2. How to start it
3. What the "custom MCP server" is
4. The full flow of a user request from start to finish

---

## 1. What is this project?

It is a small online shopping website ("Our Styles") built with React + TypeScript.
It has products, a cart, and a checkout page.

What makes it special: the website exposes **tools** that an AI assistant can use to
operate the site for you. For example, the AI can search products, add items to the cart,
or fill the checkout form.

We call these tools **WebMCP tools**. The website itself registers them in the browser.

There are **14 tools** in total:
- `filter_products`, `set_product_filters`, `search_products`, `get_product_filters`, `get_product_details`
- `get_cart`, `add_to_cart`, `update_cart`, `remove_from_cart`, `apply_coupon`
- `start_checkout`, `get_checkout_form`, `fill_checkout_form`, `submit_checkout_form`

The website also has one declarative form (`checkout_shipping_form`), but the MCP server
does not expose it. We use `fill_checkout_form` / `submit_checkout_form` instead.

---

## 2. What is a "custom MCP server"? (Simple idea)

Think of it like a **translator / bridge**.

- The AI assistant (opencode, Claude Code, Claude Desktop) can only talk to **MCP tools**.
- Our website's tools live **inside Chrome** on `document.modelContext`.
- These two cannot talk to each other directly.

So we wrote a small Node.js program: `mcp/cdp-mcp-server.js`. This is the **custom MCP server**.
It:
1. Talks to the AI assistant using **MCP** (over stdio).
2. Connects to Chrome using **CDP** (Chrome DevTools Protocol) on port `9222`.
3. Reads the website's tools from the page and exposes them to the AI with the same names.
4. When the AI calls a tool, it forwards the call into the page and returns the result.

Analogy: the website tools are people who only speak "browser". The AI only speaks "MCP".
Our MCP server is the translator standing in the middle.

Also we wrote `mcp/start-chrome.js`. It simply starts Chrome in a special debug mode
(remote debugging on port 9222) so our server is allowed to connect to it.

---

## 3. How to start the project (step by step)

You need three things running:
1. The website (Vite dev server)
2. Chrome in remote-debugging mode
3. The MCP server (usually started automatically by your AI tool)

### Step 1: Install dependencies (only once)

```bash
npm install
```

### Step 2: Start the website

```bash
npm run dev
```

Open in browser: `http://localhost:5173/Ecommerce/`

Keep this terminal running.

### Step 3: Start Chrome with remote debugging

In a **new terminal**:

```bash
npm run chrome:cdp
```

This opens Chrome at the store URL and listens on CDP port `9222`.
It uses a temporary profile, so it does not touch your normal Chrome data.

### Step 4: The MCP server

Normally you do **not** start this yourself. Your AI tool (opencode / Claude Code)
starts it automatically because it is listed in:

- `opencode.json` (for opencode) - server name `store-cdp`
- `.mcp.json` (for Claude Code) - server name `store-cdp`

Both run: `node mcp/cdp-mcp-server.js`

If you want to test it manually, you can run:

```bash
npm run mcp:cdp
```

### Quick check

Open in a browser: `http://127.0.0.1:9222/json/version`
If you see JSON, Chrome debugging is working.

---

## 4. The flow: what happens when a user says something

Example: user says "Show me women's clothing under 100 with rating above 3".

```text
User
  |
  v
AI assistant (opencode / Claude Code / Claude Desktop)
  |
  |  calls MCP tool: filter_products
  v
store-cdp MCP server  (mcp/cdp-mcp-server.js)
  |
  |  talks over CDP WebSocket (port 9222)
  v
Chrome tab with the store website
  |
  |  calls document.modelContext.executeTool(...)
  v
WebMCP tool in the page  (src/webmcp/tools/*.ts)
  |
  |  updates Redux state + navigates to Products page
  v
React UI updates on screen
  |
  v
Result (JSON) goes back the same way: page -> MCP server -> AI -> user
```

### Important point

The tools do **not** fake a reply. They do the same actions a human click would do:
update Redux (the app's memory) and change the page. So the result is visible in Chrome.

---

## 5. Where things live in the code

| Part | File(s) | Job |
|---|---|---|
| Website pages | `src/components/` | Header, Home, Product, Cart, Checkout |
| App memory (state) | `src/features/` | Cart, products/filters, checkout |
| WebMCP tools | `src/webmcp/tools/` | The 14 tools: schema + what they do |
| Tool registry | `src/webmcp/registry.ts` | Registers tools, forwards to browser's `document.modelContext` |
| Manager/hook | `src/webmcp/WebMCPManager.tsx`, `useWebMCP.ts` | Creates and registers tools when app starts |
| Chrome launcher | `mcp/start-chrome.js` | Starts Chrome with debugging on port 9222 |
| Custom MCP server | `mcp/cdp-mcp-server.js` | Bridge between AI (MCP) and Chrome (CDP) |
| MCP configs | `opencode.json`, `.mcp.json` | Tells the AI tool to run our server |
| Agent rules | `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` | Instructions for the AI on how to use tools |

---

## 6. Tool list (quick reference)

| Tool | What it does |
|---|---|
| `filter_products` | Filter products and navigate to Products page |
| `set_product_filters` | Set category/price/rating/keyword filters |
| `search_products` | Search by title keyword |
| `get_product_filters` | Show currently active filters |
| `get_product_details` | Details of one product by id |
| `get_cart` | Show current cart |
| `add_to_cart` | Add a product (needs confirmation) |
| `update_cart` | Change quantity (0 removes item) |
| `remove_from_cart` | Remove item from cart |
| `apply_coupon` | Always returns UNAVAILABLE - tell user coupons are unavailable |
| `start_checkout` | Open checkout page (needs confirmation) |
| `get_checkout_form` | Show current checkout form values |
| `fill_checkout_form` | Fill name, email, address, payment option |
| `submit_checkout_form` | Place order (needs confirmation) |

Categories: `men's clothing`, `women's clothing`, `jewelery`, `electronics`.
Prices are in INR (`Rs.`).

---

## 7. Confirmation rule (very important)

Three tools need **two calls**:
- `add_to_cart`
- `start_checkout`
- `submit_checkout_form`

How it works:
1. First call with `confirmed: false`. The server returns a summary but does **not** commit.
2. Show that summary to the user and ask "Are you sure?".
3. Only after the user says yes, call again with `confirmed: true`.

Never use `confirmed: true` on your own.

---

## 8. Checkout fields

Required fields for `fill_checkout_form`:
- `name`
- `email`
- `address`
- `paymentOption` - one of `Phone Pay`, `Gpay`, `Cash on Delivery`

Then place the order with `submit_checkout_form` (two-step confirmation as above).

---

## 9. If something does not work (troubleshooting)

| Problem | What to check |
|---|---|
| AI does not show `store-cdp` tools | Is `npm run dev` running? Is `npm run chrome:cdp` running? |
| Chrome debugging not reachable | Open `http://127.0.0.1:9222/json/version` - should return JSON |
| Store tab not found | The server auto-finds/opens the store tab. Make sure the dev URL loads |
| Tools missing on page | Dev server must be running and store page fully loaded |
| Nothing happens visually | Make sure you are looking at the Chrome window opened by `npm run chrome:cdp` |

Remember: cart and filters are stored in Redux and in that debugging Chrome window's
temporary profile, so changes appear only in that Chrome window.
