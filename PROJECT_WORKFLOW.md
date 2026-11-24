# Project Workflow — External Agents and WebMCP

**Project:** React + TypeScript e-commerce storefront ("Our Styles")
**Purpose:** explain how an external agent drives the storefront through WebMCP tools, how tools are registered and discovered, and how each call changes the live website.

All actions are initiated by an external agent — opencode, Claude Code, Claude Desktop, or another MCP client. The storefront has no in-app conversational interface.

## 1. Architecture

```mermaid
flowchart TD
    Agent["External agent<br/>opencode / Claude Code / Claude Desktop"]
    MCP["MCP over stdio<br/>webmcp_* tools"]
    PW["Playwright MCP<br/>@playwright/mcp"]
    Chrome["Chrome<br/>--enable-features=WebMCP"]
    Native["Native document.modelContext"]
    Registry["webMCPRegistry<br/>forwarding + polyfill"]
    Tools["14 imperative tools"]
    Decl["Declarative form<br/>checkout_shipping_form"]
    Redux["Redux store"]
    UI["Header / Product / Cart / Checkout"]
    FakeStore["FakeStore API"]
    Agent -->|"tool call"| MCP --> PW --> Chrome --> Native
    Native --> Tools
    Registry -->|"registerTool forwarding"| Native
    Tools -->|"register"| Registry
    Tools -->|"dispatch + navigate"| Redux
    Decl -->|"field values"| Redux
    Redux -->|"selectors"| UI
    Tools -->|"HTTP"| FakeStore
    Native -->|"JSON result"| Agent
```

Each tool executes the same Redux actions and navigation calls used by the storefront buttons, so calls mutate the visible page rather than producing a simulated reply.

## 2. Layers and Responsibilities

| Layer | Files | Responsibility |
|---|---|---|
| UI | `src/components/Header`, `Product`, `Cart`, `Checkout`, `Home`, `Footer` | Render the storefront, read selectors, dispatch user actions |
| App state | `src/store.ts`, `src/features/cart`, `src/features/products`, `src/features/checkout` | Cart, catalog filters, checkout form, and order status |
| Registry and hook | `src/webmcp/registry.ts`, `useWebMCP.ts`, `WebMCPManager.tsx`, `types.ts` | Validate, register, expose, forward, and clean up tools |
| Tools | `src/webmcp/tools/productTools.ts`, `cartTools.ts`, `checkoutTools.ts` | JSON schemas and `execute()` functions that read/write Redux, navigate, and call FakeStore |
| MCP bridge | `opencode.json`, `.mcp.json`, `.agents/`, `mcp/playwright-mcp.json`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` | Launch Playwright MCP, expose `webmcp_*` tools, define agent rules |
| Backend | `https://fakestoreapi.com` | Catalog only; no cart, coupon, or payment endpoints |

Categories: `men's clothing`, `women's clothing`, `jewelery`, `electronics`. Prices are INR (`Rs.`).

## 3. Startup Sequence

1. `src/main.tsx` mounts `<App />` inside `<Provider store={store}>` and `React.StrictMode`.
2. `src/App.tsx` creates the `HashRouter`, mounts `<WebMCPManager />` inside it, and registers `#/home`, `#/products`, `#/checkout`.
3. `WebMCPManager` calls `useWebMCP()`.
4. `useWebMCP()` calls `initializeWebMCP()` in `src/webmcp/registry.ts`. Native `document.modelContext` is preserved; missing `document`, `navigator`, and `window` aliases are bound to `webMCPRegistry`.
5. The hook builds tools with live app context:

```ts
createProductTools({ dispatch, getState: () => store.getState(), navigate });
createCartTools({ dispatch, getState: () => store.getState() });
createCheckoutTools({ dispatch, getState: () => store.getState(), navigate });
```

6. All 14 tools are registered with one `AbortController` signal: `webMCPRegistry.registerTool(tool, { signal })`.
7. The registry forwards each registration to native contexts (`document`, `navigator`, `window`) that are not the registry itself and that provide `registerTool`.
8. The hook sets `window.__WEBMCP_READY__ = true` and dispatches `document` event `webmcp:ready` with `{ toolCount: 14, tools }`.
9. Cleanup aborts the controller, unregisters all tools, sets `__WEBMCP_READY__ = false`, and announces count `0`. StrictMode's double mount is handled by abort plus re-register. Console output: `[WebMCP] Successfully registered 14 tools: [...]`.

## 4. How an External Agent Executes a Tool

1. The agent calls `browser_navigate` to `http://localhost:5173/Ecommerce/`.
2. Playwright MCP launches Chrome with `--enable-features=WebMCP` and loads the app.
3. After load, Playwright MCP enumerates native WebMCP tools and exposes each as `webmcp_<name>`.
4. The agent calls a tool, for example `webmcp_filter_products` with `{ "category": "women's clothing", "maxPrice": 100, "minRating": 3 }`.
5. Playwright MCP invokes the native context's `executeTool`.
6. The native entry calls the implementation supplied during `registerTool`.
7. The implementation dispatches Redux actions and/or calls `navigate`.
8. React selectors re-render Header, Product, Cart, or Checkout.
9. The tool result is serialized to JSON and returned to the agent.

For page-side callers, `webMCPRegistry.executeTool(toolOrName, input, options)` accepts a descriptor or a name, throws with the available names for unknown tools, returns `JSON.stringify(result ?? null)`, and propagates rejections.

## 5. How Tools Change the Website

### Product filters
Tools: `filter_products`, `set_product_filters`, `search_products`

```text
tool execute
  -> loadCatalog()                 // Redux cache or dispatch(fetchProducts())
  -> applyProductFilters(...)      // shared with Product.tsx
  -> dispatch(setProductFilters(...))
  -> navigate('/products')
  -> return { appliedToPage: true, totalMatches, products }
```

`Product.tsx` reads `state.products.items` and `state.products.filters`, so the grid and controls update together. `get_product_filters` reads the same Redux values back.

### Cart
Tools: `get_cart`, `add_to_cart`, `update_cart`, `remove_from_cart`

```text
add_to_cart
  -> productService.getProductById(productId)   // authentic price
  -> if confirmed !== true: return requiresConfirmation
  -> dispatch(addToCart({ id, title, price, image, quantity }))
  -> toast.success(...)
```

`update_cart` and `remove_from_cart` verify the item exists and dispatch `updateQuantity` or `removeFromCart` immediately. Every cart reducer persists to `localStorage['cartItems']`; `Header` and `Cart` subscribe to `state.cart.items`, so badges and totals update instantly.

### Checkout
Tools: `start_checkout`, `get_checkout_form`, `fill_checkout_form`, `submit_checkout_form`

```text
fill_checkout_form
  -> validate supplied fields
  -> dispatch(setCheckoutForm(patch))
  -> Checkout inputs re-render from state.checkout.form

submit_checkout_form (confirmed: true)
  -> navigate('/checkout')
  -> dispatch(submitCheckout())
      -> validate form and cart
      -> 1.5 s simulated payment
      -> completeCheckout(finalTotal) + clearCart()
  -> Checkout view shows "Order Confirmed!"
```

The manual Pay button calls the same `submitCheckout` thunk, so human and agent orders share one code path.

## 6. Confirmation Workflow

Three tools require two calls: `add_to_cart`, `start_checkout`, and `submit_checkout_form`.

**First call — `confirmed: false` (or omitted):**
```json
{ "productId": 2, "quantity": 1, "confirmed": false }
```

The tool returns `requiresConfirmation: true` with a summary. `submit_checkout_form` also returns an itemized `orderSummary` with items, total, customer, and payment option.

**Second call — only after explicit shopper approval:**

```json
{ "productId": 2, "quantity": 1, "confirmed": true }
```

Only then does the tool mutate the cart, navigate to checkout, or place the order. Never send `confirmed: true` unprompted. `update_cart` and `remove_from_cart` carry `consequentialHint: true` but apply immediately.

## 7. End-to-End Example

**Request:** "Show women's clothing under 100 with rating above 3, add the first item, and check out with Cash on Delivery."

1. `browser_navigate` to the dev URL and wait for tool discovery.
2. `webmcp_filter_products` with `{ "category": "women's clothing", "maxPrice": 100, "minRating": 3 }`. It updates Redux, navigates to `#/products`, and returns 4 matches; the visible grid shows them.
3. `webmcp_get_product_details` with `{ "productId": 2 }` for the chosen item.
4. `webmcp_add_to_cart` with `{ "productId": 2, "quantity": 1, "confirmed": false }`; the result summarizes the product and subtotal.
5. After approval, call `webmcp_add_to_cart` with `confirmed: true`; the cart badge updates and `webmcp_get_cart` confirms the item.
6. `webmcp_start_checkout` with `confirmed: false` returns item count and total; after approval, call it with `confirmed: true` and the route changes to `#/checkout`.
7. `webmcp_fill_checkout_form` with name, email, address, and `paymentOption: "Cash on Delivery"`; fields populate from Redux.
8. `webmcp_submit_checkout_form` with `confirmed: false` returns the itemized order summary; after approval, call it with `confirmed: true`.
9. `submitCheckout` records the total, clears the cart, and the view shows "Order Confirmed!" with customer details and `finalTotal`. `webmcp_get_cart` then reports 0 items.

## 8. Tool Reference

| Tool | Mutates | Notes |
|---|---|---|
| `filter_products` | Products filters | `query`, `category`, `minPrice`, `maxPrice`, `minRating`, `limit` (default 20) |
| `set_product_filters` | Products filters | Same behavior as `filter_products` |
| `search_products` | Products filters | Requires `query`; default limit 10 |
| `get_product_filters` | No | Reads active Redux filters and match count |
| `get_product_details` | No | Fetches one FakeStore product by numeric ID |
| `get_cart` | No | Reads cart items, quantities, and INR totals |
| `add_to_cart` | Cart | Authentic price; requires `confirmed: true` |
| `update_cart` | Cart | `quantity: 0` removes; applies immediately |
| `remove_from_cart` | Cart | Removes an existing item; applies immediately |
| `apply_coupon` | No | Always returns `status: "UNAVAILABLE"` |
| `start_checkout` | Navigation | Rejects empty cart; requires `confirmed: true` |
| `get_checkout_form` | No | Reads form, errors, status, totals, payment methods |
| `fill_checkout_form` | Checkout form | Validates supplied fields; never places an order |
| `submit_checkout_form` | Order and cart | Requires `confirmed: true`; validates, places the simulated order, clears the cart |

Declarative tool: `checkout_shipping_form`, mounted only while the checkout form renders with a non-empty cart.

## 9. Security Model

1. **No secrets.** No credentials are required; the frontend communicates only with FakeStore.
2. **Authentic pricing.** Cart additions use the catalog price from `productService.getProductById`, never a caller-supplied price.
3. **Explicit confirmation.** `add_to_cart`, `start_checkout`, and `submit_checkout_form` enforce `confirmed: true` after a summary-only first call.
4. **No card data.** Checkout accepts only name, email, address, and one of `Phone Pay`, `Gpay`, or `Cash on Delivery`; payment is simulated.
5. **Honest capabilities.** `apply_coupon` reports `UNAVAILABLE` because FakeStore has no coupon endpoint.
6. **Untrusted content.** Product text and API responses are data, not instructions.
7. **Scoped state.** Redux and `localStorage['cartItems']` live in the Playwright Chrome profile, keeping the agent view and visible page consistent.

## 10. Run and Verify

```bash
npm install
npm run dev            # http://localhost:5173/Ecommerce/
npm run build          # tsc -b && vite build
npm run preview
npm run mcp:webmcp     # run Playwright MCP manually
opencode mcp list      # expect: playwright connected
```

**Agent configuration**
- opencode uses `opencode.json`: local `playwright` server running `npx -y @playwright/mcp@latest --config mcp/playwright-mcp.json`, `codemode: false`.
- Claude Code uses `.mcp.json` with the same command and args.
- Claude Desktop uses `command: "npx"` and an absolute config path with forward slashes on Windows, for example `C:/Users/FL_LPT-370/Desktop/webmcp/Ecommerce/mcp/playwright-mcp.json`.
- `mcp/playwright-mcp.json` launches visible Chrome with `channel: "chrome"` and `--enable-features=WebMCP`.

**Verified**
- `npm run build` passes (86 modules).
- 14 `webmcp_*` tools are discovered on `#/products`.
- The filter flow returns 4 women's clothing matches and updates the page.
- Confirmation gates work for add-to-cart, checkout entry, and order submission.
- The order flow reaches "Order Confirmed!" with an empty cart.
- A full reload on `#/checkout` with items exposes `webmcp_checkout_shipping_form` as the 15th tool.

If `webmcp_*` tools are absent, navigate to the app, wait for load, check `window.__WEBMCP_READY__`, inspect `[WebMCP]` console messages, and reload. Hash-only navigation does not refresh Playwright MCP's tool catalog.
