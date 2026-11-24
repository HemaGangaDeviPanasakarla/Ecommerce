# GEMINI.md

## Application

Vite + React ecommerce storefront (HashRouter).
Dev URL: `http://localhost:5173/Ecommerce/`

Routes:
- `#/home`
- `#/products`
- `#/checkout`

Make sure the dev server is running before attempting browser navigation:
```bash
npm run dev
```

The application registers 14 imperative WebMCP tools on `document.modelContext` and 1 declarative checkout form (`checkout_shipping_form`).

## Playwright MCP & Antigravity

Antigravity uses the Playwright MCP server configured in `.agents/plugins/ecommerce-webmcp/mcp_config.json`.
The server starts Chrome with `--enable-features=WebMCP` and auto-collects the store's WebMCP tools under the `webmcp_<name>` prefix:

- `webmcp_filter_products`
- `webmcp_set_product_filters`
- `webmcp_search_products`
- `webmcp_get_product_filters`
- `webmcp_get_product_details`
- `webmcp_get_cart`
- `webmcp_add_to_cart`
- `webmcp_update_cart`
- `webmcp_remove_from_cart`
- `webmcp_apply_coupon`
- `webmcp_start_checkout`
- `webmcp_get_checkout_form`
- `webmcp_fill_checkout_form`
- `webmcp_submit_checkout_form`

## Workflow

1. Navigate to `http://localhost:5173/Ecommerce/`.
2. Wait for the page to load (WebMCP tools register after load).
3. Call `webmcp_*` tools to perform operations.

**Rule:** Always prefer `webmcp_*` tools over clicking and typing into the DOM. Only use raw browser clicking/typing if a WebMCP tool is unavailable.

## Two-Phase Confirmation Rules

The following tools perform consequential actions and **must follow the two-phase confirmation protocol**:
- `webmcp_add_to_cart`
- `webmcp_start_checkout`
- `webmcp_submit_checkout_form`

### Protocol:
1. First call with `confirmed: false` (or omitted). Show the returned summary to the user and request explicit confirmation.
2. Call again with `confirmed: true` only after the user explicitly confirms.
3. Never pass `confirmed: true` unprompted.

## Catalog & Currency

- Catalog categories: `men's clothing`, `women's clothing`, `jewelery`, `electronics`.
- Currency: Indian Rupees (`Rs.` / INR).

## Checkout Guidelines

- Required fields: `name`, `email`, `address`, `paymentOption` (`Phone Pay`, `Gpay`, or `Cash on Delivery`).
- Step 1: Use `webmcp_fill_checkout_form` to fill the inputs.
- Step 2: Use `webmcp_submit_checkout_form` with the two-phase confirmation protocol.

## Coupons

- `webmcp_apply_coupon` always returns `UNAVAILABLE`.
- Inform the user that discount coupons are not supported by the external store API; do not retry.

## Diagnostic Fallback

If `webmcp_*` tools are not detected, evaluate the following in the page:
```javascript
async () => {
  const tools = await document.modelContext.getTools();
  return tools.map(t => t.name);
}
```
Reload `http://localhost:5173/Ecommerce/` if needed.
