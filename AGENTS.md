# AGENTS.md

## App

Vite + React ecommerce storefront (HashRouter). Dev URL: `http://localhost:5173/Ecommerce/`.

Routes:
- `#/home`
- `#/products`
- `#/checkout`

The dev server must be running: `npm run dev`.

The app exposes 14 imperative WebMCP tools on `document.modelContext` plus a declarative checkout form (`checkout_shipping_form`).

## CDP MCP + WebMCP (`store-cdp`)

The `store-cdp` MCP server runs with `node mcp/cdp-mcp-server.js` (`npm run mcp:cdp` runs it manually). It connects to Chrome over the DevTools Protocol on port 9222.

Start Chrome with remote debugging via `npm run chrome:cdp` (launcher `mcp/start-chrome.js`). It opens `http://localhost:5173/Ecommerce/` and listens on CDP port 9222. `npm run dev` must also be running.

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
2. Call the `store-cdp` tools by base name to perform actions.

## Examples

Catalog categories: `men's clothing`, `women's clothing`, `jewelery`, `electronics`. Prices are in INR (`Rs.`).

| User says | Tool |
| --- | --- |
| "Show me women's clothing under 100 with rating above 3" | `filter_products` / `set_product_filters` |
| "Search for shirts" | `search_products` |
| "What filters are active?" | `get_product_filters` |
| "Tell me about this product" | `get_product_details` |
| "What's in my cart?" | `get_cart` |
| "Add two of these to my cart" | `add_to_cart` (two-step, see below) |
| "Change quantity to 3" | `update_cart` |
| "Remove that item" | `remove_from_cart` |
| "I want to check out" | `start_checkout` (two-step, see below) |
| "Fill in my shipping details" | `fill_checkout_form` |
| "Place my order" | `submit_checkout_form` (two-step, see below) |

## Confirmation rules

These tools require two calls:

- `add_to_cart`
- `start_checkout`
- `submit_checkout_form`

1. First call with `confirmed: false`, show the returned summary to the user, and ask for confirmation.
2. Call again with `confirmed: true` only after the user explicitly confirms.

Never pass `confirmed: true` unprompted.

## Checkout

Required fields: `name`, `email`, `address`, `paymentOption` (`Phone Pay`, `Gpay`, or `Cash on Delivery`).

1. Use `fill_checkout_form` to fill the fields.
2. Use `submit_checkout_form` (two-step, see above).

The declarative `checkout_shipping_form` exists in the app but is NOT exposed by `store-cdp` (the server exposes the 14 imperative tools). Use `fill_checkout_form` / `submit_checkout_form`.

## Coupons

`apply_coupon` always returns `UNAVAILABLE`. Tell the user coupons are unavailable; do not retry.

## Fallback

If the `store-cdp` tools are not listed:

1. Ensure `npm run dev` and `npm run chrome:cdp` are running.
2. Check `http://127.0.0.1:9222/json/version`.
3. Retry.

Do not tell users to enable Chrome flags manually — the launcher already starts Chrome with remote debugging.

## State

App state (cart, filters) lives in Redux and the CDP-launched Chrome profile (temp `--user-data-dir`), so actions are visible in that Chrome window.
