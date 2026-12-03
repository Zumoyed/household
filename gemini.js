/* Gemini calls from the browser. The API key is typed in by the user and kept in this
   device's storage only; it is never part of the published files.
   Request format follows ai.google.dev structured-output docs (Dec 2026):
   generationConfig.responseFormat.text.{mimeType, schema}. If the API rejects that field,
   we retry once with the older generationConfig.{responseMimeType, responseJsonSchema}. */
(function (root) {
  'use strict';

  const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
  const MAX_IMAGE_EDGE = 2048;
  const FORMAT_KEY = 'hh.geminiFormat';   // remembers which request format the API accepted

  const nullable = (schema) => ({ anyOf: [schema, { type: 'null' }] });
  const CATEGORIES = ['laundry', 'bathroom_personal_care', 'cleaning', 'kitchen_supplies', 'paper_goods', 'dry_food', 'drinks',
    'dairy_eggs', 'meat_seafood', 'fruit_vegetables', 'frozen', 'ready_to_eat', 'snacks', 'baby', 'pet', 'other'];

  const RECEIPT_SCHEMA = {
    type: 'object',
    properties: {
      is_receipt: { type: 'boolean' },
      store_name: nullable({ type: 'string', description: "Store chain in English, e.g. Lotus's, Big C, Makro, Tops, 7-Eleven" }),
      purchase_date: nullable({ type: 'string', format: 'date', description: 'Gregorian YYYY-MM-DD (Thai Buddhist-era year minus 543)' }),
      receipt_total: nullable({ type: 'number', description: 'Final amount paid in THB' }),
      lines: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            raw_text: { type: 'string', description: 'Item text exactly as printed' },
            item_name_en: { type: 'string', description: "Short generic English name, e.g. 'Liquid laundry detergent'" },
            item_name_th: nullable({ type: 'string' }),
            category: { type: 'string', enum: CATEGORIES },
            route: { type: 'string', enum: ['fmcg', 'fridge', 'ignore'] },
            quantity: { type: 'number', description: 'Number of packs on this line' },
            pack_size_value: nullable({ type: 'number', description: 'Size of ONE pack' }),
            pack_size_unit: nullable({ type: 'string', enum: ['ml', 'l', 'g', 'kg', 'pcs', 'roll', 'sheet'] }),
            unit_price: nullable({ type: 'number' }),
            line_total: nullable({ type: 'number', description: 'Amount charged after line discount, THB' }),
            line_discount: nullable({ type: 'number', description: 'Discount on this line in THB, positive number' }),
            promo_note: nullable({ type: 'string', description: "Short promotion text if any, e.g. 'Buy 2 get 1', 'member price', 'โปร 2 ชิ้น 99'" }),
            expiry_date: nullable({ type: 'string', format: 'date', description: 'Only if printed on the receipt' }),
            confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
            issue: nullable({ type: 'string' }),
          },
          required: ['raw_text', 'item_name_en', 'item_name_th', 'category', 'route', 'quantity', 'pack_size_value',
            'pack_size_unit', 'unit_price', 'line_total', 'line_discount', 'promo_note', 'expiry_date', 'confidence', 'issue'],
        },
      },
      notes: nullable({ type: 'string' }),
    },
    required: ['is_receipt', 'store_name', 'purchase_date', 'receipt_total', 'lines', 'notes'],
  };

  const RECEIPT_PROMPT = `You read Thai supermarket and convenience-store receipts for a household stock-tracking app.
Rules:
- One output line per purchased product. Merge a product's discount/promotion line into that product's line_total instead of making a separate line; put the discount amount in line_discount and a short description of the promotion in promo_note.
- Do not output lines for VAT, subtotal, rounding, change, payment, member points or coupons. Use route='ignore' for plastic bags, deposits and service charges if you list them.
- route: 'fmcg' = household consumable kept in a cupboard (detergent, toilet paper, rice, shampoo); 'fridge' = needs chilling or freezing (milk, meat, vegetables, eggs); 'ignore' = not stock.
- Receipt names are often abbreviated or truncated (e.g. 'TP SCOTT 6R' = Scott toilet paper, 6 rolls). Expand into a generic item_name_en, keep raw_text exactly as printed.
- Always fill item_name_th with the common generic Thai name (e.g. 'กระดาษชำระ', 'น้ำยาซักผ้า', 'นมสด'), even when the receipt is in English.
- Extract pack size from the name when present (1L, 500ML, 6R, 12 ม้วน, 5KG, x12). '6R' = 6 rolls. For a multipack, quantity = number of multipacks.
- Thai receipts may use the Buddhist era (2569 = 2026). Output Gregorian dates.
- If text is unreadable, guess the most likely product, set confidence='low' and explain in issue. Never invent lines.`;

  const DEFAULTS_SCHEMA = {
    type: 'object',
    properties: {
      canonical_name_en: { type: 'string' },
      name_th: nullable({ type: 'string' }),
      category: { type: 'string', enum: CATEGORIES },
      kind: { type: 'string', enum: ['fmcg', 'fridge'] },
      base_unit: { type: 'string', enum: ['ml', 'g', 'pcs'] },
      typical_pack_size: nullable({ type: 'number', description: 'Common pack size in Thailand, in base_unit' }),
      usage_per_person_per_day: nullable({ type: 'number', description: 'Typical use per person per day in base_unit; null if irregular' }),
      shelf_life_unopened_days: nullable({ type: 'integer', description: 'Conservative' }),
      shelf_life_opened_days: nullable({ type: 'integer', description: 'Conservative; null if not relevant' }),
      assumptions: { type: 'string' },
    },
    required: ['canonical_name_en', 'name_th', 'category', 'kind', 'base_unit', 'typical_pack_size',
      'usage_per_person_per_day', 'shelf_life_unopened_days', 'shelf_life_opened_days', 'assumptions'],
  };

  const DEFAULTS_PROMPT = `You give default estimates for a household stock-tracking app used in Thailand (hot climate, urban household).
Estimate per-person daily usage for consumables and shelf life for food. Be conservative on food shelf life: when unsure choose the shorter, safer value.
Base units: ml for liquids, g for solids and powders, pcs for countable items (rolls, bars, eggs).`;

  // ---------- images ----------
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`Could not open ${file.name || 'photo'}`)); };
      img.src = url;
    });
  }

  /** Resize to ≤ MAX_IMAGE_EDGE px and re-encode as JPEG. Returns base64 without the data: prefix. */
  async function fileToJpegBase64(file) {
    const img = await loadImage(file);
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
  }

  // ---------- API ----------
  class GeminiError extends Error {}

  function extractText(data) {
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.filter((part) => !part.thought && typeof part.text === 'string').map((part) => part.text).join('');
    if (!text) {
      const reason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || 'empty response';
      throw new GeminiError(`Gemini returned no text (${reason})`);
    }
    return text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  }

  // Two ways to send the same request:
  //  'header' — JSON + x-goog-api-key header (the documented way; the browser sends a CORS preflight first)
  //  'simple' — key in the URL, Content-Type text/plain (a "simple" request: no preflight)
  // If 'header' fails at the network level (Safari: "Load failed"), we try 'simple' once and remember what worked.
  const TRANSPORT_KEY = 'hh.geminiTransport';
  const readPref = (name, fallback) => { try { return localStorage.getItem(name) || fallback; } catch (_) { return fallback; } };
  const writePref = (name, value) => { try { localStorage.setItem(name, value); } catch (_) { /* ignore */ } };

  function sendOnce(model, key, body, transport) {
    const url = `${API_BASE}${encodeURIComponent(model)}:generateContent`;
    if (transport === 'simple') {
      return fetch(`${url}?key=${encodeURIComponent(key)}`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) });
    }
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body) });
  }

  async function post(model, key, body) {
    const preferred = readPref(TRANSPORT_KEY, 'header');
    const order = preferred === 'simple' ? ['simple', 'header'] : ['header', 'simple'];
    let response = null, networkError = null;
    for (const transport of order) {
      try {
        response = await sendOnce(model, key, body, transport);
        writePref(TRANSPORT_KEY, transport);
        break;
      } catch (error) {
        networkError = error;   // TypeError "Load failed" / "Failed to fetch": no readable response
      }
    }
    if (!response) {
      throw new GeminiError(`Could not reach Gemini (${networkError && networkError.message}). Run More → Test connection for details.`);
    }
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch (_) { /* keep raw text for the error */ }
    return { ok: response.ok, status: response.status, data, text };
  }

  // 500/502/503/504 = Google-side, usually "model overloaded". Retry with waits, then try the backup model.
  const BUSY_STATUSES = [500, 502, 503, 504];
  const RETRY_WAITS_MS = [0, 2000, 5000];
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function postWithRetry(models, key, body, onStatus) {
    let lastResult = null, lastNetworkError = null;
    for (const [modelIndex, model] of models.entries()) {
      for (const [attempt, waitMs] of RETRY_WAITS_MS.entries()) {
        if (waitMs) {
          onStatus && onStatus(`Gemini is busy — retrying ${model} (${attempt + 1}/${RETRY_WAITS_MS.length})…`);
          await sleep(waitMs);
        } else if (modelIndex > 0) {
          onStatus && onStatus(`Still busy — trying backup model ${model}…`);
        }
        try {
          lastResult = await post(model, key, body);
          lastResult.model = model;
          if (!BUSY_STATUSES.includes(lastResult.status)) return lastResult;
        } catch (error) {
          lastNetworkError = error;   // an overloaded server can also look like "Load failed"
        }
      }
    }
    if (lastResult) return lastResult;
    throw lastNetworkError || new GeminiError('Gemini request failed');
  }

  async function generateJSON({ key, model, fallbackModel, system, parts, schema, onStatus }) {
    if (!key) throw new GeminiError('Add your Gemini API key in More → Settings first.');
    const models = [model, fallbackModel].filter((name, index, list) => name && list.indexOf(name) === index);
    const base = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts }] };
    const formats = [
      { temperature: 0, responseFormat: { text: { mimeType: 'application/json', schema } } },
      { temperature: 0, responseMimeType: 'application/json', responseJsonSchema: schema },
    ];
    let lastError = null;
    let startFormat = 0;
    try { startFormat = Number(localStorage.getItem(FORMAT_KEY)) === 1 ? 1 : 0; } catch (_) { /* ignore */ }
    for (let formatIndex = startFormat; formatIndex < formats.length; formatIndex++) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const result = await postWithRetry(models, key, { ...base, generationConfig: formats[formatIndex] }, onStatus);
        if (!result.ok) {
          const message = result.data?.error?.message || result.text.slice(0, 300);
          if (BUSY_STATUSES.includes(result.status)) {
            throw new GeminiError(`Gemini is busy right now (${result.status}) — tried ${models.join(' and ')} ${RETRY_WAITS_MS.length} times each. Wait a minute and try again.`);
          }
          const fieldRejected = result.status === 400 && /responseFormat|response_format|Unknown name|Invalid JSON payload/i.test(message);
          if (fieldRejected && formatIndex === 0) { lastError = new GeminiError(message); break; }
          if (result.status === 429) throw new GeminiError('Free-tier limit reached (429). Wait a bit, or try again after midnight Pacific time.');
          if (result.status === 400 && /API key/i.test(message)) throw new GeminiError('Gemini rejected the API key. Check it in More → Settings.');
          if (result.status === 404) throw new GeminiError(`Model "${model}" not found. Change the model in More → Settings. (${message})`);
          throw new GeminiError(`Gemini error ${result.status}: ${message}`);
        }
        try { localStorage.setItem(FORMAT_KEY, String(formatIndex)); } catch (_) { /* ignore */ }
        try {
          const usage = result.data.usageMetadata || {};
          return {
            json: JSON.parse(extractText(result.data)),
            usage: { input: usage.promptTokenCount || 0, output: (usage.candidatesTokenCount || 0) + (usage.thoughtsTokenCount || 0), model: result.model },
            format: formatIndex === 0 ? 'responseFormat' : 'responseJsonSchema',
          };
        } catch (error) {
          lastError = error;
        }
      }
    }
    throw lastError || new GeminiError('Gemini request failed');
  }

  // ---------- normalisers (never trust model output blindly) ----------
  const num = (value) => (value === null || value === undefined || value === '' || Number.isNaN(Number(value)) ? null : Number(value));
  const str = (value) => (value === null || value === undefined ? null : String(value));
  const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
  const isoDate = (value) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);

  function normalizeReceipt(raw) {
    const lines = Array.isArray(raw?.lines) ? raw.lines : [];
    return {
      isReceipt: raw?.is_receipt !== false,
      store: str(raw?.store_name),
      date: isoDate(raw?.purchase_date),
      total: num(raw?.receipt_total),
      notes: str(raw?.notes),
      lines: lines.map((line) => ({
        raw: str(line.raw_text) || '',
        name: str(line.item_name_en) || str(line.raw_text) || 'Item',
        nameTh: str(line.item_name_th),
        category: pick(line.category, CATEGORIES, 'other'),
        route: pick(line.route, ['fmcg', 'fridge', 'ignore'], 'fmcg'),
        quantity: num(line.quantity) || 1,
        packValue: num(line.pack_size_value),
        packUnit: pick(line.pack_size_unit, ['ml', 'l', 'g', 'kg', 'pcs', 'roll', 'sheet'], null),
        unitPrice: num(line.unit_price),
        lineTotal: num(line.line_total),
        discount: num(line.line_discount),
        promo: str(line.promo_note),
        expiry: isoDate(line.expiry_date),
        confidence: pick(line.confidence, ['high', 'medium', 'low'], 'medium'),
        issue: str(line.issue),
      })),
    };
  }

  function normalizeDefaults(raw) {
    return {
      name: str(raw?.canonical_name_en) || 'Item',
      nameTh: str(raw?.name_th),
      category: pick(raw?.category, CATEGORIES, 'other'),
      kind: pick(raw?.kind, ['fmcg', 'fridge'], 'fmcg'),
      baseUnit: pick(raw?.base_unit, ['ml', 'g', 'pcs'], 'pcs'),
      typicalPack: num(raw?.typical_pack_size),
      perPersonPerDay: num(raw?.usage_per_person_per_day),
      shelfLifeUnopenedDays: num(raw?.shelf_life_unopened_days),
      shelfLifeOpenedDays: num(raw?.shelf_life_opened_days),
      assumptions: str(raw?.assumptions) || '',
      source: 'ai',
    };
  }

  async function parseReceipt({ key, model, fallbackModel, files, aliasHints, onStatus }) {
    const parts = [];
    for (const file of files) parts.push({ inlineData: { mimeType: 'image/jpeg', data: await fileToJpegBase64(file) } });
    let instruction = 'Extract this receipt.';
    if (files.length > 1) instruction += ` The receipt is split across ${files.length} photos, top to bottom; photos may overlap, so do not double-count lines.`;
    if (aliasHints && aliasHints.length) {
      instruction += '\n\nThis household previously confirmed these receipt names:\n' + aliasHints.slice(0, 100).map((hint) => `- '${hint.raw}' = ${hint.name}`).join('\n');
    }
    parts.push({ text: instruction });
    const result = await generateJSON({ key, model, fallbackModel, system: RECEIPT_PROMPT, parts, schema: RECEIPT_SCHEMA, onStatus });
    return { receipt: normalizeReceipt(result.json), usage: result.usage, format: result.format };
  }

  async function lookupDefaults({ key, model, fallbackModel, itemName, packHint }) {
    const text = `Item: ${itemName}` + (packHint ? `\nPack seen: ${packHint}` : '');
    const result = await generateJSON({ key, model, fallbackModel, system: DEFAULTS_PROMPT, parts: [{ text }], schema: DEFAULTS_SCHEMA });
    return normalizeDefaults(result.json);
  }

  /** Step-by-step connection check. Returns {ok, lines[], models[], suggestedModel}. */
  async function diagnose({ key, model, fallbackModel }) {
    const lines = [];
    const add = (ok, text) => lines.push(`${ok === true ? '✓' : ok === false ? '✗' : '•'} ${text}`);
    add(null, `Page: ${location.protocol}//${location.host || '(local file)'} · online: ${navigator.onLine} · app mode: ${matchMedia('(display-mode: standalone)').matches ? 'Home Screen' : 'browser'}`);
    if (location.protocol !== 'https:') add(false, 'The app is not opened from an https:// address. Open it from your GitHub Pages / Netlify link.');
    if (!key) { add(false, 'No API key saved.'); return { ok: false, lines, models: [] }; }
    add(null, `Key: ${key.slice(0, 4)}…${key.slice(-4)} (${key.length} chars)${/\s/.test(key) ? ' — contains spaces!' : ''}`);

    // Step 1: list models — a simple GET (no preflight). Tests network + key + region.
    let models = [];
    try {
      const response = await fetch(`${API_BASE.replace(/models\/$/, 'models')}?pageSize=1000&key=${encodeURIComponent(key)}`);
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        add(false, `Google answered ${response.status}: ${data?.error?.message || 'no message'}`);
        return { ok: false, lines, models };
      }
      models = (data.models || []).filter((entry) => (entry.supportedGenerationMethods || []).includes('generateContent'))
        .map((entry) => entry.name.replace(/^models\//, ''));
      add(true, `Reached Google and the key works (${models.length} models available).`);
    } catch (error) {
      add(false, `Could not reach Google at all (${error.message}). Check: Wi-Fi/mobile data, VPN, iCloud Private Relay, Safari content blockers, or a network that blocks googleapis.com.`);
      return { ok: false, lines, models };
    }

    const flashModels = models.filter((name) => /flash/.test(name) && !/(image|tts|audio|live|embedding)/.test(name));
    let suggestedModel = null;
    if (!models.includes(model)) {
      suggestedModel = flashModels.find((name) => !/preview|exp/.test(name)) || flashModels[0] || null;
      add(false, `Model "${model}" is not available to this key.${suggestedModel ? ` Try "${suggestedModel}".` : ''}`);
      add(null, `Flash models: ${flashModels.slice(0, 8).join(', ') || 'none'}`);
      return { ok: false, lines, models, suggestedModel };
    }
    add(true, `Model "${model}" is available.`);

    // Step 2: a tiny generateContent call, trying both ways of sending it. A busy model (5xx) is not a setup problem.
    const body = { contents: [{ role: 'user', parts: [{ text: 'Reply with the single word OK.' }] }] };
    async function tryModel(name) {
      let busy = false;
      for (const transport of ['header', 'simple']) {
        try {
          const response = await sendOnce(name, key, body, transport);
          const data = await response.json().catch(() => null);
          if (BUSY_STATUSES.includes(response.status)) {
            busy = true;
            add(null, `"${name}" is busy right now (${response.status}) — Google-side, usually temporary.`);
            break;   // the other way of sending would hit the same busy model
          }
          if (!response.ok) { add(false, `generateContent (${transport}) → ${response.status}: ${data?.error?.message || 'no message'}`); continue; }
          writePref(TRANSPORT_KEY, transport);
          add(true, `"${name}" works (${transport === 'header' ? 'standard request' : 'simple request, no preflight'}). Reply: ${extractText(data).slice(0, 40)}`);
          return 'ok';
        } catch (error) {
          add(false, `generateContent (${transport === 'header' ? 'standard' : 'simple'}) blocked: ${error.message}`);
        }
      }
      return busy ? 'busy' : 'failed';
    }

    const mainResult = await tryModel(model);
    if (mainResult === 'ok') return { ok: true, lines, models };
    if (mainResult === 'busy' && fallbackModel && fallbackModel !== model) {
      if (!models.includes(fallbackModel)) {
        add(false, `Backup model "${fallbackModel}" is not available to this key.`);
      } else if (await tryModel(fallbackModel) === 'ok') {
        add(true, `Setup is fine. Receipts will use the backup model automatically while "${model}" is busy.`);
        return { ok: true, lines, models, suggestedModel: fallbackModel };
      }
    }
    if (mainResult === 'busy') add(null, 'Your setup is fine — Google is overloaded. Try again in a few minutes.');
    return { ok: false, busy: mainResult === 'busy', lines, models };
  }

  root.Gemini = { parseReceipt, lookupDefaults, diagnose, normalizeReceipt, normalizeDefaults, GeminiError, RECEIPT_SCHEMA };
})(window);
