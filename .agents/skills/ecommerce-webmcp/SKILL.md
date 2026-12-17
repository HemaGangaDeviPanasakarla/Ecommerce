---
name: ecommerce-webmcp
description: Operate the "Our Styles" React WebMCP ecommerce storefront. Use this skill when asked to browse, search, filter products, manage the cart, or execute checkout on http://localhost:5173/Ecommerce/.
---

# E-Commerce WebMCP Operation Skill

 This skill guides the Antigravity agent in driving the **Our Styles** storefront using WebMCP tools exposed through the custom CDP MCP server (`store-cdp`).

## 1. Prerequisites & Startup

1. Ensure the Vite dev server is running on `http://localhost:5173/Ecommerce/`:
   ```bash
   npm run dev
   ```
2. Start Chrome with remote debugging:
   ```bash
   npm run chrome:cdp
   ```
   The launcher (`mcp/start-chrome.js`) opens `http://localhost:5173/Ecommerce/` and listens on CDP port 9222.
3. The CDP MCP server `store-cdp` is configured in `.agents/plugins/ecommerce-webmcp/mcp_config.json` and starts `node mcp/cdp-mcp-server.js`. It connects to Chrome over the Chrome DevTools Protocol and finds or opens the store tab.

## 2. Standard Workflow

1. **Ensure Startup:**
   Run `npm run dev` and `npm run chrome:cdp`. The `store-cdp` server finds or opens the store tab itself — no navigation call is needed.
2. **Use WebMCP Tools:**
   The tools are exposed by their base names (for example `filter_products`, `add_to_cart`).
   Always prefer these WebMCP tools over clicking or typing into DOM elements.

## 3. Two-Phase Confirmation Gate (Mandatory)

The following three tools have significant side effects and **strictly require user confirmation**:
- `add_to_cart`
- `start_checkout`
- `submit_checkout_form`

### Rules:
1. **First Call:** Always call with `confirmed: false` (or omit `confirmed`).
2. **Present Summary:** Show the returned summary (item title, authentic price, or order summary) to the user.
3. **Wait for Approval:** Ask the user clearly for confirmation.
4. **Second Call:** Call again with `confirmed: true` **only** after the user explicitly grants permission. Never pass `confirmed: true` unprompted.

## 4. Catalog & Pricing Rules

- **Categories:** `men's clothing`, `women's clothing`, `jewelery`, `electronics`
- **Currency:** Indian Rupee (`Rs.` / INR)
- **Authentic Pricing:** `add_to_cart` automatically fetches the official price from FakeStore; caller-supplied prices are ignored.

## 5. Checkout Process

- **Required Fields:** `name`, `email`, `address`, `paymentOption`
- **Supported Payment Options:** `Phone Pay`, `Gpay`, `Cash on Delivery`
- **Flow:**
  1. `start_checkout` (two-phase confirmation) -> navigates to `#/checkout`
  2. `fill_checkout_form` -> populates recipient information
  3. `submit_checkout_form` (two-phase confirmation) -> completes simulated order

## 6. Promotions & Coupons

- FakeStore does not provide a coupon or promotion API.
- `apply_coupon` always returns `status: "UNAVAILABLE"`.
- When asked to apply a coupon, inform the shopper directly that coupons are unavailable. Do not retry or guess codes.

## 7. Diagnostics & Fallback

If the `store-cdp` tools do not appear in the active MCP toolset:
1. Ensure the dev server is running on `http://localhost:5173/Ecommerce/` (`npm run dev`).
2. Ensure Chrome with remote debugging is running (`npm run chrome:cdp`).
3. Verify the CDP endpoint at `http://127.0.0.1:9222/json/version` responds.
4. Retry the tool call.
