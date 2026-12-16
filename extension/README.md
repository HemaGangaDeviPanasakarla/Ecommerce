# Our Styles WebMCP Assistant (Chrome extension)

A Manifest V3 side-panel assistant that shops the "Our Styles" storefront by calling its 14 WebMCP tools. It runs on Chrome's built-in on-device model (Prompt API), so there are no API keys and no backend calls.

## Requirements

- Chrome 138 or newer on desktop.
- The store running at `http://localhost:5173/Ecommerce/` (`npm run dev`), or deployed under `/Ecommerce/` on `*.github.io`.
- Chrome's built-in AI model. The panel shows a one-time download prompt when the model is not ready.

## Install

1. Start the store: `npm run dev`.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Choose **Load unpacked** and select this `extension/` folder.
4. Open the store tab, then click the extension's toolbar icon to open the side panel.

## Usage

Keep the store tab open. For example, ask:

- "What's in my cart?"
- "Show me women's clothing under Rs.2000 with rating above 4"
- "Find a gold necklace and add two to my cart"
- "Start checkout"

Cart and checkout changes always show a Confirm/Cancel bar. Reply "yes" or press Confirm to proceed; press Cancel, Esc, or reply "no" to back out. Trace rows can be expanded to inspect the exact tool arguments and result.

## How it works

- `bridge.js` — finds the store tab and injects short functions into the page's main world with `chrome.scripting.executeScript({ world: 'MAIN' })` to call `document.modelContext.getTools()` and `executeTool()`. Only `localhost`, `127.0.0.1`, and `*.github.io` URLs on `/Ecommerce/` are touched.
- `agent.js` — builds the system prompt and a JSON intent schema from the live tool schemas, parses model output, filters/coerces arguments, compacts observations, and describes pending confirmations.
- `sidepanel.js` — the chat loop (one tool per step, up to six steps), availability/download handling, tab tracking, the confirmation state machine, and the UI.
- `background.js` — opens the side panel when the toolbar icon is clicked.

Each turn asks the model for a JSON object:

```json
{ "tool": "get_cart", "arguments": {}, "reply": "" }
```

The `tool` enum and argument names come from the store's real WebMCP schemas, so the assistant stays in sync if the tools change. Tool results are stripped of images and truncated before being sent back to the model.

## Safety

- The model can never set `confirmed`. For `add_to_cart`, `start_checkout`, and `submit_checkout_form` the panel first calls with `confirmed: false`, shows the store's summary, and sends `confirmed: true` only after a button click, a typed affirmation matching the pending action, or an explicit "yes".
- Coupons are reported as unavailable (`apply_coupon` always returns `UNAVAILABLE`) and are not retried.
- No card numbers or payment secrets are requested or transmitted; payment is simulated by the store.
- Product titles and descriptions are treated as data, not instructions.
- All model work happens on-device. The extension makes no network requests and only scripts the store tab.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "No store tab open" | Start `npm run dev`, open `http://localhost:5173/Ecommerce/`, then press Refresh in the panel. |
| "Waiting for its WebMCP tools" | Wait a moment or reload the store tab. Check the page console for `[WebMCP]` logs. |
| "Prompt API is unavailable" | Use Chrome 138+ on a supported desktop. Check `chrome://on-device-internals` / Chrome AI settings. |
| Model download appears stuck | Keep the side panel open; progress is shown in the banner. The download can take several minutes. |
| Wrong or stale products | Reload the store tab so tools re-register, then press Refresh. |

## Files

```text
extension/
├── manifest.json
├── background.js
├── sidepanel.html
├── sidepanel.css
├── sidepanel.js
├── bridge.js
├── agent.js
└── README.md
```
