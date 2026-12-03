/* Household tracker MVP 1 — UI + local storage. All data stays on this device. */
{
  'use strict';
  const HH = window.HH, Gemini = window.Gemini;
  const APP_VERSION = '0.1.0';
  const STORE_KEY = 'hh.v1', API_KEY_KEY = 'hh.geminiKey';
  const WEEKDAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];
  const PACK_UNITS = ['ml', 'l', 'g', 'kg', 'pcs', 'roll'];

  // Starter estimates (rough, written by Claude for a Thai urban household). Gemini fills in anything else.
  const STARTER = [
    // name, Thai, category, kind, unit, typical pack, use/person/day, shelf unopened, shelf opened
    ['Liquid laundry detergent', 'น้ำยาซักผ้า', 'laundry', 'fmcg', 'ml', 3000, 13, null, null],
    ['Fabric softener', 'น้ำยาปรับผ้านุ่ม', 'laundry', 'fmcg', 'ml', 1300, 8, null, null],
    ['Dishwashing liquid', 'น้ำยาล้างจาน', 'kitchen_supplies', 'fmcg', 'ml', 550, 6, null, null],
    ['Toilet paper', 'กระดาษชำระ', 'paper_goods', 'fmcg', 'pcs', 24, 0.25, null, null],
    ['Facial tissue', 'กระดาษเช็ดหน้า', 'paper_goods', 'fmcg', 'pcs', 4, 0.05, null, null],
    ['Garbage bags', 'ถุงขยะ', 'cleaning', 'fmcg', 'pcs', 30, 0.35, null, null],
    ['Shampoo', 'แชมพู', 'bathroom_personal_care', 'fmcg', 'ml', 450, 5, null, null],
    ['Body wash', 'สบู่เหลว', 'bathroom_personal_care', 'fmcg', 'ml', 500, 8, null, null],
    ['Toothpaste', 'ยาสีฟัน', 'bathroom_personal_care', 'fmcg', 'g', 160, 1.5, null, null],
    ['Drinking water', 'น้ำดื่ม', 'drinks', 'fmcg', 'ml', 9000, 1500, null, null],
    ['Jasmine rice', 'ข้าวหอมมะลิ', 'dry_food', 'fmcg', 'g', 5000, 150, null, null],
    ['Cooking oil', 'น้ำมันพืช', 'dry_food', 'fmcg', 'ml', 1000, 15, null, null],
    ['Fish sauce', 'น้ำปลา', 'dry_food', 'fmcg', 'ml', 700, 4, null, null],
    ['Sugar', 'น้ำตาล', 'dry_food', 'fmcg', 'g', 1000, 10, null, null],
    ['Fresh milk', 'นมสด', 'dairy_eggs', 'fridge', 'ml', 2000, 150, 10, 5],
    ['Eggs', 'ไข่ไก่', 'dairy_eggs', 'fridge', 'pcs', 10, 0.7, 21, null],
    ['Yogurt', 'โยเกิร์ต', 'dairy_eggs', 'fridge', 'g', 135, null, 14, 2],
    ['Chicken (raw)', 'ไก่สด', 'meat_seafood', 'fridge', 'g', 500, null, 2, null],
    ['Pork (raw)', 'หมูสด', 'meat_seafood', 'fridge', 'g', 500, null, 2, null],
    ['Leafy vegetables', 'ผักใบเขียว', 'fruit_vegetables', 'fridge', 'g', 300, null, 4, null],
  ];
  const catalogKey = (name) => String(name || '').trim().toLowerCase();

  // ---------- storage ----------
  function starterCatalog() {
    const catalog = {};
    for (const [name, nameTh, category, kind, baseUnit, typicalPack, perPersonPerDay, unopened, opened] of STARTER) {
      catalog[catalogKey(name)] = { name, nameTh, category, kind, baseUnit, typicalPack, perPersonPerDay,
        shelfLifeUnopenedDays: unopened, shelfLifeOpenedDays: opened, assumptions: 'Starter estimate', source: 'starter' };
    }
    return catalog;
  }
  const defaultState = () => ({
    version: 1,
    settings: { householdName: 'Home', memberCount: 1, shoppingWeekdays: [], leadDays: 2, model: 'gemini-3.5-flash', setupDone: false },
    catalog: starterCatalog(), items: [], units: [], purchases: [], aliases: [], shopping: { manual: [], ticked: {} },
  });
  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (saved && saved.version === 1) return { ...defaultState(), ...saved, catalog: { ...starterCatalog(), ...saved.catalog } };
    } catch (error) { console.warn('Could not read saved data', error); }
    return defaultState();
  }
  let state = loadState();
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
    catch (error) { toast('Could not save — storage may be full. Export a backup in More.'); }
  }
  const getKey = () => { try { return localStorage.getItem(API_KEY_KEY) || ''; } catch (_) { return ''; } };
  const setKey = (value) => { try { localStorage.setItem(API_KEY_KEY, value.trim()); } catch (_) { /* ignore */ } };

  // ---------- helpers ----------
  const $ = (selector) => document.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const today = () => HH.todayISO();
  const baht = (value) => (value == null ? '–' : '฿' + Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 }));
  const shortDate = (iso) => (iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }) : '–');
  const ACTIVE = (unit) => unit.status !== 'finished' && unit.status !== 'discarded';
  let toastTimer = null;
  function toast(message) {
    const box = $('#toast'); box.textContent = message; box.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => box.classList.remove('show'), 2600);
  }
  const itemById = (id) => state.items.find((item) => item.id === id);
  const unitsOf = (itemId) => state.units.filter((unit) => unit.itemId === itemId);
  const catalogFor = (item) => state.catalog[item.catalogKey] || null;

  function predictionFor(item) {
    const entry = catalogFor(item);
    const defaultRate = entry && entry.baseUnit === item.baseUnit ? entry.perPersonPerDay : null;
    return HH.predict({ units: unitsOf(item.id), baseUnit: item.baseUnit, memberCount: state.settings.memberCount,
      defaultPerPersonPerDay: defaultRate, overridePerDay: item.overridePerDay || null }, today());
  }
  function fmcgForecasts() {
    return state.items.filter((item) => item.kind === 'fmcg' && !item.archived)
      .map((item) => ({ itemId: item.id, name: item.name, item, prediction: predictionFor(item) }));
  }
  const currentPlan = () => HH.planTrip(today(), state.settings.shoppingWeekdays, state.settings.leadDays, fmcgForecasts());
  function daysPill(daysLeft, isAiDefault) {
    if (daysLeft == null) return '<span class="pill">no estimate</span>';
    const days = Math.floor(daysLeft);
    const label = (isAiDefault ? '~' : '') + (days <= 0 ? 'out?' : `${days} d`);
    const cls = days <= 3 ? 'p-bad' : days <= 10 ? 'p-warn' : isAiDefault ? 'p-ai' : 'p-ok';
    return `<span class="pill ${cls}">${label}</span>`;
  }
  function stockSummary(item) {
    const active = unitsOf(item.id).filter(ACTIVE);
    const unopened = active.filter((unit) => unit.status === 'unopened').length;
    const open = active.filter((unit) => unit.status === 'opened').length;
    const low = active.filter((unit) => unit.status === 'low').length;
    const parts = [];
    if (open) parts.push(`${open} open`);
    if (low) parts.push(`${low} running low`);
    if (unopened) parts.push(`${unopened} spare`);
    return parts.join(' · ') || 'none in stock';
  }

  // ---------- data actions ----------
  function findOrCreateItem({ name, kind, baseUnit, packSize, category }) {
    const key = catalogKey(name);
    let item = state.items.find((existing) => catalogKey(existing.name) === key && !existing.archived);
    if (item) return item;
    const entry = state.catalog[key];
    item = { id: uid(), name: name.trim(), kind: kind || entry?.kind || 'fmcg', baseUnit: baseUnit || entry?.baseUnit || 'pcs',
      category: category || entry?.category || 'other', catalogKey: key, preferredPackSize: packSize || entry?.typicalPack || null,
      overridePerDay: null, archived: false, defaultsStatus: entry ? 'done' : 'missing', createdAt: today() };
    state.items.push(item);
    return item;
  }
  function addUnits(item, { count, packSize, state: firstState = 'unopened', acquiredOn = today(), expiresOn = null, expirySource = null,
    unitPrice = null, purchaseId = null, opened = false }) {
    const size = packSize || item.preferredPackSize || 1;
    for (let index = 0; index < Math.max(1, Math.round(count || 1)); index++) {
      const unit = { id: uid(), itemId: item.id, packSize: size, status: 'unopened', acquiredOn, openedOn: null, lowOn: null,
        finishedOn: null, expiresOn, expirySource, fractionLeft: null, startFraction: 1, unitPrice, purchaseId };
      if (index === 0 && item.kind === 'fmcg' && firstState !== 'unopened') {
        unit.status = firstState === 'low' ? 'low' : 'opened';
        unit.openedOn = today(); unit.startFraction = firstState === 'half' ? 0.5 : 1;
        if (firstState === 'low') unit.lowOn = today();
      }
      if (item.kind === 'fridge' && opened && index === 0) { unit.status = 'opened'; unit.openedOn = today(); }
      state.units.push(unit);
    }
    if (packSize) item.preferredPackSize = packSize;
  }
  /** FMCG: if nothing is open, start using the oldest spare (people usually buy because they ran out). */
  function ensureOneOpen(item, onDate = today()) {
    if (item.kind !== 'fmcg') return;
    const active = unitsOf(item.id).filter(ACTIVE);
    if (active.some((unit) => unit.status === 'opened' || unit.status === 'low')) return;
    const spare = active.filter((unit) => unit.status === 'unopened').sort((a, b) => (a.acquiredOn < b.acquiredOn ? -1 : 1))[0];
    if (spare) { spare.status = 'opened'; spare.openedOn = onDate; }
  }
  function finishCurrent(item) {
    const open = unitsOf(item.id).filter((unit) => unit.status === 'opened' || unit.status === 'low')
      .sort((a, b) => ((a.openedOn || a.acquiredOn) < (b.openedOn || b.acquiredOn) ? -1 : 1))[0];
    if (!open) return false;
    open.status = 'finished'; open.finishedOn = today();
    ensureOneOpen(item);
    return true;
  }

  async function fetchDefaults(item) {
    if (catalogFor(item) || !getKey()) return;
    item.defaultsStatus = 'pending'; save();
    try {
      const defaults = await Gemini.lookupDefaults({ key: getKey(), model: state.settings.model, itemName: item.name,
        packHint: item.preferredPackSize ? HH.formatQty(item.preferredPackSize, item.baseUnit) : null });
      state.catalog[item.catalogKey] = defaults;
      item.defaultsStatus = 'done';
      if (defaults.baseUnit !== item.baseUnit) item.defaultsNote = `AI estimate is in ${defaults.baseUnit}, item uses ${item.baseUnit}; usage default not applied.`;
    } catch (error) {
      item.defaultsStatus = 'failed'; item.defaultsError = String(error.message || error);
    }
    save(); render(); if (sheet && sheet.type === 'item' && sheet.data.itemId === item.id) renderSheet();
  }
  const fetchMissingDefaults = (items) => items.forEach((item) => { if (!catalogFor(item)) fetchDefaults(item); });

  // ---------- views ----------
  let tab = 'home';
  const TITLES = { home: 'Home', stock: 'Stock', fridge: 'Fridge', list: 'Shopping list', more: 'More' };

  function render() {
    document.querySelectorAll('#tabs button').forEach((button) => button.classList.toggle('on', button.dataset.tab === tab));
    $('#title').textContent = TITLES[tab];
    $('#subtitle').textContent = tab === 'home' ? `${state.settings.householdName} · ${shortDate(today())}` : '';
    $('#topAction').innerHTML = tab === 'stock' || tab === 'fridge'
      ? `<button class="btn small ghost" data-action="openAdd" data-kind="${tab === 'fridge' ? 'fridge' : 'fmcg'}">＋ Add</button>` : '';
    $('#fab').style.display = tab === 'home' || tab === 'stock' || tab === 'fridge' ? '' : 'none';
    $('#view').innerHTML = { home: viewHome, stock: viewStock, fridge: viewFridge, list: viewList, more: viewMore }[tab]();
  }

  function setupCard() {
    const steps = [
      [state.settings.setupDone && getKey(), 'Settings', 'People, shopping day, Gemini key', 'openSettingsTab'],
      [state.items.length > 0, 'Add what you have', 'Detergent, rice, milk… size and count', 'openAdd'],
      [state.purchases.length > 0, 'Scan your next receipt', 'AI reads it, you confirm', 'openScan'],
    ];
    if (steps.every(([done]) => done)) return '';
    return `<div class="card"><h3>Get started</h3>${steps.map(([done, title, hint, action], index) => `
      <div class="step tap ${done ? 'done' : ''}" data-action="${action}"><span class="n">${done ? '✓' : index + 1}</span>
      <div class="grow"><b>${title}</b><small class="hint">${hint}</small></div><span>›</span></div>`).join('')}</div>`;
  }

  function viewHome() {
    const plan = currentPlan();
    const urgentIds = new Set(plan.urgent.map((forecast) => forecast.itemId));
    const tripTitle = plan.tripOn ? `🛒 Before ${shortDate(plan.tripOn)} trip · ${plan.buy.length} item${plan.buy.length === 1 ? '' : 's'}`
      : `🛒 Running low · ${plan.buy.length} item${plan.buy.length === 1 ? '' : 's'}`;
    const tripRows = plan.buy.map((forecast) => `<div class="row tap" data-action="openItem" data-id="${forecast.itemId}">
      <div class="grow">${esc(forecast.name)}<small>≈ ${Math.max(0, Math.floor(forecast.prediction.daysLeft))} days left · runs out ${shortDate(forecast.prediction.runOutOn)}</small></div>
      <span class="pill ${urgentIds.has(forecast.itemId) ? 'p-bad' : 'p-warn'}">${urgentIds.has(forecast.itemId) ? (plan.tripOn ? 'Before trip!' : 'Urgent') : 'This trip'}</span></div>`).join('');
    const tripCard = state.items.some((item) => item.kind === 'fmcg') ? `<div class="card ${plan.buy.length ? 'warn' : ''}"><h3>${tripTitle}</h3>
      ${tripRows || '<div class="hint">Nothing needed for the next trip. 🎉</div>'}
      ${!plan.tripOn ? '<div class="hint" style="margin-top:6px">Set your shopping day in More to group items by trip.</div>' : ''}
      ${plan.buy.length && plan.tripOn ? '<div class="btns"><button class="btn small ghost" data-action="calendar">📅 Add trip to Calendar</button><button class="btn small ghost" data-action="tab" data-tab="list">Open list</button></div>' : ''}</div>` : '';

    const soon = fridgeRows().filter((row) => row.status.useSoon);
    const fridgeCard = soon.length ? `<div class="card"><h3>🥬 Use soon (fridge)</h3>${soon.map((row) => `
      <div class="row"><div class="grow">${esc(row.item.name)}${row.unit.openedOn ? ' (opened)' : ''}<small>${basisText(row.status.basis)}</small></div>${expiryPill(row.status)}</div>`).join('')}</div>` : '';

    const fmcgCount = state.items.filter((item) => item.kind === 'fmcg' && !item.archived).length;
    const fridgeCount = state.units.filter((unit) => ACTIVE(unit) && itemById(unit.itemId)?.kind === 'fridge').length;
    const health = state.items.length ? `<div class="card"><h3>Stock</h3><div class="row tap" data-action="tab" data-tab="stock"><span>Cupboard items tracked</span><b>${fmcgCount}</b></div>
      <div class="row tap" data-action="tab" data-tab="fridge"><span>Fridge items</span><b>${fridgeCount}</b></div></div>` : '';
    return setupCard() + tripCard + fridgeCard + health;
  }

  function viewStock() {
    const rows = fmcgForecasts().sort((a, b) => (a.prediction?.daysLeft ?? 1e9) - (b.prediction?.daysLeft ?? 1e9));
    if (!rows.length) return `<div class="empty">No cupboard items yet.<br><button class="btn block" data-action="openAdd" data-kind="fmcg">＋ Add what you have</button></div>`;
    return `<div class="card">${rows.map(({ item, prediction }) => {
      const days = prediction?.daysLeft;
      const width = days == null ? 0 : Math.max(4, Math.min(100, (days / 45) * 100));
      const barClass = days == null ? '' : days <= 3 ? 'd' : days <= 10 ? 'w' : '';
      return `<div class="row tap" data-action="openItem" data-id="${item.id}" style="display:block">
        <div style="display:flex;justify-content:space-between;gap:8px"><span>${esc(item.name)}</span>${daysPill(days, prediction?.source === 'ai_default')}</div>
        <small>${esc(stockSummary(item))}${item.defaultsStatus === 'pending' ? ' · estimating…' : ''}</small>
        <div class="bar ${barClass}"><i style="width:${width}%"></i></div></div>`;
    }).join('')}</div><p class="hint">Estimates improve after each pack you mark Finished. Tap an item to see why.</p>`;
  }

  function basisText(basis) {
    return { label: 'date from label', ai: 'AI estimate', estimate: 'estimated shelf life', opened_rule: 'opened — short shelf life', user: 'your date', unknown: 'no expiry info' }[basis] || basis;
  }
  function expiryPill(status) {
    if (status.daysToExpiry == null) return '<span class="pill">?</span>';
    const days = status.daysToExpiry;
    const cls = days <= 1 ? 'p-bad' : days <= 3 ? 'p-warn' : status.basis === 'estimate' || status.basis === 'ai' ? 'p-ai' : 'p-ok';
    return `<span class="pill ${cls}">${days < 0 ? 'past date' : days === 0 ? 'today' : `${days} d`}</span>`;
  }
  function fridgeRows() {
    return state.units.filter(ACTIVE).map((unit) => ({ unit, item: itemById(unit.itemId) }))
      .filter((row) => row.item && row.item.kind === 'fridge')
      .map((row) => ({ ...row, status: HH.fridgeStatus(row.unit, catalogFor(row.item), today()) }))
      .sort((a, b) => (a.status.daysToExpiry ?? 999) - (b.status.daysToExpiry ?? 999));
  }
  function viewFridge() {
    const rows = fridgeRows();
    if (!rows.length) return `<div class="empty">Fridge is empty here.<br><button class="btn block" data-action="openAdd" data-kind="fridge">＋ Add fridge items</button></div>`;
    return rows.map(({ unit, item, status }) => `<div class="card">
      <div class="row" style="padding-top:0"><div class="grow"><b>${esc(item.name)}</b> <span class="hint" style="display:inline">${esc(HH.formatQty(unit.packSize * (unit.fractionLeft ?? 1), item.baseUnit))}${unit.fractionLeft != null ? ' left' : ''}</span>
        <small>${basisText(status.basis)}${status.expiry ? ' · ' + shortDate(status.expiry) : ''}${unit.openedOn ? ' · opened ' + shortDate(unit.openedOn) : ''}</small></div>${expiryPill(status)}</div>
      <div class="btns">${unit.openedOn ? '' : `<button class="btn small ghost" data-action="fridgeUnit" data-op="open" data-id="${unit.id}">Opened</button>`}
        <button class="btn small ghost" data-action="fridgeUnit" data-op="half" data-id="${unit.id}">½ left</button>
        <button class="btn small ghost" data-action="fridgeUnit" data-op="used" data-id="${unit.id}">Used up</button>
        <button class="btn small danger" data-action="fridgeUnit" data-op="discard" data-id="${unit.id}">Thrown away</button></div></div>`).join('')
      + '<p class="hint">“AI estimate” dates are conservative guesses. Always check the food itself.</p>';
  }

  function viewList() {
    const plan = currentPlan();
    const tripKey = plan.tripOn || 'any';
    const ticked = state.shopping.ticked[tripKey] || {};
    const autoRows = plan.buy.map((forecast) => `<label class="row tap"><input type="checkbox" class="check" data-action="tick" data-key="${tripKey}" data-id="${forecast.itemId}" ${ticked[forecast.itemId] ? 'checked' : ''}>
      <span class="grow ${ticked[forecast.itemId] ? 'done-text' : ''}">${esc(forecast.name)}${forecast.item.preferredPackSize ? ` <small style="display:inline">· ${esc(HH.formatQty(forecast.item.preferredPackSize, forecast.item.baseUnit))}</small>` : ''}</span>
      <span class="pill p-warn">≈${Math.max(0, Math.floor(forecast.prediction.daysLeft))} d</span></label>`).join('');
    const manualRows = state.shopping.manual.map((entry) => `<div class="row"><input type="checkbox" class="check" data-action="tickManual" data-id="${entry.id}" ${entry.done ? 'checked' : ''}>
      <span class="grow ${entry.done ? 'done-text' : ''}">${esc(entry.name)}</span><button class="x" data-action="removeManual" data-id="${entry.id}" aria-label="Remove">✕</button></div>`).join('');
    return `<div class="card"><h3>${plan.tripOn ? `For ${shortDate(plan.tripOn)}` : 'Running low'} (predicted)</h3>${autoRows || '<div class="hint">Nothing predicted yet.</div>'}</div>
      <div class="card"><h3>Also buy</h3>${manualRows}
        <div style="display:flex;gap:8px;margin-top:8px"><input type="text" id="manualName" placeholder="Add an item…" enterkeyhint="done"><button class="btn small" data-action="addManual">Add</button></div></div>
      ${plan.buy.length || state.shopping.manual.length ? `<div class="btns"><button class="btn ghost" data-action="copyList">Copy list</button><button class="btn ghost" data-action="clearTicked">Clear ticked</button></div>` : ''}
      <p class="hint">After shopping, scan the receipt — that's what updates your stock.</p>`;
  }

  function viewMore() {
    const settings = state.settings;
    const month = today().slice(0, 7);
    const wasted = state.units.filter((unit) => unit.status === 'discarded' && (unit.discardedOn || '').startsWith(month));
    const wastedValue = wasted.reduce((sum, unit) => sum + (unit.unitPrice || 0), 0);
    return `<div class="card"><h3>Household</h3>
      <label class="f">Name</label><input type="text" data-setting="householdName" value="${esc(settings.householdName)}">
      <label class="f">People living here</label><input type="number" min="1" max="20" inputmode="numeric" data-setting="memberCount" value="${settings.memberCount}">
      <label class="f">Usual shopping day(s)</label><div class="chips">${WEEKDAYS.map(([day, label]) => `<button class="chip ${settings.shoppingWeekdays.includes(day) ? 'on' : ''}" data-action="toggleDay" data-day="${day}">${label}</button>`).join('')}</div>
      <label class="f">Remind me this many days before the trip</label><select data-setting="leadDays">${[0, 1, 2, 3, 4, 5].map((days) => `<option value="${days}" ${settings.leadDays === days ? 'selected' : ''}>${days}</option>`).join('')}</select></div>
    <div class="card"><h3>AI (Gemini)</h3>
      <label class="f">Gemini API key — stored on this phone only</label><input type="password" id="apiKey" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Paste key from aistudio.google.com" value="${esc(getKey())}">
      <label class="f">Model</label><input type="text" data-setting="model" autocapitalize="off" spellcheck="false" value="${esc(settings.model)}">
      <div class="btns"><button class="btn" data-action="saveKey">Save settings</button><button class="btn ghost" data-action="testKey" id="testKeyBtn">Test connection</button></div>
      <div id="testResult" class="hint" style="margin-top:6px"></div></div>
    <div class="card"><h3>Your data</h3>
      <div class="hint">Everything is stored on this phone only. Export a backup now and then.</div>
      <div class="btns"><button class="btn ghost" data-action="exportData">Export backup</button><label class="btn ghost" for="importFile">Import backup</label></div>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
      <div class="row"><span>Storage protection</span><span id="persistState" class="hint">checking…</span></div>
      <div class="row"><span>Thrown away this month</span><b>${wasted.length} item${wasted.length === 1 ? '' : 's'}${wastedValue ? ' · ' + baht(wastedValue) : ''}</b></div>
      <div class="row"><span>Receipts scanned</span><b>${state.purchases.length}</b></div></div>
    <div class="card"><h3>Reset</h3><div id="resetArea"><button class="btn danger block" data-action="resetAsk">Delete all data on this phone</button></div></div>
    <p class="hint" style="text-align:center">Household tracker v${APP_VERSION}</p>`;
  }

  // ---------- sheets ----------
  let sheet = null;
  function openSheet(type, data, title) { sheet = { type, data, title }; $('#sheet').classList.remove('hidden'); renderSheet(); }
  function closeSheet() { sheet = null; $('#sheet').classList.add('hidden'); $('#sheetBody').innerHTML = ''; render(); }
  function renderSheet() {
    if (!sheet) return;
    $('#sheetTitle').textContent = sheet.title;
    $('#sheetBody').innerHTML = { add: sheetAdd, scan: sheetScan, confirm: sheetConfirm, item: sheetItem }[sheet.type]();
  }

  // Add existing stock
  function newAddRow(name, kind) {
    const entry = state.catalog[catalogKey(name)];
    const unitGuess = entry ? (entry.baseUnit === 'ml' && entry.typicalPack >= 1000 ? 'l' : entry.baseUnit === 'g' && entry.typicalPack >= 1000 ? 'kg' : entry.baseUnit) : 'pcs';
    const packValue = entry?.typicalPack ? (unitGuess === 'l' || unitGuess === 'kg' ? entry.typicalPack / 1000 : entry.typicalPack) : null;
    return { name, kind: entry?.kind || kind, packValue, packUnit: unitGuess, count: 1, state: 'opened', expiry: '', opened: false };
  }
  function sheetAdd() {
    const data = sheet.data;
    const chosen = new Set(data.rows.map((row) => catalogKey(row.name)));
    const chips = STARTER.filter((entry) => entry[3] === data.kind).map(([name, nameTh]) =>
      `<button class="chip ${chosen.has(catalogKey(name)) ? 'on' : ''}" data-action="addChip" data-name="${esc(name)}">${esc(name)} <span class="hint" style="display:inline">${esc(nameTh)}</span></button>`).join('');
    const rows = data.rows.map((row, index) => `<div class="line-card">
      <div style="display:flex;justify-content:space-between;align-items:center"><b>${esc(row.name)}</b><button class="x" data-action="removeAddRow" data-index="${index}" aria-label="Remove">✕</button></div>
      <div class="grid3"><div><label class="f">Pack size</label><input type="number" inputmode="decimal" data-bind="rows.${index}.packValue" data-type="number" value="${row.packValue ?? ''}"></div>
        <div><label class="f">Unit</label><select data-bind="rows.${index}.packUnit">${PACK_UNITS.map((unit) => `<option ${row.packUnit === unit ? 'selected' : ''}>${unit}</option>`).join('')}</select></div>
        <div><label class="f">How many</label><input type="number" inputmode="numeric" min="1" data-bind="rows.${index}.count" data-type="number" value="${row.count}"></div></div>
      ${row.kind === 'fmcg' ? `<label class="f">The one in use is…</label><div class="seg">${[['unopened', 'Unopened'], ['opened', 'Mostly full'], ['half', 'About half'], ['low', 'Running low']].map(([value, label]) =>
        `<button class="${row.state === value ? 'on' : ''}" data-action="addRowState" data-index="${index}" data-value="${value}">${label}</button>`).join('')}</div>`
      : `<div class="grid2"><div><label class="f">Expiry date (optional)</label><input type="date" data-bind="rows.${index}.expiry" value="${esc(row.expiry)}"></div>
        <div><label class="f">Already opened?</label><div class="seg"><button class="${row.opened ? '' : 'on'}" data-action="addRowOpened" data-index="${index}" data-value="0">No</button><button class="${row.opened ? 'on' : ''}" data-action="addRowOpened" data-index="${index}" data-value="1">Yes</button></div></div></div>`}
    </div>`).join('');
    return `<div class="seg" style="margin-bottom:10px"><button class="${data.kind === 'fmcg' ? 'on' : ''}" data-action="addKind" data-kind="fmcg">Cupboard</button><button class="${data.kind === 'fridge' ? 'on' : ''}" data-action="addKind" data-kind="fridge">Fridge</button></div>
      <div class="chips">${chips}</div>
      <div style="display:flex;gap:8px;margin:12px 0"><input type="text" id="addCustom" placeholder="Other item, e.g. Dish sponge"><button class="btn small" data-action="addCustom">Add</button></div>
      ${rows || '<div class="hint">Tap items above, or type your own.</div>'}
      ${data.rows.length ? `<button class="btn block" data-action="saveAdd">Save ${data.rows.length} item${data.rows.length === 1 ? '' : 's'}</button>` : ''}
      ${!getKey() ? '<p class="hint">Tip: add your Gemini key in More so new items get usage and shelf-life estimates.</p>' : ''}`;
  }
  function saveAdd() {
    const created = [];
    for (const row of sheet.data.rows) {
      const { qty, base } = HH.toBase(row.packValue, row.packUnit);
      const item = findOrCreateItem({ name: row.name, kind: row.kind, baseUnit: base, packSize: qty });
      addUnits(item, { count: row.count, packSize: qty, state: row.kind === 'fmcg' ? row.state : 'unopened',
        expiresOn: row.expiry || null, expirySource: row.expiry ? 'label' : null, opened: row.opened });
      created.push(item);
    }
    save(); closeSheet(); toast(`Saved ${created.length} item${created.length === 1 ? '' : 's'}`);
    fetchMissingDefaults(created);
  }

  // Scan
  function sheetScan() {
    const data = sheet.data;
    return `<p class="hint" style="margin-top:0">Take 1–5 photos of <b>one</b> receipt, top to bottom, flat and in good light.</p>
      <label class="pick" for="scanFiles">📷 Take photo / choose from library</label>
      <input type="file" id="scanFiles" accept="image/*" multiple hidden>
      <div class="thumbs">${data.previews.map((url) => `<img src="${url}" alt="">`).join('')}</div>
      <button class="btn block" data-action="readReceipt" ${data.files.length && !data.busy ? '' : 'disabled'}>${data.busy ? '<span class="spinner"></span> Reading… (10–40 s)' : 'Read receipt'}</button>
      ${data.error ? `<p class="err">${esc(data.error)}</p>` : ''}
      <button class="btn ghost block" data-action="manualPurchase">Enter purchase manually</button>
      ${!getKey() ? '<p class="hint">Add your Gemini API key in More → AI first.</p>' : ''}`;
  }
  async function readReceipt() {
    const data = sheet.data;
    data.busy = true; data.error = null; renderSheet();
    try {
      const aliasHints = state.aliases.map((alias) => ({ raw: alias.raw, name: itemById(alias.itemId)?.name })).filter((hint) => hint.name);
      const result = await Gemini.parseReceipt({ key: getKey(), model: state.settings.model, files: data.files, aliasHints });
      if (!sheet || sheet.type !== 'scan') return;
      openConfirm(result.receipt, result.usage);
    } catch (error) {
      if (!sheet || sheet.type !== 'scan') return;
      data.busy = false; data.error = String(error.message || error); renderSheet();
    }
  }
  function openConfirm(receipt, usage) {
    const lines = receipt.lines.map((line) => {
      const alias = HH.findAlias(line.raw, receipt.store, state.aliases);
      const aliasItem = alias ? itemById(alias.itemId) : null;
      const byName = state.items.find((item) => !item.archived && catalogKey(item.name) === catalogKey(line.name));
      const target = aliasItem || byName;
      return { ...line, target: target ? target.id : 'new', newName: line.name, remember: true,
        matched: aliasItem ? 'alias' : byName ? 'name' : null, packValue: line.packValue ?? (alias?.packSize ?? null) };
    });
    openSheet('confirm', { store: receipt.store || '', date: receipt.date || today(), total: receipt.total, notes: receipt.notes,
      isReceipt: receipt.isReceipt, usage, lines }, 'Check items');
  }
  function sheetConfirm() {
    const data = sheet.data;
    const kept = data.lines.filter((line) => line.route !== 'ignore');
    const sum = data.lines.reduce((total, line) => total + (Number(line.lineTotal) || 0), 0);
    const totalNote = data.total != null ? (Math.abs(sum - data.total) <= 1 ? `✓ matches receipt ${baht(data.total)}` : `⚠ lines ${baht(sum)} vs receipt ${baht(data.total)}`) : `lines ${baht(sum)}`;
    const itemOptions = (line) => `<option value="new" ${line.target === 'new' ? 'selected' : ''}>New item…</option>` + state.items.filter((item) => !item.archived)
      .map((item) => `<option value="${item.id}" ${line.target === item.id ? 'selected' : ''}>${esc(item.name)}</option>`).join('');
    const cards = data.lines.map((line, index) => `<div class="line-card ${line.confidence !== 'high' ? 'low' : ''}">
      <div class="raw">${esc(line.raw || '(manual)')}</div>
      ${line.issue ? `<div class="hint" style="color:var(--warn)">⚠ ${esc(line.issue)}</div>` : ''}
      <label class="f">Item ${line.matched === 'alias' ? '<span class="pill p-ok">remembered</span>' : ''}</label>
      <select data-bind="lines.${index}.target" data-rerender="1">${itemOptions(line)}</select>
      ${line.target === 'new' ? `<input type="text" style="margin-top:6px" data-bind="lines.${index}.newName" value="${esc(line.newName)}" class="${line.confidence === 'low' ? 'flag' : ''}">` : ''}
      <div class="seg" style="margin-top:8px">${[['fmcg', 'Cupboard'], ['fridge', 'Fridge'], ['ignore', 'Ignore']].map(([value, label]) =>
        `<button class="${line.route === value ? 'on' : ''}" data-action="lineRoute" data-index="${index}" data-value="${value}">${label}</button>`).join('')}</div>
      ${line.route === 'ignore' ? '' : `<div class="grid3"><div><label class="f">Packs</label><input type="number" inputmode="decimal" data-bind="lines.${index}.quantity" data-type="number" value="${line.quantity ?? 1}"></div>
        <div><label class="f">Pack size</label><input type="number" inputmode="decimal" data-bind="lines.${index}.packValue" data-type="number" value="${line.packValue ?? ''}" class="${line.packValue == null ? 'flag' : ''}"></div>
        <div><label class="f">Unit</label><select data-bind="lines.${index}.packUnit">${PACK_UNITS.map((unit) => `<option ${line.packUnit === unit ? 'selected' : ''}>${unit}</option>`).join('')}</select></div></div>
        <div class="grid2"><div><label class="f">Price paid (฿)</label><input type="number" inputmode="decimal" data-bind="lines.${index}.lineTotal" data-type="number" value="${line.lineTotal ?? ''}"></div>
        ${line.route === 'fridge' ? `<div><label class="f">Expiry (blank = estimate)</label><input type="date" data-bind="lines.${index}.expiry" value="${esc(line.expiry || '')}"></div>` : '<div></div>'}</div>
        ${line.raw ? `<label class="hint" style="margin-top:8px;display:flex;gap:8px;align-items:center"><input type="checkbox" class="check" data-bind="lines.${index}.remember" data-type="bool" ${line.remember ? 'checked' : ''}> Remember this receipt name</label>` : ''}`}
    </div>`).join('');
    return `${!data.isReceipt ? '<p class="err">This may not be a receipt — check carefully.</p>' : ''}
      <div class="grid2"><div><label class="f">Store</label><input type="text" data-bind="store" value="${esc(data.store)}"></div>
      <div><label class="f">Date</label><input type="date" data-bind="date" value="${esc(data.date)}"></div></div>
      <p class="hint">${data.lines.length} lines · ${totalNote}${data.usage ? ` · ${data.usage.input + data.usage.output} tokens` : ''}</p>
      ${data.notes ? `<p class="hint" style="color:var(--warn)">${esc(data.notes)}</p>` : ''}
      ${cards}
      <button class="btn ghost block" data-action="addLine">＋ Add a line</button>
      <button class="btn block" data-action="saveConfirm">Save ${kept.length} item${kept.length === 1 ? '' : 's'} to stock</button>`;
  }
  function saveConfirm() {
    const data = sheet.data;
    const purchaseId = uid();
    const touched = [];
    for (const line of data.lines) {
      if (line.route === 'ignore') continue;
      const { qty, base } = HH.toBase(line.packValue, line.packUnit);
      let item = line.target !== 'new' ? itemById(line.target) : null;
      if (!item) item = findOrCreateItem({ name: line.newName || line.name, kind: line.route, baseUnit: base, packSize: qty, category: line.category });
      const packSize = base && base === item.baseUnit ? qty : item.preferredPackSize;
      const count = Math.max(1, Math.round(Number(line.quantity) || 1));
      const unitPrice = line.lineTotal != null ? Number(line.lineTotal) / count : null;
      addUnits(item, { count, packSize, acquiredOn: data.date, expiresOn: line.expiry || null, expirySource: line.expiry ? 'label' : null, unitPrice, purchaseId });
      ensureOneOpen(item, data.date);
      if (line.remember && line.raw) {
        const raw = HH.normalizeRaw(line.raw);
        state.aliases = state.aliases.filter((alias) => !(alias.raw === raw && (alias.store || '') === (data.store || '')));
        state.aliases.push({ raw, store: data.store || '', itemId: item.id, packSize: line.packValue });
      }
      touched.push(item);
    }
    state.purchases.push({ id: purchaseId, store: data.store, date: data.date, total: data.total, usage: data.usage || null,
      lines: data.lines.map((line) => ({ raw: line.raw, name: line.newName || line.name, route: line.route, quantity: line.quantity, packValue: line.packValue, packUnit: line.packUnit, lineTotal: line.lineTotal })) });
    save(); closeSheet(); toast(`Added ${touched.length} item${touched.length === 1 ? '' : 's'} to stock`);
    fetchMissingDefaults(touched);
  }

  // Item detail
  function sheetItem() {
    const item = itemById(sheet.data.itemId);
    if (!item) return '<p>Item not found.</p>';
    const units = unitsOf(item.id);
    const active = units.filter(ACTIVE);
    const entry = catalogFor(item);
    const prediction = item.kind === 'fmcg' ? predictionFor(item) : null;
    const hasOpen = active.some((unit) => unit.status === 'opened' || unit.status === 'low');
    const hasOpened = active.some((unit) => unit.status === 'opened');
    const hasSpare = active.some((unit) => unit.status === 'unopened');
    const finished = units.filter((unit) => unit.status === 'finished' && unit.finishedOn).sort((a, b) => (a.finishedOn < b.finishedOn ? 1 : -1));
    const predictionBlock = item.kind !== 'fmcg' ? '' : prediction ? `<div class="card"><div class="hint">Predicted run-out</div>
        <div class="big">${shortDate(prediction.runOutOn)}</div><div class="hint">range ${shortDate(prediction.runOutEarliest)} – ${shortDate(prediction.runOutLatest)} · ≈ ${Math.max(0, Math.floor(prediction.daysLeft))} days left</div>
        <div class="reason">${esc(prediction.reason)}</div></div>`
      : `<div class="card"><div class="hint">No estimate yet.</div><div class="reason">${item.defaultsStatus === 'pending' ? 'Asking Gemini for a typical usage rate…'
        : item.defaultsStatus === 'failed' ? 'Could not get an AI estimate: ' + esc(item.defaultsError || '') : getKey() ? 'Mark a pack Finished, or set the rate below.' : 'Add a Gemini key in More, or mark a pack Finished, or set the rate below.'}</div>
        ${getKey() && item.defaultsStatus !== 'pending' ? '<button class="btn small ghost block" data-action="refetchDefaults">Ask AI for an estimate</button>' : ''}</div>`;
    const actions = item.kind === 'fmcg' ? `<div class="btns">
        ${hasOpened ? '<button class="btn ghost" data-action="itemOp" data-op="low">Running low</button>' : ''}
        ${hasOpen ? `<button class="btn" style="background:var(--bad);border-color:var(--bad)" data-action="itemOp" data-op="finish">Finished${hasSpare ? ' → open next' : ''}</button>` : ''}
        ${!hasOpen && hasSpare ? '<button class="btn" data-action="itemOp" data-op="open">Open a new pack</button>' : ''}
        <button class="btn ghost" data-action="itemOp" data-op="addPack">＋ 1 pack</button></div>` : '';
    return `<div class="hint" style="margin:-4px 0 10px">${esc(stockSummary(item))}${item.preferredPackSize ? ' · pack ' + esc(HH.formatQty(item.preferredPackSize, item.baseUnit)) : ''}</div>
      ${predictionBlock}${actions}
      ${item.kind === 'fmcg' ? `<div class="card" style="margin-top:12px"><h3>Settings</h3>
        <label class="f">Usage per day for the whole household (${item.baseUnit}) — blank = automatic</label>
        <input type="number" inputmode="decimal" id="overrideInput" value="${item.overridePerDay ?? ''}" placeholder="${prediction ? (+prediction.usagePerDay.toFixed(2)) : ''}">
        <label class="f">Usual pack size (${item.baseUnit})</label><input type="number" inputmode="decimal" id="packInput" value="${item.preferredPackSize ?? ''}">
        <button class="btn small ghost block" data-action="saveItemSettings">Save</button></div>` : ''}
      ${entry ? `<div class="card"><h3>Typical values ${entry.source === 'ai' ? '<span class="pill p-ai">AI</span>' : '<span class="pill">starter</span>'}</h3>
        <div class="hint">${entry.perPersonPerDay != null ? `≈ ${esc(HH.formatQty(entry.perPersonPerDay, entry.baseUnit))} per person per day. ` : ''}${entry.shelfLifeUnopenedDays != null ? `Keeps ${entry.shelfLifeUnopenedDays} d unopened. ` : ''}${entry.shelfLifeOpenedDays != null ? `${entry.shelfLifeOpenedDays} d after opening. ` : ''}${esc(entry.assumptions || '')}</div>
        ${item.defaultsNote ? `<div class="hint" style="color:var(--warn)">${esc(item.defaultsNote)}</div>` : ''}</div>` : ''}
      <div class="card"><h3>History</h3>${finished.length ? finished.slice(0, 8).map((unit) => `<div class="row"><span>Finished ${shortDate(unit.finishedOn)}<small>lasted ${Math.max(1, HH.daysBetween(unit.openedOn || unit.acquiredOn, unit.finishedOn))} days</small></span><span class="hint">${esc(HH.formatQty(unit.packSize, item.baseUnit))}</span></div>`).join('') : '<div class="hint">No finished packs yet.</div>'}</div>
      <button class="btn danger block" data-action="archiveItem">Stop tracking this item</button>`;
  }

  // ---------- events ----------
  const actions = {
    tab: (el) => { tab = el.dataset.tab; render(); window.scrollTo(0, 0); },
    openSettingsTab: () => { tab = 'more'; render(); },
    closeSheet,
    openAdd: (el) => openSheet('add', { kind: el.dataset.kind || 'fmcg', rows: [] }, 'Add what you have'),
    addKind: (el) => { sheet.data.kind = el.dataset.kind; renderSheet(); },
    addChip: (el) => {
      const rows = sheet.data.rows, name = el.dataset.name;
      const index = rows.findIndex((row) => catalogKey(row.name) === catalogKey(name));
      if (index >= 0) rows.splice(index, 1); else rows.push(newAddRow(name, sheet.data.kind));
      renderSheet();
    },
    addCustom: () => { const name = $('#addCustom').value.trim(); if (name) { sheet.data.rows.push(newAddRow(name, sheet.data.kind)); renderSheet(); } },
    removeAddRow: (el) => { sheet.data.rows.splice(Number(el.dataset.index), 1); renderSheet(); },
    addRowState: (el) => { sheet.data.rows[Number(el.dataset.index)].state = el.dataset.value; renderSheet(); },
    addRowOpened: (el) => { sheet.data.rows[Number(el.dataset.index)].opened = el.dataset.value === '1'; renderSheet(); },
    saveAdd,
    openScan: () => openSheet('scan', { files: [], previews: [], busy: false, error: null }, 'Scan receipt'),
    readReceipt,
    manualPurchase: () => openConfirm({ store: '', date: today(), total: null, notes: null, isReceipt: true,
      lines: [{ raw: '', name: '', route: 'fmcg', quantity: 1, packValue: null, packUnit: 'pcs', lineTotal: null, confidence: 'high', issue: null }] }, null),
    lineRoute: (el) => { sheet.data.lines[Number(el.dataset.index)].route = el.dataset.value; renderSheet(); },
    addLine: () => { sheet.data.lines.push({ raw: '', name: '', newName: '', target: 'new', route: 'fmcg', quantity: 1, packValue: null, packUnit: 'pcs', lineTotal: null, confidence: 'high', remember: false }); renderSheet(); },
    saveConfirm: () => {
      const missing = sheet.data.lines.find((line) => line.route !== 'ignore' && line.target === 'new' && !String(line.newName || '').trim());
      if (missing) { toast('Give every new item a name (or set it to Ignore)'); return; }
      saveConfirm();
    },
    openItem: (el) => { const item = itemById(el.dataset.id); if (item) openSheet('item', { itemId: item.id }, item.name); },
    itemOp: (el) => {
      const item = itemById(sheet.data.itemId); const op = el.dataset.op;
      const active = unitsOf(item.id).filter(ACTIVE);
      if (op === 'finish') { finishCurrent(item); toast('Marked finished'); }
      if (op === 'low') { const unit = active.find((candidate) => candidate.status === 'opened'); if (unit) { unit.status = 'low'; unit.lowOn = today(); } toast('Marked running low'); }
      if (op === 'open') { ensureOneOpen(item); toast('Opened a new pack'); }
      if (op === 'addPack') { addUnits(item, { count: 1, packSize: item.preferredPackSize }); ensureOneOpen(item); toast('Added 1 pack'); }
      save(); renderSheet();
    },
    saveItemSettings: () => {
      const item = itemById(sheet.data.itemId);
      const override = parseFloat($('#overrideInput').value); const pack = parseFloat($('#packInput').value);
      item.overridePerDay = Number.isFinite(override) && override > 0 ? override : null;
      item.preferredPackSize = Number.isFinite(pack) && pack > 0 ? pack : item.preferredPackSize;
      save(); renderSheet(); toast('Saved');
    },
    refetchDefaults: () => { const item = itemById(sheet.data.itemId); delete state.catalog[item.catalogKey]; fetchDefaults(item); renderSheet(); },
    archiveItem: () => { const item = itemById(sheet.data.itemId); item.archived = true; save(); closeSheet(); toast(`Stopped tracking ${item.name}`); },
    fridgeUnit: (el) => {
      const unit = state.units.find((candidate) => candidate.id === el.dataset.id); if (!unit) return;
      const op = el.dataset.op;
      if (op === 'open') { unit.status = 'opened'; unit.openedOn = today(); }
      if (op === 'half') { unit.fractionLeft = Math.round(((unit.fractionLeft ?? 1) / 2) * 100) / 100; if (!unit.openedOn) { unit.openedOn = today(); unit.status = 'opened'; } }
      if (op === 'used') { unit.status = 'finished'; unit.finishedOn = today(); }
      if (op === 'discard') { unit.status = 'discarded'; unit.discardedOn = today(); }
      save(); render(); toast(op === 'discard' ? 'Logged as thrown away' : 'Updated');
    },
    tick: (el) => {
      const key = el.dataset.key; state.shopping.ticked = { [key]: { ...(state.shopping.ticked[key] || {}), [el.dataset.id]: el.checked } };
      save(); render();
    },
    tickManual: (el) => { const entry = state.shopping.manual.find((candidate) => candidate.id === el.dataset.id); if (entry) entry.done = el.checked; save(); render(); },
    removeManual: (el) => { state.shopping.manual = state.shopping.manual.filter((entry) => entry.id !== el.dataset.id); save(); render(); },
    addManual: () => { const name = $('#manualName').value.trim(); if (!name) return; state.shopping.manual.push({ id: uid(), name, done: false }); save(); render(); $('#manualName')?.focus(); },
    clearTicked: () => { state.shopping.manual = state.shopping.manual.filter((entry) => !entry.done); state.shopping.ticked = {}; save(); render(); },
    copyList: async () => {
      const plan = currentPlan();
      const text = [...plan.buy.map((forecast) => `- ${forecast.name}`), ...state.shopping.manual.filter((entry) => !entry.done).map((entry) => `- ${entry.name}`)].join('\n');
      try { await navigator.clipboard.writeText(text); toast('List copied'); } catch (_) { toast('Could not copy on this device'); }
    },
    calendar: () => {
      const plan = currentPlan(); if (!plan.tripOn) return;
      const names = plan.buy.map((forecast) => forecast.name);
      const ics = HH.buildICS({ uid: `trip-${plan.tripOn}@household`, title: `🛒 Shopping: ${names.length} item${names.length === 1 ? '' : 's'}`,
        dateISO: plan.tripOn, description: names.join(', '), alarmDaysBefore: Math.max(0, state.settings.leadDays) });
      const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
      const link = document.createElement('a'); link.href = url; link.download = `shopping-${plan.tripOn}.ics`;
      document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    },
    toggleDay: (el) => {
      const day = Number(el.dataset.day), days = state.settings.shoppingWeekdays;
      state.settings.shoppingWeekdays = days.includes(day) ? days.filter((existing) => existing !== day) : [...days, day].sort();
      save(); render();
    },
    saveKey: () => { setKey($('#apiKey').value); state.settings.setupDone = true; save(); toast('Settings saved'); render(); },
    testKey: async () => {
      setKey($('#apiKey').value); const button = $('#testKeyBtn'); const result = $('#testResult');
      button.disabled = true; button.innerHTML = '<span class="spinner"></span> Testing…'; result.textContent = '';
      try {
        const check = await Gemini.diagnose({ key: getKey(), model: state.settings.model });
        result.style.color = check.ok ? 'var(--accent)' : 'var(--bad)';
        result.style.whiteSpace = 'pre-wrap';
        result.textContent = check.lines.join('\n');
        if (check.suggestedModel) {
          result.insertAdjacentHTML('beforeend', `<button class="btn small block" data-action="useModel" data-model="${esc(check.suggestedModel)}">Use ${esc(check.suggestedModel)}</button>`);
        }
        result.insertAdjacentHTML('beforeend', '<button class="btn small ghost block" data-action="copyDiagnostics">Copy details</button>');
        if (check.ok) { state.settings.setupDone = true; save(); }
      } catch (error) { result.style.color = 'var(--bad)'; result.textContent = String(error.message || error); }
      button.disabled = false; button.textContent = 'Test connection';
    },
    useModel: (el) => { state.settings.model = el.dataset.model; save(); render(); toast(`Model set to ${el.dataset.model} — tap Test connection again`); },
    copyDiagnostics: async () => {
      const text = ($('#testResult')?.innerText || '').replace(/\n?(Use .*|Copy details)$/gm, '').trim();
      try { await navigator.clipboard.writeText(text); toast('Copied — paste it to Claude'); } catch (_) { toast('Could not copy; take a screenshot instead'); }
    },
    exportData: async () => {
      const text = JSON.stringify({ ...state, exportedAt: new Date().toISOString(), app: APP_VERSION }, null, 2);
      const file = new File([text], `household-backup-${today()}.json`, { type: 'application/json' });
      try {
        if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Household backup' }); return; }
      } catch (error) { if (error.name === 'AbortError') return; }
      const url = URL.createObjectURL(file); const link = document.createElement('a');
      link.href = url; link.download = file.name; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    },
    resetAsk: () => { $('#resetArea').innerHTML = '<p class="err">This deletes all items, stock and receipts on this phone. Export a backup first if unsure.</p><div class="btns"><button class="btn ghost" data-action="tab" data-tab="more">Cancel</button><button class="btn danger" data-action="resetConfirm">Delete everything</button></div>'; },
    resetConfirm: () => { state = defaultState(); save(); toast('All data deleted'); tab = 'home'; render(); },
  };

  document.addEventListener('click', (event) => {
    const target = event.target.closest('[data-action]');
    if (!target) { if (event.target.id === 'sheet') closeSheet(); return; }
    const action = actions[target.dataset.action];
    if (!action) return;
    if (target.tagName !== 'INPUT') event.preventDefault();
    action(target, event);
  });

  // Two-way binding for sheet inputs (no re-render on typing, so focus is kept)
  function setPath(object, path, value) {
    const keys = path.split('.'); let node = object;
    for (let index = 0; index < keys.length - 1; index++) node = node[keys[index]];
    node[keys[keys.length - 1]] = value;
  }
  function onBind(event) {
    const input = event.target;
    if (input.dataset.bind && sheet) {
      let value = input.value;
      if (input.dataset.type === 'number') value = value === '' ? null : Number(value);
      if (input.dataset.type === 'bool') value = input.checked;
      setPath(sheet.data, input.dataset.bind, value);
      if (event.type === 'change' && input.dataset.rerender) renderSheet();
    }
    if (input.dataset.setting) {
      const key = input.dataset.setting;
      let value = input.value;
      if (key === 'memberCount') value = Math.min(20, Math.max(1, parseInt(value, 10) || 1));
      if (key === 'leadDays') value = parseInt(value, 10) || 0;
      state.settings[key] = typeof value === 'string' ? value.trim() : value; save();
    }
  }
  document.addEventListener('input', onBind);
  document.addEventListener('change', (event) => {
    onBind(event);
    const input = event.target;
    if (input.id === 'scanFiles' && sheet) {
      const files = Array.from(input.files || []).slice(0, 5);
      sheet.data.previews.forEach((url) => URL.revokeObjectURL(url));
      sheet.data.files = files; sheet.data.previews = files.map((file) => URL.createObjectURL(file)); sheet.data.error = null;
      renderSheet();
    }
    if (input.id === 'importFile') {
      const file = input.files && input.files[0]; if (!file) return;
      file.text().then((text) => {
        const imported = JSON.parse(text);
        if (imported.version !== 1 || !Array.isArray(imported.items)) throw new Error('Not a household backup file');
        delete imported.exportedAt; delete imported.app;
        state = { ...defaultState(), ...imported }; save(); render(); toast(`Imported ${state.items.length} items`);
      }).catch((error) => toast('Import failed: ' + error.message));
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return;
    if (event.target.id === 'manualName') actions.addManual();
    if (event.target.id === 'addCustom') actions.addCustom();
  });

  async function showPersistence() {
    const box = $('#persistState'); if (!box) return;
    try {
      if (!navigator.storage || !navigator.storage.persisted) { box.textContent = 'not available'; return; }
      let persisted = await navigator.storage.persisted();
      if (!persisted && navigator.storage.persist) persisted = await navigator.storage.persist();
      box.textContent = persisted ? '✓ protected' : 'not guaranteed — export backups';
    } catch (_) { box.textContent = 'unknown'; }
  }
  new MutationObserver(() => { if ($('#persistState')?.textContent === 'checking…') showPersistence(); }).observe($('#view'), { childList: true });

  render();
  window.__app = { get state() { return state; }, render };   // for debugging in the console
}
