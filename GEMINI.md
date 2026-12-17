# GEMINI.md

## Application

Vite + React ecommerce storefront (HashRouter).
Dev URL: `http://localhost:5173/Ecommerce/`

Routes:
- `#/home`
- `#/products`
- `#/checkout`

Make sure the dev server is running before attempting actions:
```bash
npm run dev
```

The application registers 14 imperative WebMCP tools on `document.modelContext` and 1 declarative checkout form (`checkout_shipping_form`).

## CDP MCP & Antigravity

Antigravity uses the `store-cdp` MCP server configured in `.agents/plugins/ecommerce-webmcp/mcp_config.json`, which runs `node mcp/cdp-mcp-server.js`.

Prerequisites:
- Start the dev server: `npm run dev`.
- Start Chrome with remote debugging via `npm run chrome:cdp` (launcher `mcp/start-chrome.js`). It opens `http://localhost:5173/Ecommerce/` and listens on CDP port 9222.

The `store-cdp` server finds or opens the store tab itself — there is no navigation step. It exposes the 14 imperative tools (a client may show a server prefix on the names; the base names are):

- `filter_products`
- `set_product_filters`
- `search_products`
- `get_product_filters`
- `get_product_details`
- `get_cart`
- `add_to_cart`
- `update_cart`
- `remove_from_cart`
- `apply_coupon`
- `start_checkout`
- `get_checkout_form`
- `fill_checkout_form`
- `submit_checkout_form`

## Workflow

1. Ensure `npm run dev` and `npm run chrome:cdp` are running.
2. Call the `store-cdp` tools by base name to perform operations.

**Rule:** Always prefer the `store-cdp` tools over clicking and typing into the DOM. Only use raw browser clicking/typing if a tool is unavailable.

## Two-Phase Confirmation Rules

The following tools perform consequential actions and **must follow the two-phase confirmation protocol**:
- `add_to_cart`
- `start_checkout`
- `submit_checkout_form`

### Protocol:
1. First call with `confirmed: false` (or omitted). Show the returned summary to the user and request explicit confirmation.
2. Call again with `confirmed: true` only after the user explicitly confirms.
3. Never pass `confirmed: true` unprompted.

## Catalog & Currency

- Catalog categories: `men's clothing`, `women's clothing`, `jewelery`, `electronics`.
- Currency: Indian Rupees (`Rs.` / INR).

## Checkout Guidelines

- Required fields: `name`, `email`, `address`, `paymentOption` (`Phone Pay`, `Gpay`, or `Cash on Delivery`).
- Step 1: Use `fill_checkout_form` to fill the inputs.
- Step 2: Use `submit_checkout_form` with the two-phase confirmation protocol.

The declarative `checkout_shipping_form` exists in the app but is NOT exposed by `store-cdp`; use `fill_checkout_form` / `submit_checkout_form`.

## Coupons

- `apply_coupon` always returns `UNAVAILABLE`.
- Inform the user that discount coupons are not supported by the external store API; do not retry.

## Diagnostic Fallback

If the `store-cdp` tools are not detected:
1. Ensure `npm run dev` and `npm run chrome:cdp` are running.
2. Check `http://127.0.0.1:9222/json/version` responds.
3. Retry the tool call.

Do not tell users to enable Chrome flags manually — the launcher already starts Chrome with remote debugging.
