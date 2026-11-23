# AGENTS.md

## App

Vite + React ecommerce storefront (HashRouter). Dev URL: `http://localhost:5173/Ecommerce/`.

Routes:
- `#/home`
- `#/products`
- `#/checkout`

The dev server must be running: `npm run dev`.

The app exposes 14 imperative WebMCP tools on `document.modelContext` plus a declarative checkout form (`checkout_shipping_form`).

## Playwright MCP + WebMCP

The `playwright` MCP server configured in `opencode.json` launches Chrome with `--enable-features=WebMCP` and auto-collects the store's WebMCP tools as `webmcp_<name>` tools:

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

1. Call `browser_navigate` to `http://localhost:5173/Ecommerce/` first.
2. Wait for the page to load (WebMCP tools are collected after load).
3. Call `webmcp_*` tools to perform actions.

Prefer `webmcp_*` tools over clicking/typing. Only use `browser_*` tools if a WebMCP tool is missing.

## Examples

Catalog categories: `men's clothing`, `women's clothing`, `jewelery`, `electronics`. Prices are in INR (`Rs.`).

| User says | Tool |
| --- | --- |
| "Show me women's clothing under 100 with rating above 3" | `webmcp_filter_products` / `webmcp_set_product_filters` |
| "Search for shirts" | `webmcp_search_products` |
| "What filters are active?" | `webmcp_get_product_filters` |
| "Tell me about this product" | `webmcp_get_product_details` |
| "What's in my cart?" | `webmcp_get_cart` |
| "Add two of these to my cart" | `webmcp_add_to_cart` (two-step, see below) |
| "Change quantity to 3" | `webmcp_update_cart` |
| "Remove that item" | `webmcp_remove_from_cart` |
| "I want to check out" | `webmcp_start_checkout` (two-step, see below) |
| "Fill in my shipping details" | `webmcp_fill_checkout_form` |
| "Place my order" | `webmcp_submit_checkout_form` (two-step, see below) |

## Confirmation rules

These tools require two calls:

- `webmcp_add_to_cart`
- `webmcp_start_checkout`
- `webmcp_submit_checkout_form`

1. First call with `confirmed: false`, show the returned summary to the user, and ask for confirmation.
2. Call again with `confirmed: true` only after the user explicitly confirms.

Never pass `confirmed: true` unprompted.

## Checkout

Required fields: name, email, address, paymentOption (`Phone Pay`, `Gpay`, or `Cash on Delivery`).

1. Use `webmcp_fill_checkout_form` to fill the fields.
2. Use `webmcp_submit_checkout_form` (two-step, see above).

The declarative `checkout_shipping_form` tool only exists while the checkout form is mounted (cart must be non-empty). Playwright MCP discovers it as `webmcp_checkout_shipping_form` after a full page reload on `#/checkout`; prefer the imperative `fill_checkout_form` / `submit_checkout_form` tools.

## Coupons

`webmcp_apply_coupon` always returns `UNAVAILABLE`. Tell the user coupons are not available; do not retry.

## Fallback

If `webmcp_*` tools are not listed, call `browser_evaluate` with:

```js
async () => { const tools = await document.modelContext.getTools(); return tools.map(t => t.name); }
```

to confirm registration, and reload the page if needed.

Do not ask the user to enable Chrome flags manually — the Playwright MCP config already launches Chrome with `--enable-features=WebMCP`.

## State

App state (cart, filters) lives in the Playwright-controlled Chrome profile, so actions are visible in that browser window.
