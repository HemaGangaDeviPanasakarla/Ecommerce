# Project Workflow — External Agents and WebMCP

**Project:** React + TypeScript e-commerce storefront ("Our Styles")
**Purpose:** explain how an external agent drives the storefront through WebMCP tools, how tools are registered and discovered, and how each call changes the live website.

All actions are initiated by an external agent — opencode, Claude Code, Claude Desktop, or another MCP client. The storefront has no in-app conversational interface.

## 1. Architecture

```mermaid
flowchart TD
    Agent["External agent<br/>opencode / Claude Code / Claude Desktop"]
    MCP["MCP over stdio<br/>store-cdp tools"]
    CDP["store-cdp<br/>CDP MCP server"]
    Chrome["Chrome<br/>remote debugging :9222"]
    Native["Native document.modelContext"]
    Registry["webMCPRegistry<br/>forwarding + polyfill"]
    Tools["14 imperative tools"]
    Decl["Declarative form<br/>checkout_shipping_form"]
    Redux["Redux store"]
    UI["Header / Product / Cart / Checkout"]
    FakeStore["FakeStore API"]
    Agent -->|"tool call"| MCP --> CDP --> Chrome --> Native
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
| MCP bridge | `opencode.json`, `.mcp.json`, `.agents/`, `mcp/cdp-mcp-server.js`, `mcp/start-chrome.js`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` | Start Chrome with remote debugging, run `store-cdp` over CDP, expose the 14 base-name tools, define agent rules |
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
8. The hook sets a boolean readiness flag on `window` and dispatches `document` event `webmcp:ready` with `{ toolCount: 14, tools }`.
9. Cleanup aborts the controller, unregisters all tools, clears the readiness flag, and announces count `0`. StrictMode's double mount is handled by abort plus re-register. Console output: `[WebMCP] Successfully registered 14 tools: [...]`.

## 4. How an External Agent Executes a Tool

1. Start the Vite dev server (`npm run dev`) and Chrome with remote debugging (`npm run chrome:cdp`, listening on CDP port 9222 and opening `http://localhost:5173/Ecommerce/`).
2. The `store-cdp` MCP server connects to Chrome over the Chrome DevTools Protocol and finds or opens the store tab.
3. The server calls the page's `document.modelContext.getTools()` to enumerate the 14 tools and exposes them by base name.
4. The agent calls a tool, for example `filter_products` with `{ "category": "women's clothing", "maxPrice": 100, "minRating": 3 }`.
5. `store-cdp` calls the page's `executeTool` (using the native tool-object fallback when a name is supplied).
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

1. Start `npm run dev` and `npm run chrome:cdp`; `store-cdp` finds or opens the store tab over CDP and discovers the tools.
2. `filter_products` with `{ "category": "women's clothing", "maxPrice": 100, "minRating": 3 }`. It updates Redux, navigates to `#/products`, and returns 4 matches; the visible grid shows them.
3. `get_product_details` with `{ "productId": 2 }` for the chosen item.
4. `add_to_cart` with `{ "productId": 2, "quantity": 1, "confirmed": false }`; the result summarizes the product and subtotal.
5. After approval, call `add_to_cart` with `confirmed: true`; the cart badge updates and `get_cart` confirms the item.
6. `start_checkout` with `confirmed: false` returns item count and total; after approval, call it with `confirmed: true` and the route changes to `#/checkout`.
7. `fill_checkout_form` with name, email, address, and `paymentOption: "Cash on Delivery"`; fields populate from Redux.
8. `submit_checkout_form` with `confirmed: false` returns the itemized order summary; after approval, call it with `confirmed: true`.
9. `submitCheckout` records the total, clears the cart, and the view shows "Order Confirmed!" with customer details and `finalTotal`. `get_cart` then reports 0 items.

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

Declarative form: `checkout_shipping_form`, mounted only while the checkout form renders with a non-empty cart. It is an in-app page capability only; `store-cdp` exposes the 14 imperative tools and not the form.

## 9. Security Model

1. **No secrets.** No credentials are required; the frontend communicates only with FakeStore.
2. **Authentic pricing.** Cart additions use the catalog price from `productService.getProductById`, never a caller-supplied price.
3. **Explicit confirmation.** `add_to_cart`, `start_checkout`, and `submit_checkout_form` enforce `confirmed: true` after a summary-only first call.
4. **No card data.** Checkout accepts only name, email, address, and one of `Phone Pay`, `Gpay`, or `Cash on Delivery`; payment is simulated.
5. **Honest capabilities.** `apply_coupon` reports `UNAVAILABLE` because FakeStore has no coupon endpoint.
6. **Untrusted content.** Product text and API responses are data, not instructions.
7. **Scoped state.** Redux and `localStorage['cartItems']` live in the CDP-launched Chrome profile (temp `--user-data-dir`), keeping the agent view and visible page consistent.

## 10. Run and Verify

```bash
npm install
npm run dev            # http://localhost:5173/Ecommerce/
npm run build          # tsc -b && vite build
npm run preview
npm run chrome:cdp     # start Chrome with remote debugging (CDP :9222)
npm run mcp:cdp        # run store-cdp MCP server manually
opencode mcp list      # expect: store-cdp connected
```

**Agent configuration**
- opencode uses `opencode.json`: local `store-cdp` server with `command: ["node","mcp/cdp-mcp-server.js"]`, `codemode: false`, and timeouts `startup: 60000`, `catalog: 30000`, `execution: 120000`.
- Claude Code uses `.mcp.json` with `"store-cdp": { "command": "node", "args": ["mcp/cdp-mcp-server.js"] }`.
- Claude Desktop uses `"store-cdp"` with `command: "node"` and `args: ["mcp/cdp-mcp-server.js"]`, using an absolute path with forward slashes on Windows if needed.
- `mcp/start-chrome.js` (`npm run chrome:cdp`) launches Chrome with remote debugging on port 9222 and opens the store; `mcp/cdp-mcp-server.js` (`store-cdp`) connects to it over the DevTools Protocol.

**Verified**
- `npm run build` passes (86 modules).
- 14 `store-cdp` tools are discovered on `#/products`.
- The filter flow returns 4 women's clothing matches and updates the page.
- Confirmation gates work for add-to-cart, checkout entry, and order submission.
- The order flow reaches "Order Confirmed!" with an empty cart.

If the `store-cdp` tools are absent, ensure `npm run dev` and `npm run chrome:cdp` are running, verify Chrome is listening on CDP port 9222 via `http://127.0.0.1:9222/json/version`, and retry. The server finds or opens the store tab itself.
