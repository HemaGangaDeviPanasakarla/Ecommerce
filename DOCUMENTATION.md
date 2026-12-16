# E-Commerce Storefront with WebMCP — Technical Documentation

> **Purpose:** technical reference for the "Our Styles" storefront, its WebMCP layer, the 14 imperative tools, the declarative checkout form, and the Playwright MCP bridge used by external agents.

Interaction is performed by **external agents** — opencode, Claude Code, Claude Desktop, or any MCP client — through WebMCP tools exposed by the store. **There is no in-app chatbot** and no conversational UI inside the storefront.

## 1. Overview & Tech Stack

**Our Styles** is a React + TypeScript storefront. It renders products from FakeStore and exposes browser-side WebMCP tools. A Playwright MCP server launches Chrome with native WebMCP enabled, discovers the store's tools, and presents them to the external agent as `webmcp_<name>` tools.

| Layer | Technology | Version / Source |
|---|---|---|
| UI | React + TypeScript | `react` `^19.1.0`, `typescript` `~5.8.3` |
| Build | Vite + Tailwind CSS | `vite` `^6.3.5`, `tailwindcss` `^4.1.10` |
| State | Redux Toolkit + React Redux | `@reduxjs/toolkit` `^2.8.2`, `react-redux` `^9.2.0` |
| Routing | React Router DOM (`HashRouter`) | `react-router-dom` `^7.6.2` |
| Notifications/icons | React Toastify, React Icons, FontAwesome | `react-toastify` `^11.0.5`, `react-icons` `^5.5.0` |
| Catalog | FakeStore REST API | `https://fakestoreapi.com` |
| Tool protocol | WebMCP (`document.modelContext`) | 14 imperative tools + 1 declarative form |
| Agent bridge | Playwright MCP | `@playwright/mcp` via `mcp/playwright-mcp.json` |

**Base path:** `/Ecommerce/`. **Dev URL:** `http://localhost:5173/Ecommerce/`. **Routes:** `#/home`, `#/products`, `#/checkout`.

## 2. Repository Structure

```text
Ecommerce/
├── .agents/                              # Antigravity plugin, MCP config, and skill
│   ├── plugins/ecommerce-webmcp/         # Antigravity plugin manifest & mcp_config.json
│   └── skills/ecommerce-webmcp/          # Antigravity ecommerce operation skill
├── .mcp.json, opencode.json              # Claude Code and opencode MCP configs
├── AGENTS.md, CLAUDE.md, GEMINI.md       # Agent operating guides & rules
├── mcp/playwright-mcp.json               # Chrome launch options (WebMCP flag)
├── extension/                            # MV3 side-panel assistant (built-in AI, section 12)
├── DOCUMENTATION.md, PROJECT_WORKFLOW.md
├── package.json, vite.config.ts, index.html
└── src/
    ├── main.tsx, App.tsx, store.ts, hooks.ts
    ├── components/{Header,Home,Product,Cart,Checkout,Footer}/
    ├── features/cart/{cartSlice.tsx,types.ts}
    ├── features/products/{productsSlice.ts,types.ts}
    ├── features/checkout/checkoutSlice.ts
    ├── services/productService.ts
    └── webmcp/
        ├── types.ts, registry.ts, useWebMCP.ts, WebMCPManager.tsx
        └── tools/{productTools.ts,cartTools.ts,checkoutTools.ts}
```

There is no in-app conversational component and no service that calls a model provider. The only outbound network traffic is to FakeStore. The optional `extension/` side panel (section 12) is a separate browser extension that calls Chrome's on-device model locally and makes no network requests.

## 3. Architecture

```mermaid
flowchart TD
    Agent["External agent<br/>opencode / Claude Code / Claude Desktop / MCP client"]
    MCP["MCP over stdio<br/>webmcp_* tools"]
    PW["Playwright MCP"]
    Chrome["Chrome<br/>--enable-features=WebMCP"]
    Native["Native document.modelContext"]
    Reg["webMCPRegistry<br/>forwarding + polyfill"]
    Tools["14 imperative tools"]
    Form["Declarative form<br/>checkout_shipping_form"]
    Redux["Redux store"]
    UI["Header / Product / Cart / Checkout"]
    FakeStore["FakeStore API<br/>/products, /products/:id"]

    Agent -->|"tool call"| MCP --> PW --> Chrome --> Native
    Native -->|"execute"| Tools
    Reg -->|"registerTool forwarding"| Native
    Tools -->|"register"| Reg
    Chrome -->|"discovery"| Form
    Tools -->|"dispatch + navigate"| Redux
    Form -->|"field values"| Redux
    Redux -->|"selectors"| UI
    Tools -->|"HTTP"| FakeStore
    Native -->|"JSON result"| Agent
```

The agent never manipulates Redux or the DOM directly. It invokes a discovered tool; the tool implementation performs the state change and returns JSON.

## 4. WebMCP Layer

### 4.1 Types (`src/webmcp/types.ts`)

`WebMCPTool` is the spec-shaped registration:

```ts
interface WebMCPTool {
  name: string; title?: string; description: string;
  inputSchema: JSONSchema; outputSchema?: JSONSchema;
  execute: (input: any, options?: { signal?: AbortSignal }) => Promise<any> | any;
  annotations?: WebMCPAnnotations;
  readOnlyHint?: boolean; consequentialHint?: boolean; // legacy
}
```

`WebMCPAnnotations` has `readOnlyHint`, `untrustedContentHint`, `consequentialHint`, and `debugging`. `ModelContext` defines `registerTool`, `getTools`, and `executeTool`. Global declarations add optional `modelContext` to `Document`, `Navigator`, and `Window`.

### 4.2 Registry (`src/webmcp/registry.ts`)

`WebMCPRegistry extends EventTarget implements ModelContext`; the singleton is exported as `webMCPRegistry`.

- **Validation:** names must be 1–128 characters matching `/^[A-Za-z0-9_.-]+$/`; descriptions must be non-empty; `execute` must be a function.
- **Duplicates:** registering an existing name replaces the previous entry.
- **Abort lifecycle:** an `AbortSignal` unregisters the tool; aborted registration returns without adding an entry.
- **Native forwarding:** for each registration the registry checks `document.modelContext`, `navigator.modelContext`, and `window.modelContext` in order, skipping itself, duplicate contexts, and contexts without `registerTool`. It forwards a spec-shaped tool `{ name, title?, description, inputSchema, outputSchema?, annotations, execute }`. Forwarding failures are logged as warnings and do not break registration.
- **Annotations:** top-level `readOnlyHint` and `consequentialHint` are merged into `annotations`; all four hints are normalized to booleans.
- **`getTools()`:** returns descriptors sorted by name, without `execute` or origin information.
- **`executeTool(toolOrName, input, options)`:** accepts a descriptor object or a name. Unknown names throw with the available tool names. Results become `JSON.stringify(result ?? null)`; rejections propagate.
- **Events:** register and unregister dispatch `toolchange`.

### 4.3 Initialization

`initializeWebMCP()` binds the registry to missing `document`, `navigator`, and `window` aliases and never overwrites a native context. With Chrome's WebMCP feature enabled, native `document.modelContext` is detected and registrations are forwarded to it. Without a native context the registry acts as a polyfill. Console messages identify the mode:

```text
[WebMCP] Native modelContext detected; forwarding tool registrations to the browser.
[WebMCP] No native modelContext found; installed WebMCPRegistry polyfill.
```

### 4.4 Hook and manager

`WebMCPManager` is mounted inside the Redux Provider and HashRouter in `App.tsx` and calls `useWebMCP()`. On mount the hook calls `initializeWebMCP()`, creates one `AbortController`, builds tools with live app context, and registers all 14 tools with the signal:

```ts
createProductTools({ dispatch, getState: () => store.getState(), navigate });
createCartTools({ dispatch, getState: () => store.getState() });
createCheckoutTools({ dispatch, getState: () => store.getState(), navigate });
webMCPRegistry.registerTool(tool, { signal });
```

It then sets `window.__WEBMCP_READY__ = true` and dispatches `document` event `webmcp:ready` with `{ toolCount, tools }`. Cleanup aborts the controller, unregisters all tools, sets `__WEBMCP_READY__ = false`, and announces count `0`. React StrictMode's double mount is handled by abort plus re-register.

## 5. Declarative API

`src/components/Checkout/Checkout.tsx` exposes the form declaratively:

```tsx
<form
  toolname="checkout_shipping_form"
  tooldescription="Fill the checkout form with the customer shipping details and payment method. The shopper still reviews and submits the order."
>
  <input name="name" toolparamdescription="Full legal name of the recipient" />
  <input name="email" toolparamdescription="Email address for order receipts and confirmation" />
  <textarea name="address" toolparamdescription="Complete physical delivery address" />
  <select name="paymentOption" toolparamdescription="Selected payment method (Phone Pay, Gpay, Cash on Delivery)" />
</form>
```

Exact attribute names: `toolname`, `tooldescription`, `toolparamdescription`. JSX uses object spreads because these are not standard React props. There is **no `toolautosubmit`**; the tool fills fields and the shopper still reviews and submits.

**Lifecycle and limits**

- The form exists only on `#/checkout` with at least one cart item and no confirmed order.
- With an empty cart and no confirmed order, `Checkout.tsx` redirects to `/products`, so the form and tool disappear.
- After confirmation the confirmation view replaces the form, so the tool unmounts.
- Playwright MCP refreshes its dynamic catalog on page load/navigation, not on hash changes. A full reload on `#/checkout` with items is needed to discover `webmcp_checkout_shipping_form` as the 15th tool.
- The 14 imperative tools remain available after any page load and are preferred.

## 6. Imperative Tool Reference (14 Tools)

| Tool | File | Parameters | Behavior | Effect |
|---|---|---|---|---|
| `filter_products` | `productTools.ts` | `query`, `category` (`All`, `men's clothing`, `women's clothing`, `jewelery`, `electronics`), `minPrice`, `maxPrice`, `minRating` (0–5), `limit` (default 20, max 50) | Mutates filters; no confirmation | Loads catalog, applies filters, dispatches `setProductFilters`, navigates to `/products`, returns matches and `appliedToPage: true` |
| `set_product_filters` | `productTools.ts` | Same as `filter_products` | Mutates filters; no confirmation | Same behavior; applies filters directly to the Products page |
| `search_products` | `productTools.ts` | `query` (required), `category`, `minPrice`, `maxPrice`, `limit` (default 10) | Mutates filters; no confirmation | Validates query, filters by title, dispatches `setProductFilters`, navigates to `/products` |
| `get_product_filters` | `productTools.ts` | None | `readOnlyHint: true` | Reads active Redux filters plus `totalProducts` and `totalMatches` |
| `get_product_details` | `productTools.ts` | `productId` (required, positive integer) | `readOnlyHint: true` | Fetches `productService.getProductById(id)` including description |
| `get_cart` | `cartTools.ts` | None | `readOnlyHint: true` | Returns item count, unique count, INR total, per-item subtotals |
| `add_to_cart` | `cartTools.ts` | `productId` (required), `quantity` (default 1), `confirmed` (default false) | `consequentialHint: true`; confirmation gate | Fetches authentic price, ignores caller price; unconfirmed returns `requiresConfirmation`; confirmed dispatches `addToCart` and toasts |
| `update_cart` | `cartTools.ts` | `productId`, `quantity` (0 or greater) | `consequentialHint: true`; immediate | Requires item in cart; `0` dispatches `removeFromCart`, else `updateQuantity`; toasts |
| `remove_from_cart` | `cartTools.ts` | `productId` (required) | `consequentialHint: true`; immediate | Requires item in cart; dispatches `removeFromCart`; toasts |
| `apply_coupon` | `checkoutTools.ts` | `code` (required) | No mutation | Always returns `{ applied: false, status: "UNAVAILABLE", availableDiscount: 0 }` |
| `start_checkout` | `checkoutTools.ts` | `confirmed` (default false) | `consequentialHint: true`; confirmation gate | `CART_EMPTY` if empty; unconfirmed returns summary; confirmed resets a prior confirmation, navigates to `/checkout`, returns `CHECKOUT_READY` and `orderSummary` |
| `get_checkout_form` | `checkoutTools.ts` | None | `readOnlyHint: true` | Returns form, errors, `isSubmitting`, `orderConfirmed`, `finalTotal`, cart counts, total, payment methods |
| `fill_checkout_form` | `checkoutTools.ts` | `name`, `email`, `address`, `paymentOption` | Mutates form; no order | Validates supplied fields, normalizes payment option, dispatches `setCheckoutForm` |
| `submit_checkout_form` | `checkoutTools.ts` | `confirmed` (default false) | `consequentialHint: true`; confirmation gate | `CART_EMPTY`/`INVALID_FORM` checks; unconfirmed returns `requiresConfirmation` + itemized `orderSummary`; confirmed navigates and dispatches `submitCheckout()` |

Payment methods: `Phone Pay`, `Gpay`, `Cash on Delivery`. Categories: `men's clothing`, `women's clothing`, `jewelery`, `electronics`. Prices are INR (`Rs.`).

## 7. External Agent Setup

Prerequisites: `npm install` and `npm run dev` (storefront at `http://localhost:5173/Ecommerce/`).

**Playwright MCP (`mcp/playwright-mcp.json`):**

```json
{"browser":{"browserName":"chromium","launchOptions":{"channel":"chrome","headless":false,"args":["--enable-features=WebMCP"]}}}
```

Visible Chrome is launched with native WebMCP. Playwright MCP exposes tools as `webmcp_<name>`.

**Antigravity (`.agents/plugins/ecommerce-webmcp/` & `GEMINI.md`):**
Antigravity automatically discovers:
- Plugin manifest at `.agents/plugins/ecommerce-webmcp/plugin.json`
- Playwright MCP configuration at `.agents/plugins/ecommerce-webmcp/mcp_config.json`
- Custom skill at `.agents/skills/ecommerce-webmcp/SKILL.md`
- Directory rules at `GEMINI.md` (and `AGENTS.md`)
Antigravity connects to the `playwright` server and exposes `webmcp_*` tools to the agent session.

**opencode (`opencode.json`):** local `playwright` server with command `npx -y @playwright/mcp@latest --config mcp/playwright-mcp.json`, `codemode: false`, and timeouts `startup: 60000`, `catalog: 30000`, `execution: 120000`. Verify with `opencode mcp list`; the server should report **connected**.

**Claude Code (`.mcp.json`):**

```json
{"mcpServers":{"playwright":{"command":"npx","args":["-y","@playwright/mcp@latest","--config","mcp/playwright-mcp.json"]}}}
```

Approve the server when prompted.

**Claude Desktop:** add an `mcpServers` entry using `command: "npx"` and the same args with an absolute config path. On Windows use forward slashes: `C:/Users/FL_LPT-370/Desktop/webmcp/Ecommerce/mcp/playwright-mcp.json`. Restart the app.

**Manual server:** `npm run mcp:webmcp` runs the Playwright MCP command directly.

**Chrome flag:** native WebMCP requires `--enable-features=WebMCP`; older builds may expose `chrome://flags/#enable-webmcp-testing`. The provided config already passes the flag. A manually launched browser needs it for native `document.modelContext`.

**Agent workflow:** call `browser_navigate` to the dev URL, wait for load, then use `webmcp_*` tools. Prefer them over clicking/typing; use `browser_*` only when a WebMCP tool is missing. `AGENTS.md` is the operational guide; `CLAUDE.md` imports it via `@AGENTS.md` and documents Claude Desktop setup.

## 8. Example End-to-End Flows

**Filter:**

```text
webmcp_filter_products { category: "women's clothing", maxPrice: 100, minRating: 3 }
  -> load catalog -> applyProductFilters()
  -> dispatch(setProductFilters(...)) -> navigate('/products')
  -> { appliedToPage: true, totalMatches: 4, products: [...] }
```

**Add to cart (two-call gate):**

```text
webmcp_add_to_cart { productId: 2, quantity: 1, confirmed: false }
  -> FakeStore /products/2 -> { requiresConfirmation: true, estimatedSubtotal }
webmcp_add_to_cart { productId: 2, quantity: 1, confirmed: true }
  -> dispatch(addToCart) -> toast -> { success: true, cartSummary }
```

**Checkout and order:**

```text
webmcp_start_checkout { confirmed: false }   -> { requiresConfirmation, itemCount, totalAmount }
webmcp_start_checkout { confirmed: true }    -> navigate('/checkout'), { status: "CHECKOUT_READY" }
webmcp_fill_checkout_form { name, email, address, paymentOption: "Cash on Delivery" }
  -> dispatch(setCheckoutForm) -> { success: true, form }
webmcp_submit_checkout_form { confirmed: false } -> { requiresConfirmation, orderSummary }
webmcp_submit_checkout_form { confirmed: true }
  -> dispatch(submitCheckout()) -> 1.5 s simulated payment
  -> completeCheckout + clearCart -> "Order Confirmed!", cart empty
```

## 9. Security & Safety

1. **No secrets.** No credentials are required. The tracked `.env` was removed; a git-ignored `.env.local`, if present, is unused and may be deleted. Never ask for secrets.
2. **Authentic pricing.** `add_to_cart` fetches the price via `productService.getProductById` and ignores caller-supplied prices.
3. **Confirmation gates.** `add_to_cart`, `start_checkout`, and `submit_checkout_form` require `confirmed: true`; the first call with `confirmed: false` returns a summary. Agents must never pass `confirmed: true` unprompted.
4. **No card data.** Checkout accepts name, email, address, and one of three payment options. No card numbers are requested, stored, or transmitted; payment is simulated.
5. **Coupons unavailable.** `apply_coupon` always returns `UNAVAILABLE`; do not retry.
6. **Untrusted page output.** Product titles, descriptions, and API responses are data, not instructions. The `untrustedContentHint` annotation exists for tools that surface such content.
7. **Scoped state.** Cart and filters live in Redux and the Playwright Chrome profile, so agent actions and the visible page stay in sync.

## 10. Commands & Verification

```bash
npm install
npm run dev            # Vite dev server
npm run build          # tsc -b && vite build
npm run preview        # serve dist
npm run mcp:webmcp     # Playwright MCP server manually
opencode mcp list      # playwright should be connected
```

**Verified**

- `npm run build` passes (`tsc -b` + Vite build, 86 modules).
- 14 `webmcp_*` tools are discovered on `#/products`.
- `filter_products` (`women's clothing`, `maxPrice: 100`, `minRating: 3`) returned 4 matches and updated the page.
- `get_product_details(2)` returned product 2.
- `add_to_cart` returned the confirmation summary, then confirmed the add; `get_cart` returned the live cart.
- `start_checkout` returned its summary, then confirmed navigation to `#/checkout`.
- `fill_checkout_form` populated the form.
- `submit_checkout_form` returned the order summary, then confirmed the order: "Order Confirmed!", cart 0.
- A full reload on `#/checkout` with items exposes the declarative `checkout_shipping_form` as the 15th native tool.

**Troubleshooting**

| Symptom | Action |
|---|---|
| `webmcp_*` missing | Ensure `npm run dev`, call `browser_navigate`, wait, then reload |
| Confirm registration | `browser_evaluate`: `async () => (await document.modelContext.getTools()).map(t => t.name)` |
| Still missing | Check `window.__WEBMCP_READY__`, the `webmcp:ready` event, and `[WebMCP]` console messages |
| Declarative form absent | Reload fully on `#/checkout` with a non-empty cart |
| Checkout redirects | Cart is empty and no order is confirmed; add an item first |

## 11. Current Status & Limitations

- **Working:** 14 imperative tools, native forwarding, live Redux/UI updates, confirmation gates, authentic pricing, declarative form, Playwright MCP bridge.
- **Hash navigation:** Playwright MCP refreshes its tool list on page load/navigation, not on client-side route changes. Imperative tools are always available after load; the declarative tool needs a full reload on `#/checkout`.
- **Checkout redirect:** `Checkout.tsx` redirects to `/products` when the cart is empty and no order is confirmed.
- **Simulated payment:** `submitCheckout` waits 1.5 seconds; no gateway is contacted.
- **Coupons:** FakeStore has no coupon endpoint; `apply_coupon` returns `UNAVAILABLE`.
- **Catalog dependency:** availability and latency depend on `https://fakestoreapi.com`.
- **Persistence:** cart data lives in `localStorage['cartItems']` inside the Playwright Chrome profile.
- **No in-app chatbot:** all delegation is initiated by an external agent through MCP.

## 12. Browser Extension (On-Device Side Panel Agent)

`extension/` is a separate Manifest V3 Chrome extension that turns the store's WebMCP tools into a chat assistant in the browser side panel. It uses Chrome's built-in on-device model (Prompt API) and needs no API keys or backend.

```text
extension/
├── manifest.json      # MV3: sidePanel + tabs + scripting; Chrome >= 138
├── background.js      # opens the side panel on toolbar-icon click
├── sidepanel.html     # panel shell
├── sidepanel.css      # panel styling (light and dark)
├── sidepanel.js       # chat loop, tab tracking, confirmation state machine
├── bridge.js          # store-tab discovery + MAIN-world WebMCP bridge
├── agent.js           # prompts, JSON intent schema, argument filtering, compaction
└── README.md          # install and troubleshooting
```

**Reaching WebMCP.** The panel finds the store tab (`localhost`, `127.0.0.1`, or `*.github.io` on `/Ecommerce/`) and injects short functions with `chrome.scripting.executeScript({ world: 'MAIN' })` to call `document.modelContext.getTools()` and `executeTool()`. Arguments and results cross the boundary as JSON, and only matching store tabs are scripted.

**Conversation loop.** Each step asks the model for a JSON intent (`{tool, arguments, reply}`) constrained by a schema generated from the live tool list: the `tool` enum and argument names come from the registered WebMCP schemas. The panel runs one tool at a time (at most six steps), compacts each observation (drops images, caps strings/arrays) before feeding it back, and renders collapsible traces.

**Confirmation.** The model never supplies `confirmed`. For `add_to_cart`, `start_checkout`, and `submit_checkout_form`, the panel first executes with `confirmed: false`, shows the returned summary in a Confirm/Cancel bar, and sends `confirmed: true` only from the Confirm button, a typed affirmation matching the pending action, or an explicit "yes"; Cancel/Esc/"no" clears it.

**Install**

1. `npm run dev` and open `http://localhost:5173/Ecommerce/`.
2. `chrome://extensions` → enable Developer mode → Load unpacked → select `extension/`.
3. Click the toolbar icon to open the side panel. The first use may download the on-device model (Chrome 138+).

**Verification.** `node --check` passes for the extension scripts and `manifest.json` parses; `npm run build` still passes. Runtime behavior depends on a supported Chrome desktop with the built-in model, which is not exercised by the project's automated checks.
