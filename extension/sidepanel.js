'use strict';

import {
  findStoreTab,
  describeTab,
  waitForTools,
  getPageTools,
  executePageTool,
} from './bridge.js';
import {
  CONFIRMATION_TOOLS,
  AFFIRMATION_RE,
  NEGATION_RE,
  isAbortError,
  detectAvailability,
  createAgentSession,
  promptAgent,
  buildSystemPrompt,
  buildIntentSchema,
  parseIntent,
  filterArguments,
  compactObservation,
  describePending,
  sanitize,
} from './agent.js';

const STORE_URL = 'http://localhost:5173/Ecommerce/';
const MAX_STEPS = 6;
const REFRESH_INTERVAL_MS = 15000;
const SUGGESTION_PROMPTS = [
  "What's in my cart?",
  "Show me women's clothing under Rs.2000 with rating above 4",
  'Find a gold necklace',
  'Start checkout',
];

const state = {
  tabId: null,
  tabLabel: '',
  tools: [],
  toolsByName: new Map(),
  catalogSignature: '',
  intentSchema: null,
  connecting: false,
  refreshTimer: 0,
  session: null,
  sessionSignature: '',
  availability: 'checking',
  downloadProgress: null,
  modelError: '',
  busy: false,
  abort: null,
  pending: null,
  hasMessages: false,
  generation: 0,
};

const el = {};

function cacheElements() {
  el.statusDot = document.getElementById('status-dot');
  el.statusLabel = document.getElementById('status-label');
  el.refresh = document.getElementById('refresh');
  el.newChat = document.getElementById('new-chat');
  el.banner = document.getElementById('banner');
  el.messages = document.getElementById('messages');
  el.welcome = document.getElementById('welcome');
  el.suggestions = document.getElementById('suggestions');
  el.pending = document.getElementById('pending');
  el.pendingMessage = document.getElementById('pending-message');
  el.confirm = document.getElementById('confirm');
  el.cancel = document.getElementById('cancel');
  el.form = document.getElementById('composer-form');
  el.input = document.getElementById('input');
  el.send = document.getElementById('send');
  el.stop = document.getElementById('stop');
}

function bindEvents() {
  el.form.addEventListener('submit', (event) => {
    event.preventDefault();
    void sendCurrent();
  });

  el.input.addEventListener('input', () => {
    autoResize();
    updateSendState();
  });

  el.input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      void sendCurrent();
    }
  });

  el.stop.addEventListener('click', stopRun);
  el.confirm.addEventListener('click', () => void confirmPending());
  el.cancel.addEventListener('click', () => cancelPending(true));
  el.refresh.addEventListener('click', () => void refreshConnection({ force: true, manual: true }));
  el.newChat.addEventListener('click', newChat);

  el.suggestions.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-prompt]');
    if (!button) return;
    el.input.value = button.dataset.prompt || '';
    autoResize();
    updateSendState();
    void sendCurrent();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.pending && !state.busy) cancelPending(true);
  });

  chrome.tabs.onActivated.addListener(() => scheduleRefresh());
  chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
    if (changeInfo.status === 'complete' || changeInfo.url) scheduleRefresh();
  });
  if (chrome.windows && chrome.windows.onFocusChanged) {
    chrome.windows.onFocusChanged.addListener(() => scheduleRefresh());
  }
}

function init() {
  cacheElements();
  bindEvents();
  renderSuggestions();
  el.welcome.hidden = false;
  updateSendState();
  void initModel();
  void refreshConnection();
  window.setInterval(() => {
    if (!state.busy) void refreshConnection({ silent: true });
  }, REFRESH_INTERVAL_MS);
}

function scheduleRefresh(delayMs = 400, options = {}) {
  window.clearTimeout(state.refreshTimer);
  state.refreshTimer = window.setTimeout(() => {
    if (!state.busy) void refreshConnection(options);
  }, delayMs);
}

function setStatus(kind, label) {
  el.statusDot.className = `dot dot-${kind}`;
  el.statusLabel.textContent = label;
}

function showBanner(tone, text, action) {
  el.banner.hidden = false;
  el.banner.dataset.tone = tone;
  el.banner.replaceChildren();

  const message = document.createElement('span');
  message.className = 'banner-text';
  message.textContent = text;
  el.banner.append(message);

  if (action && typeof action.run === 'function') {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'banner-action';
    button.textContent = action.label;
    button.addEventListener('click', action.run);
    el.banner.append(button);
  }
}

function hideBanner() {
  el.banner.hidden = true;
  el.banner.replaceChildren();
}

function updateBanner() {
  if (!state.tabId) {
    showBanner('info', `Open the store at ${STORE_URL} to connect.`, {
      label: 'Open store',
      run: openStore,
    });
    return;
  }

  if (state.tools.length === 0) {
    showBanner(
      'info',
      'Found the store tab. Waiting for its WebMCP tools — reload the store page if this stalls.'
    );
    return;
  }

  if (state.modelError) {
    showBanner('error', state.modelError, { label: 'Retry', run: retryModel });
    return;
  }

  switch (state.availability) {
    case 'checking':
      showBanner('info', "Checking Chrome's on-device AI model…");
      return;
    case 'unsupported':
      showBanner(
        'error',
        "Chrome's built-in AI (Prompt API) is unavailable. Use Chrome 138 or newer on a supported desktop, then retry."
      );
      return;
    case 'unavailable':
      showBanner(
        'error',
        "The on-device AI model is unavailable on this device. Check Chrome's AI settings, then retry."
      );
      return;
    case 'downloadable':
      showBanner('info', 'The on-device model needs a one-time download before we can chat.', {
        label: 'Download model',
        run: downloadModel,
      });
      return;
    case 'downloading':
      showBanner(
        'info',
        `Downloading the on-device model${state.downloadProgress != null ? ` — ${state.downloadProgress}%` : ''}…`
      );
      return;
    default:
      hideBanner();
  }
}

function renderSuggestions() {
  el.suggestions.replaceChildren();
  for (const prompt of SUGGESTION_PROMPTS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.prompt = prompt;
    button.textContent = prompt;
    el.suggestions.append(button);
  }
}

async function initModel() {
  state.availability = await detectAvailability();
  updateBanner();
}

function handleModelError(error) {
  if (isAbortError(error)) return;
  const message = String(error && error.message ? error.message : error);
  state.modelError = `Couldn't start the on-device model: ${message}`;
  updateBanner();
  console.warn('On-device model error:', error);
}

async function retryModel() {
  state.modelError = '';
  state.availability = await detectAvailability();
  updateBanner();
}

async function downloadModel() {
  try {
    await ensureSession();
  } catch (error) {
    handleModelError(error);
  }
}

async function openStore() {
  try {
    await chrome.tabs.create({ url: STORE_URL });
  } catch (error) {
    console.warn('Could not open the store tab:', error);
  }
  scheduleRefresh(1500, { force: true });
}

async function refreshConnection(options = {}) {
  if (state.connecting) return state.tools.length > 0;
  state.connecting = true;
  setStatus('searching', options.manual ? 'Reconnecting…' : 'Connecting…');

  try {
    const tab = await findStoreTab();
    if (!tab || tab.id == null) {
      state.tabId = null;
      state.tabLabel = '';
      resetTools();
      setStatus('offline', 'No store tab open');
      updateBanner();
      return false;
    }

    const previousTabId = state.tabId;
    state.tabId = tab.id;
    state.tabLabel = describeTab(tab);
    if (previousTabId !== tab.id) resetTools();

    const result = options.force
      ? await getPageTools(tab.id)
      : await waitForTools(tab.id, options.silent ? 1500 : 6000);
    const tools = result && result.ok && Array.isArray(result.tools) ? result.tools : [];
    const usable = tools.filter(
      (tool) => tool && typeof tool.name === 'string' && tool.name !== 'checkout_shipping_form'
    );

    if (usable.length === 0) {
      if (state.tools.length === 0) setStatus('searching', 'Store found · waiting for tools…');
      else setStatus('connected', `Connected · ${state.tabLabel}`);
      updateBanner();
      return state.tools.length > 0;
    }

    applyTools(usable);
    setStatus('connected', `Connected · ${state.tabLabel}`);
    updateBanner();
    if (options.manual) {
      appendAssistant(`Reconnected to ${state.tabLabel}. ${usable.length} store tools are ready.`);
    }
    return true;
  } catch (error) {
    console.warn('Connection refresh failed:', error);
    setStatus('offline', 'Connection failed');
    updateBanner();
    return false;
  } finally {
    state.connecting = false;
  }
}

function applyTools(tools) {
  state.tools = tools;
  state.toolsByName = new Map(tools.map((tool) => [tool.name, tool]));
  const signature = tools.map((tool) => tool.name).join('|');
  if (signature === state.catalogSignature) return;
  state.catalogSignature = signature;
  state.intentSchema = buildIntentSchema(tools);
  destroySession();
}

function resetTools() {
  state.tools = [];
  state.toolsByName = new Map();
  state.catalogSignature = '';
  state.intentSchema = null;
}

function destroySession() {
  if (state.session && typeof state.session.destroy === 'function') {
    try {
      state.session.destroy();
    } catch {
      /* ignore */
    }
  }
  state.session = null;
  state.sessionSignature = '';
}

async function ensureSession() {
  const signature = state.catalogSignature;
  if (state.session && state.sessionSignature === signature) return state.session;

  destroySession();
  if (state.tools.length === 0) throw new Error('The store tools are not connected.');

  state.modelError = '';
  const systemPrompt = buildSystemPrompt(state.tools);
  const session = await createAgentSession(systemPrompt, {
    monitor: (monitor) => {
      monitor.addEventListener('downloadprogress', (event) => {
        state.availability = 'downloading';
        state.downloadProgress = Math.round((Number(event.loaded) || 0) * 100);
        updateBanner();
      });
    },
  });

  state.session = session;
  state.sessionSignature = signature;
  state.availability = 'available';
  state.downloadProgress = null;
  updateBanner();
  return session;
}

function autoResize() {
  el.input.style.height = 'auto';
  el.input.style.height = `${Math.min(el.input.scrollHeight, 120)}px`;
}

function updateSendState() {
  el.send.disabled = state.busy || el.input.value.trim().length === 0;
}

function setBusy(busy) {
  state.busy = busy;
  el.input.disabled = busy;
  el.stop.hidden = !busy;
  el.send.hidden = busy;
  el.confirm.disabled = busy;
  el.cancel.disabled = busy;
  el.refresh.disabled = busy;
  updateSendState();
  if (!busy) el.input.focus();
}

function scrollToBottom() {
  el.messages.scrollTop = el.messages.scrollHeight;
}

function markConversationStarted() {
  if (state.hasMessages) return;
  state.hasMessages = true;
  el.welcome.hidden = true;
}

function appendMessage(role, text) {
  if (!text) return null;
  markConversationStarted();

  const article = document.createElement('article');
  article.className = `msg ${role}`;

  const label = document.createElement('span');
  label.className = 'visually-hidden';
  label.textContent = role === 'user' ? 'You said: ' : 'Assistant said: ';

  const body = document.createElement('span');
  body.textContent = text;

  article.append(label, body);
  el.messages.append(article);
  scrollToBottom();
  return article;
}

const appendUser = (text) => appendMessage('user', text);
const appendAssistant = (text) => appendMessage('assistant', text);

function showTyping() {
  const node = document.createElement('div');
  node.className = 'msg assistant typing';
  node.setAttribute('aria-label', 'Assistant is working');
  for (let index = 0; index < 3; index += 1) node.append(document.createElement('span'));
  el.messages.append(node);
  scrollToBottom();
  return {
    remove() {
      node.remove();
    },
  };
}

function addTrace(toolName, args, result, status) {
  markConversationStarted();

  const details = document.createElement('details');
  details.className = `trace trace-${status || 'ok'}`;

  const summary = document.createElement('summary');
  const dot = document.createElement('span');
  dot.className = 'trace-dot';
  const name = document.createElement('span');
  name.textContent = toolName;
  const statusLabel = document.createElement('span');
  statusLabel.className = 'trace-status';
  statusLabel.textContent =
    status === 'error' ? 'failed' : status === 'pending' ? 'confirm' : 'done';
  summary.append(dot, name, statusLabel);

  const pre = document.createElement('pre');
  let text;
  try {
    text = JSON.stringify({ arguments: sanitize(args || {}), result: sanitize(result) }, null, 2);
  } catch {
    text = String(result);
  }
  if (text && text.length > 2000) text = `${text.slice(0, 2000)}\n…`;
  pre.textContent = text || '';

  details.append(summary, pre);
  el.messages.append(details);
  scrollToBottom();
}

function renderPending() {
  if (!state.pending) {
    clearPending();
    return;
  }
  el.pendingMessage.textContent = state.pending.message;
  el.pending.hidden = false;
  el.confirm.disabled = state.busy;
  el.cancel.disabled = state.busy;
}

function clearPending() {
  state.pending = null;
  el.pending.hidden = true;
  el.pendingMessage.textContent = '';
}

function cancelPending(announce) {
  const hadPending = Boolean(state.pending);
  clearPending();
  if (announce && hadPending) appendAssistant('Okay, I cancelled that.');
}

async function sendCurrent() {
  if (state.busy) return;
  const text = el.input.value.trim();
  if (!text) return;
  el.input.value = '';
  autoResize();
  updateSendState();
  await handleUserMessage(text);
}

async function handleUserMessage(text) {
  appendUser(text);

  if (state.pending) {
    if (AFFIRMATION_RE.test(text)) {
      await confirmPending();
      return;
    }
    if (NEGATION_RE.test(text)) {
      cancelPending(false);
      appendAssistant('No problem — I cancelled that.');
      return;
    }
    clearPending();
  }

  if (!state.tabId || state.tools.length === 0) {
    const connected = await refreshConnection({ force: true });
    if (!connected) {
      appendAssistant(
        `I need the store open and loaded to help. Open ${STORE_URL}, then try again.`
      );
      return;
    }
  }

  if (state.availability === 'unsupported' || state.availability === 'unavailable') {
    appendAssistant(
      "Chrome's built-in AI model isn't available in this browser. Use Chrome 138+ on a supported device."
    );
    return;
  }

  await runLoop(text);
}

async function runLoop(initialPrompt) {
  if (state.busy) return;
  setBusy(true);

  const controller = new AbortController();
  state.abort = controller;
  const generation = state.generation;
  const executed = new Map();
  let lastObservation = null;
  let promptText = initialPrompt;

  try {
    const session = await ensureSession();
    if (generation !== state.generation) return;

    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (controller.signal.aborted) return;

      const typing = showTyping();
      let raw;
      try {
        raw = await promptAgent(session, promptText, state.intentSchema, controller.signal);
      } finally {
        typing.remove();
      }
      if (controller.signal.aborted) return;

      const intent = parseIntent(raw);
      if (!intent) {
        appendAssistant("Sorry — I didn't catch that. Could you rephrase?");
        return;
      }

      if (!intent.tool) {
        appendAssistant(intent.reply || describeObservation(lastObservation) || 'Done.');
        return;
      }

      const tool =
        state.toolsByName.get(intent.tool) || state.toolsByName.get(intent.tool.toLowerCase());
      if (!tool) {
        promptText = `Observation: there is no tool named "${intent.tool}". Available tools: ${state.tools
          .map((item) => item.name)
          .join(', ')}. Continue.`;
        continue;
      }

      const args = filterArguments(tool, intent.arguments);
      const callKey = `${tool.name}:${JSON.stringify(args)}`;
      if (executed.has(callKey) && !CONFIRMATION_TOOLS.has(tool.name)) {
        appendAssistant(describeObservation(lastObservation) || 'Done.');
        return;
      }
      executed.set(callKey, (executed.get(callKey) || 0) + 1);

      const result = await executePageTool(state.tabId, tool.name, args);
      if (!result.ok) {
        if (isConnectionError(result.reason)) {
          await recoverConnection();
          return;
        }
        lastObservation = { error: result.reason };
        addTrace(tool.name, args, lastObservation, 'error');
        promptText = `Observation: ${tool.name} failed: ${result.reason}. Continue.`;
        continue;
      }

      const data = result.data;

      if (CONFIRMATION_TOOLS.has(tool.name) && data && data.requiresConfirmation === true) {
        addTrace(tool.name, args, { requiresConfirmation: true }, 'pending');
        state.pending = {
          tool: tool.name,
          args,
          message: describePending(tool.name, data),
        };
        renderPending();
        appendAssistant(state.pending.message);
        return;
      }

      lastObservation = compactObservation(data);
      const failed = Boolean(data && (data.error === true || data.success === false));
      addTrace(tool.name, args, lastObservation, failed ? 'error' : 'ok');
      promptText = `Observation from ${tool.name}: ${JSON.stringify(
        lastObservation
      )}\nIf the shopper's request is complete, reply with "tool":"none". Otherwise call one more tool.`;
    }

    appendAssistant(
      describeObservation(lastObservation) ||
        "I've reached my step limit for this request — could you narrow it down?"
    );
  } catch (error) {
    if (isAbortError(error)) {
      if (generation === state.generation) appendAssistant('Stopped.');
      return;
    }
    const message = error && error.message ? error.message : String(error);
    if (/context|token|quota|input size|too large/i.test(message)) {
      destroySession();
      appendAssistant('I reached my context limit, so I cleared the chat memory. Please repeat the last request.');
      return;
    }
    if (state.availability === 'downloadable' || state.availability === 'downloading') {
      handleModelError(error);
      appendAssistant('The on-device model is still getting ready. Try again once the download finishes.');
      return;
    }
    handleModelError(error);
    appendAssistant(`I hit a problem: ${error && error.message ? error.message : error}`);
  } finally {
    setBusy(false);
    state.abort = null;
  }
}

function stopRun() {
  if (state.abort) state.abort.abort();
}

async function confirmPending() {
  const pending = state.pending;
  if (!pending || state.busy) return;

  clearPending();
  setBusy(true);
  const controller = new AbortController();
  state.abort = controller;

  try {
    const args = { ...pending.args, confirmed: true };
    const result = await executePageTool(state.tabId, pending.tool, args);

    if (!result.ok) {
      if (isConnectionError(result.reason)) {
        await recoverConnection();
        return;
      }
      addTrace(pending.tool, args, { error: result.reason }, 'error');
      appendAssistant(`That didn't go through: ${result.reason}`);
      return;
    }

    const data = result.data;
    const failed = Boolean(data && (data.error === true || data.success === false));
    addTrace(pending.tool, args, compactObservation(data), failed ? 'error' : 'ok');

    if (failed) {
      appendAssistant((data && data.message) || 'That action did not go through.');
      return;
    }

    appendAssistant(confirmationSuccessMessage(pending.tool, data));
  } catch (error) {
    if (isAbortError(error)) {
      appendAssistant('Stopped.');
      return;
    }
    appendAssistant(`I hit a problem: ${error && error.message ? error.message : error}`);
  } finally {
    setBusy(false);
    state.abort = null;
  }
}

function confirmationSuccessMessage(toolName, data) {
  if (toolName === 'start_checkout') {
    return 'Checkout is open. Send me the full name, email, delivery address, and payment option, and I will fill the form.';
  }
  if (data && typeof data.message === 'string' && data.message) return data.message;
  if (toolName === 'add_to_cart') return 'Added to your cart.';
  if (toolName === 'submit_checkout_form') return 'Your order is placed.';
  return 'Done.';
}

function describeObservation(observation) {
  if (!observation) return '';
  if (observation.error) return `That didn't work: ${observation.error}`;
  if (typeof observation.message === 'string' && observation.message) return observation.message;
  if (Array.isArray(observation.products)) {
    const total =
      observation.totalMatches === undefined ? observation.products.length : observation.totalMatches;
    return `I found ${total} matching product${total === 1 ? '' : 's'} and updated the Products page.`;
  }
  if (Array.isArray(observation.items)) {
    const count = observation.itemCount === undefined ? 0 : observation.itemCount;
    const amount = observation.totalAmount === undefined ? 0 : observation.totalAmount;
    return `Your cart has ${count} item${count === 1 ? '' : 's'} totaling Rs.${amount}.`;
  }
  if (observation.success === true || observation.status) return 'Done.';
  return '';
}

function isConnectionError(reason) {
  return (
    reason === 'unavailable' ||
    /No tab with id|Cannot access|Frame with ID|The tab was closed|No store/i.test(String(reason))
  );
}

async function recoverConnection() {
  appendAssistant('I lost the connection to the store tab. Reopen the store and try again.');
  await refreshConnection({ force: true });
}

function newChat() {
  state.generation += 1;
  stopRun();
  destroySession();
  clearPending();
  el.messages.querySelectorAll('.msg, .trace, .typing').forEach((node) => node.remove());
  state.hasMessages = false;
  el.welcome.hidden = false;
  el.input.value = '';
  autoResize();
  updateSendState();
  updateBanner();
  el.input.focus();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
