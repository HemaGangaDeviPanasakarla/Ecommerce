---
name: ecommerce-webmcp
description: Operate the "Our Styles" React WebMCP ecommerce storefront. Use this skill when asked to browse, search, filter products, manage the cart, or execute checkout on http://localhost:5173/Ecommerce/.
---

# E-Commerce WebMCP Operation Skill

This skill guides the Antigravity agent in driving the **Our Styles** storefront using WebMCP tools exposed through the Playwright MCP bridge.

## 1. Prerequisites & Startup

1. Ensure the Vite dev server is running on `http://localhost:5173/Ecommerce/`:
   ```bash
   npm run dev
   ```
2. The Playwright MCP server is configured in `.agents/plugins/ecommerce-webmcp/mcp_config.json` and launches Chrome with `--enable-features=WebMCP`.

## 2. Standard Workflow

1. **Navigate to App:**
   Call `browser_navigate` (or use Playwright MCP navigate) to `http://localhost:5173/Ecommerce/`.
2. **Wait for Load:**
   The WebMCP tools are registered on `document.modelContext` once the page initializes.
3. **Use WebMCP Tools:**
   The tools will be exposed with prefix `webmcp_<name>`.
   Always prefer `webmcp_*` tools over clicking or typing into DOM elements. Only fall back to generic browser actions if a WebMCP tool is missing.

## 3. Two-Phase Confirmation Gate (Mandatory)

The following three tools have significant side effects and **strictly require user confirmation**:
- `webmcp_add_to_cart`
- `webmcp_start_checkout`
- `webmcp_submit_checkout_form`

### Rules:
1. **First Call:** Always call with `confirmed: false` (or omit `confirmed`).
2. **Present Summary:** Show the returned summary (item title, authentic price, or order summary) to the user.
3. **Wait for Approval:** Ask the user clearly for confirmation.
4. **Second Call:** Call again with `confirmed: true` **only** after the user explicitly grants permission. Never pass `confirmed: true` unprompted.

## 4. Catalog & Pricing Rules

- **Categories:** `men's clothing`, `women's clothing`, `jewelery`, `electronics`
- **Currency:** Indian Rupee (`Rs.` / INR)
- **Authentic Pricing:** `webmcp_add_to_cart` automatically fetches the official price from FakeStore; caller-supplied prices are ignored.

## 5. Checkout Process

- **Required Fields:** `name`, `email`, `address`, `paymentOption`
- **Supported Payment Options:** `Phone Pay`, `Gpay`, `Cash on Delivery`
- **Flow:**
  1. `webmcp_start_checkout` (two-phase confirmation) -> navigates to `#/checkout`
  2. `webmcp_fill_checkout_form` -> populates recipient information
  3. `webmcp_submit_checkout_form` (two-phase confirmation) -> completes simulated order

## 6. Promotions & Coupons

- FakeStore does not provide a coupon or promotion API.
- `webmcp_apply_coupon` always returns `status: "UNAVAILABLE"`.
- When asked to apply a coupon, inform the shopper directly that coupons are unavailable. Do not retry or guess codes.

## 7. Diagnostics & Fallback

If `webmcp_*` tools do not appear in the active MCP toolset:
1. Ensure the dev server is active and accessible at `http://localhost:5173/Ecommerce/`.
2. Check tool registration via `browser_evaluate`:
   ```javascript
   async () => {
     const tools = await document.modelContext.getTools();
     return tools.map(t => t.name);
   }
   ```
3. Inspect `window.__WEBMCP_READY__` or listen for the `webmcp:ready` event.
