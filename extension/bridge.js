'use strict';

export const STORE_PATHS = ['/Ecommerce', '/Ecommerce/'];

export function isStoreUrl(rawUrl) {
  if (!rawUrl) return false;
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const onEcommercePath =
    url.pathname === '/Ecommerce' || url.pathname.startsWith('/Ecommerce/');
  if (!onEcommercePath) return false;
  const host = url.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.github.io');
}

export function describeTab(tab) {
  if (!tab || !tab.url) return 'store';
  try {
    return new URL(tab.url).host;
  } catch {
    return 'store';
  }
}

export async function findStoreTab() {
  const tabs = await chrome.tabs.query({});
  const matching = tabs.filter((tab) => tab.id != null && isStoreUrl(tab.url));
  if (matching.length === 0) return null;

  const [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (active && active.id != null) {
    const hit = matching.find((tab) => tab.id === active.id);
    if (hit) return hit;
  }

  const activeAnywhere = matching.find((tab) => tab.active);
  if (activeAnywhere) return activeAnywhere;

  return matching
    .slice()
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
}

export async function getPageTools(tabId) {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: () => {
        const mc =
          (typeof document !== 'undefined' && document.modelContext) ||
          (typeof navigator !== 'undefined' && navigator.modelContext) ||
          (typeof window !== 'undefined' && window.modelContext) ||
          null;
        if (!mc || typeof mc.getTools !== 'function') {
          return { ok: false, reason: 'unavailable' };
        }
        return Promise.resolve(mc.getTools()).then(
          (tools) => ({
            ok: true,
            tools: (Array.isArray(tools) ? tools : []).map((tool) => ({
              name: tool.name,
              title: tool.title ?? null,
              description: tool.description,
              inputSchema: tool.inputSchema ?? null,
            })),
          }),
          (error) => ({ ok: false, reason: String(error && error.message ? error.message : error) })
        );
      },
    });
    return injection && injection.result ? injection.result : { ok: false, reason: 'no-result' };
  } catch (error) {
    return { ok: false, reason: String(error && error.message ? error.message : error) };
  }
}

export async function executePageTool(tabId, name, args) {
  try {
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      args: [String(name), args && typeof args === 'object' ? args : {}],
      func: async (toolName, toolArgs) => {
        const mc =
          (typeof document !== 'undefined' && document.modelContext) ||
          (typeof navigator !== 'undefined' && navigator.modelContext) ||
          (typeof window !== 'undefined' && window.modelContext) ||
          null;
        if (!mc || typeof mc.executeTool !== 'function') {
          return { ok: false, reason: 'unavailable' };
        }
        try {
          let raw;
          try {
            raw = await mc.executeTool(toolName, toolArgs);
          } catch (primaryError) {
            const tools =
              typeof mc.getTools === 'function' ? await mc.getTools().catch(() => []) : [];
            const match = Array.isArray(tools) ? tools.find((tool) => tool && tool.name === toolName) : null;
            if (!match) throw primaryError;
            raw = await mc.executeTool(match, toolArgs);
          }
          if (typeof raw === 'string') {
            try {
              return { ok: true, data: JSON.parse(raw) };
            } catch {
              return { ok: true, data: { message: raw } };
            }
          }
          return { ok: true, data: raw == null ? null : raw };
        } catch (error) {
          return { ok: false, reason: String(error && error.message ? error.message : error) };
        }
      },
    });
    return injection && injection.result ? injection.result : { ok: false, reason: 'no-result' };
  } catch (error) {
    return { ok: false, reason: String(error && error.message ? error.message : error) };
  }
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitForTools(tabId, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  let last = { ok: false, reason: 'timeout' };
  while (Date.now() < deadline) {
    last = await getPageTools(tabId);
    if (last.ok && Array.isArray(last.tools) && last.tools.length > 0) return last;
    if (!last.ok && last.reason !== 'unavailable') return last;
    await delay(400);
  }
  return last;
}
