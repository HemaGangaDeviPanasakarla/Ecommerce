'use strict';

export const CONFIRMATION_TOOLS = new Set([
  'add_to_cart',
  'start_checkout',
  'submit_checkout_form',
]);

export const AFFIRMATION_RE =
  /^\s*(?:yes|yep|yeah|sure|ok(?:ay)?|confirm(?:ed)?|proceed|go ahead|do it|place (?:the |my )?order|add (?:it|them)|remove (?:it|them))(?:\s+please)?\s*[.!]*\s*$/i;

export const NEGATION_RE = /^\s*(?:no|nope|cancel|stop|don'?t|do not|never ?mind)\b/i;

export function isAbortError(error) {
  return Boolean(
    error && (error.name === 'AbortError' || error.code === 20 || /aborted/i.test(String(error.message || '')))
  );
}

export async function detectAvailability() {
  const languageModel = globalThis.LanguageModel;
  if (!languageModel || typeof languageModel.create !== 'function') return 'unsupported';
  try {
    const value = await languageModel.availability();
    if (value === 'readily') return 'available';
    if (value === 'after-download') return 'downloadable';
    if (value === 'no') return 'unavailable';
    return value;
  } catch {
    return 'unavailable';
  }
}

export async function createAgentSession(systemPrompt, options = {}) {
  const languageModel = globalThis.LanguageModel;
  if (!languageModel || typeof languageModel.create !== 'function') {
    throw new Error('Chrome Prompt API is not available in this browser.');
  }
  const createOptions = {
    initialPrompts: [{ role: 'system', content: systemPrompt }],
    expectedInputs: [{ type: 'text', languages: ['en'] }],
    expectedOutputs: [{ type: 'text', languages: ['en'] }],
  };
  if (typeof options.monitor === 'function') createOptions.monitor = options.monitor;
  try {
    return await languageModel.create(createOptions);
  } catch (error) {
    if (isAbortError(error)) throw error;
    const name = error && error.name;
    const message = String((error && error.message) || error);
    const retryable =
      name === 'NotSupportedError' || /expectedInput|expectedOutput|initialPrompts/i.test(message);
    if (!retryable) throw error;
    const fallback = { initialPrompts: createOptions.initialPrompts };
    if (createOptions.monitor) fallback.monitor = createOptions.monitor;
    return languageModel.create(fallback);
  }
}

export async function promptAgent(session, text, schema, signal) {
  if (schema) {
    try {
      return await session.prompt(text, { responseConstraint: schema, signal });
    } catch (error) {
      if (isAbortError(error)) throw error;
      const name = error && error.name;
      const message = String((error && error.message) || error);
      const unsupported =
        name === 'NotSupportedError' || /responseConstraint|constraint|schema|grammar/i.test(message);
      if (!unsupported) throw error;
    }
  }
  return session.prompt(text, { signal });
}

function summarizeArgs(schema) {
  if (!schema || typeof schema !== 'object' || !schema.properties) return '';
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const parts = [];
  for (const [name, prop] of Object.entries(schema.properties)) {
    if (name === 'confirmed' || !prop || typeof prop !== 'object') continue;
    let type = prop.type || 'value';
    if (type === 'integer') type = 'number';
    const optional = required.has(name) ? '' : '?';
    let detail = `${name}${optional}: ${type}`;
    if (Array.isArray(prop.enum) && prop.enum.length > 0) {
      const values = prop.enum.slice(0, 6).map((value) => JSON.stringify(value)).join(' | ');
      detail += ` (one of ${values})`;
    }
    parts.push(detail);
  }
  return parts.join(', ');
}

export function buildSystemPrompt(tools) {
  const lines = tools.map((tool) => {
    const args = summarizeArgs(tool.inputSchema);
    return `- ${tool.name}: ${tool.description}${args ? ` Args: ${args}.` : ''}`;
  });

  const hasFilter = tools.some((tool) => tool.name === 'filter_products');
  const hasSetFilters = tools.some((tool) => tool.name === 'set_product_filters');
  const duplicateNote =
    hasFilter && hasSetFilters
      ? 'filter_products and set_product_filters do the same thing: prefer set_product_filters, or search_products when the shopper gives a keyword.'
      : '';

  return [
    `You are the Our Styles shopping assistant, running in a Chrome side panel. You act on the store through its WebMCP tools and you see their real results.`,
    `Store: Our Styles. Prices are in Indian rupees (INR, displayed as "Rs."). Categories: "men's clothing", "women's clothing", "jewelery", "electronics". Payment options: "Phone Pay", "Gpay", "Cash on Delivery".`,
    'Tools available on the store page:',
    ...lines,
    duplicateNote,
    'Respond with ONLY a JSON object: {"tool": string, "arguments": object, "reply": string}.',
    'Set "tool" to one of the tool names above, or "none" when no tool is needed. Put only that tool\'s argument names in "arguments".',
    '"reply" is the short shopper-facing message (two sentences maximum). Never put JSON or tool names in "reply".',
    'Rules:',
    '1. Look things up before answering. For cart questions call get_cart. For product questions search or filter first. Never invent product IDs, prices, ratings, or stock; reuse IDs returned by tools.',
    '2. You can use several tools in a row; after each tool result you will be asked to continue. Call at most one tool per response.',
    '3. NEVER include "confirmed". The app asks the shopper to confirm add_to_cart, start_checkout, and submit_checkout_form. Never claim an action happened until a tool result confirms it.',
    '4. Checkout: call start_checkout, collect full name, email, delivery address, and payment option, call fill_checkout_form, then call submit_checkout_form. Never ask for card numbers or payment secrets.',
    '5. Coupons are not available: apply_coupon always reports UNAVAILABLE. Say coupons cannot be applied and do not retry.',
    '6. If details are missing, ask for them with "tool":"none". Keep replies friendly, accurate, and brief. Only quote prices that came from tool results.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildIntentSchema(tools) {
  const names = tools.map((tool) => tool.name);
  const properties = {};

  for (const tool of tools) {
    const schema = tool.inputSchema;
    if (!schema || typeof schema !== 'object' || !schema.properties) continue;
    for (const [name, prop] of Object.entries(schema.properties)) {
      if (name === 'confirmed' || properties[name] || !prop || typeof prop !== 'object') continue;
      const type =
        prop.type === 'integer'
          ? 'number'
          : prop.type === 'string' || prop.type === 'number' || prop.type === 'boolean'
            ? prop.type
            : 'string';
      const entry = { type };
      if (Array.isArray(prop.enum)) {
        const values = prop.enum.filter((value) => typeof value === 'string' || typeof value === 'number');
        if (values.length > 0) entry.enum = values;
      }
      properties[name] = entry;
    }
  }

  const argumentsSchema =
    Object.keys(properties).length > 0
      ? { type: 'object', properties, additionalProperties: false }
      : { type: 'object' };

  return {
    type: 'object',
    properties: {
      tool: { type: 'string', enum: [...names, 'none'] },
      arguments: argumentsSchema,
      reply: { type: 'string' },
    },
    required: ['tool', 'arguments', 'reply'],
    additionalProperties: false,
  };
}

export function parseIntent(raw) {
  if (typeof raw !== 'string') return null;
  const text = raw.replace(/```(?:json)?/gi, '').trim();
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first === -1 || last <= first) return null;

  let value;
  try {
    value = JSON.parse(text.slice(first, last + 1));
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;

  const rawTool = typeof value.tool === 'string' ? value.tool.trim() : '';
  const tool = rawTool && rawTool.toLowerCase() !== 'none' ? rawTool : null;
  const args =
    value.arguments && typeof value.arguments === 'object' && !Array.isArray(value.arguments)
      ? value.arguments
      : {};
  const reply = typeof value.reply === 'string' ? value.reply.trim() : '';

  return { tool, arguments: args, reply };
}

function coerceArgument(prop, raw) {
  if (raw === undefined || raw === null) return undefined;

  if (prop.type === 'integer' || prop.type === 'number') {
    const num = Number(raw);
    if (!Number.isFinite(num)) return undefined;
    let value = prop.type === 'integer' ? Math.trunc(num) : num;
    if (typeof prop.minimum === 'number' && value < prop.minimum) value = prop.minimum;
    if (typeof prop.maximum === 'number' && value > prop.maximum) value = prop.maximum;
    return value;
  }

  if (prop.type === 'boolean') {
    if (raw === true || raw === 'true' || raw === 'yes') return true;
    if (raw === false || raw === 'false' || raw === 'no') return false;
    return undefined;
  }

  const text = String(raw).trim();
  if (Array.isArray(prop.enum) && prop.enum.length > 0) {
    const exact = prop.enum.find(
      (value) => typeof value === 'string' && value.toLowerCase() === text.toLowerCase()
    );
    if (exact !== undefined) return exact;
    const loose = prop.enum.find(
      (value) =>
        typeof value === 'string' &&
        value.toLowerCase().replace(/['’]/g, '') === text.toLowerCase().replace(/['’]/g, '')
    );
    if (loose !== undefined) return loose;
    return undefined;
  }
  return text;
}

export function filterArguments(tool, rawArgs) {
  const out = {};
  const schema = tool && tool.inputSchema;
  const props = schema && typeof schema === 'object' ? schema.properties : null;
  if (!props || !rawArgs || typeof rawArgs !== 'object') return out;

  for (const [name, prop] of Object.entries(props)) {
    if (name === 'confirmed') continue;
    if (!Object.prototype.hasOwnProperty.call(rawArgs, name)) continue;
    const value = coerceArgument(prop || {}, rawArgs[name]);
    if (value !== undefined) out[name] = value;
  }
  return out;
}

const DROP_KEYS = /^(?:image|images|thumbnail|inputSchema|outputSchema)$/i;
const MAX_STRING = 200;
const MAX_ARRAY = 6;
const MAX_DEPTH = 4;

export function sanitize(value, depth = 0) {
  if (value === null || value === undefined) return value;
  const type = typeof value;
  if (type === 'string') {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING - 3)}...` : value;
  }
  if (type === 'number' || type === 'boolean') return value;
  if (type !== 'object') return String(value);
  if (depth >= MAX_DEPTH) return Array.isArray(value) ? `[${value.length} items]` : '[object]';
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ARRAY).map((item) => sanitize(item, depth + 1));
    if (value.length > MAX_ARRAY) items.push(`... ${value.length - MAX_ARRAY} more`);
    return items;
  }
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (DROP_KEYS.test(key)) continue;
    out[key] = sanitize(item, depth + 1);
  }
  return out;
}

export function compactObservation(data) {
  if (data === null || data === undefined) return { result: null };
  if (typeof data !== 'object') return { result: sanitize(String(data)) };
  if (data.error === true) return { error: String(data.message || 'Tool error') };

  if (Array.isArray(data.products)) {
    const products = data.products.slice(0, 5).map((product) => ({
      id: product.id,
      title: product.title,
      price: product.price,
      category: product.category,
      rating: product.rating,
    }));
    const observation = {
      appliedFilters: sanitize(data.appliedFilters),
      totalMatches: data.totalMatches,
      returnedCount: data.returnedCount,
      products,
    };
    const total = typeof data.totalMatches === 'number' ? data.totalMatches : data.products.length;
    if (total > products.length) observation.note = `Only the first ${products.length} matches are shown.`;
    return observation;
  }

  if (data.form && typeof data.form === 'object') {
    return sanitize({
      form: data.form,
      errors: data.errors,
      orderConfirmed: data.orderConfirmed,
      finalTotal: data.finalTotal,
      cartItemCount: data.cartItemCount,
      message: data.message,
    });
  }

  if (Array.isArray(data.items) && data.itemCount !== undefined) {
    return {
      itemCount: data.itemCount,
      uniqueItemCount: data.uniqueItemCount,
      totalAmount: data.totalAmount,
      currency: data.currency,
      items: data.items.slice(0, 8).map((item) => ({
        id: item.id,
        title: item.title,
        price: item.price,
        quantity: item.quantity,
      })),
    };
  }

  if (data.found === true && data.product) {
    return { found: true, product: sanitize(data.product) };
  }

  return sanitize(data);
}

function formatAmount(value) {
  return typeof value === 'number' ? value.toFixed(2) : String(value === undefined ? '0' : value);
}

function cleanModelInstructions(message) {
  return message
    .replace(/\s*(?:please\s+)?(?:invoke|call)\s+[^.]*?confirmed:\s*true[^.]*\.?/gi, '')
    .replace(/\s*by passing confirmed:\s*true[^.]*\.?/gi, '')
    .trim();
}

export function describePending(toolName, data) {
  if (!data) return 'Please confirm this action.';

  if (toolName === 'add_to_cart' && data.product) {
    const quantity = data.quantity === undefined ? 1 : data.quantity;
    const price = data.product.price;
    const subtotal =
      data.estimatedSubtotal !== undefined
        ? data.estimatedSubtotal
        : typeof price === 'number'
          ? price * quantity
          : price;
    return `Add ${quantity} × "${data.product.title}" (Rs.${price} each, Rs.${subtotal} subtotal) to your cart?`;
  }

  if (toolName === 'start_checkout' && (data.itemCount !== undefined || data.totalAmount !== undefined)) {
    return `Proceed to checkout with ${data.itemCount === undefined ? 0 : data.itemCount} item(s) totaling Rs.${formatAmount(data.totalAmount)}?`;
  }

  if (toolName === 'submit_checkout_form' && data.orderSummary) {
    const summary = data.orderSummary;
    const customer = summary.customer || {};
    const items = Array.isArray(summary.items) ? summary.items.length : 0;
    const who = customer.name ? ` for ${customer.name}` : '';
    const email = customer.email ? ` (${customer.email})` : '';
    const pay = customer.paymentOption ? `, paying via ${customer.paymentOption}` : '';
    return `Place the order${who}${email}: ${items} item(s), Rs.${formatAmount(summary.totalAmount)}${pay}?`;
  }

  const message = typeof data.message === 'string' ? cleanModelInstructions(data.message) : '';
  return message || 'Please confirm this action.';
}
