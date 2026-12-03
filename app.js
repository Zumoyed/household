/* Household tracker MVP 1 — UI + local storage. All data stays on this device. */
{
  'use strict';
  const HH = window.HH, Gemini = window.Gemini, I18N = window.I18N;
  const t = I18N.t;
  const APP_VERSION = '0.3.0';
  const STORE_KEY = 'hh.v1', API_KEY_KEY = 'hh.geminiKey';
  const PACK_UNITS = ['ml', 'l', 'g', 'kg', 'pcs', 'roll'];
  const SUGGEST_AT = 0.8;   // similarity at which we ask "Did you mean …?"

  // Starter estimates (rough, written by Claude for a Thai urban household). Gemini fills in anything else.
  const STARTER = [
    // English, Thai, category, kind, unit, typical pack, use/person/day, shelf unopened, shelf opened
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
        shelfLifeUnopenedDays: unopened, shelfLifeOpenedDays: opened, assumptions: '', source: 'starter' };
    }
    return catalog;
  }
  const defaultState = () => ({
    version: 1,
    settings: { lang: null, householdName: 'Home', memberCount: 1, shoppingWeekdays: [], leadDays: 2,
      model: 'gemini-3.5-flash', fallbackModel: 'gemini-3.1-flash-lite', setupDone: false },
    catalog: starterCatalog(), items: [], units: [], purchases: [], aliases: [], prices: [], shopping: { manual: [], ticked: {} },
  });
  function migrate(loaded) {
    if (!Array.isArray(loaded.prices)) {   // v0.2 kept prices only on stock units: rebuild one record per item per purchase
      const grouped = new Map();
      for (const unit of loaded.units) {
        if (unit.unitPrice == null || !unit.purchaseId) continue;
        const key = unit.purchaseId + '|' + unit.itemId;
        const purchase = loaded.purchases.find((candidate) => candidate.id === unit.purchaseId);
        const entry = grouped.get(key) || { id: key, itemId: unit.itemId, purchaseId: unit.purchaseId, date: purchase?.date || unit.acquiredOn,
          store: purchase?.store || '', packSize: unit.packSize, packs: 0, totalPaid: 0, unitPrice: unit.unitPrice, remark: '', source: 'receipt' };
        entry.packs += 1; entry.totalPaid += unit.unitPrice;
        grouped.set(key, entry);
      }
      loaded.prices = [...grouped.values()];
    }
    for (const item of loaded.items) {
      const entry = loaded.catalog[item.catalogKey];
      if (!item.nameEn && !HH.isThai(item.name)) item.nameEn = entry?.source === 'starter' ? entry.name : item.name;
      if (!item.nameTh) item.nameTh = HH.isThai(item.name) ? item.name : entry?.nameTh || null;
      if (!Array.isArray(item.altNames)) item.altNames = [];
    }
    return loaded;
  }
  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (saved && saved.version === 1) {
        return migrate({ ...defaultState(), ...saved, prices: saved.prices, settings: { ...defaultState().settings, ...saved.settings },
          catalog: { ...starterCatalog(), ...saved.catalog } });
      }
    } catch (error) { console.warn('Could not read saved data', error); }
    return defaultState();
  }
  let state = loadState();
  I18N.setLang(state.settings.lang || 'en');
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (error) { toast(t('tNoSave')); }
  }
  const getKey = () => { try { return localStorage.getItem(API_KEY_KEY) || ''; } catch (_) { return ''; } };
  const setKey = (value) => { try { localStorage.setItem(API_KEY_KEY, value.trim()); } catch (_) { /* ignore */ } };

  // ---------- helpers ----------
  const $ = (selector) => document.querySelector(selector);
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const today = () => HH.todayISO();
  const lang = () => I18N.getLang();
  const baht = (value) => (value == null ? '–' : '฿' + Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 }));
  const shortDate = (iso) => (iso ? new Date(iso + 'T00:00:00').toLocaleDateString(lang() === 'th' ? 'th-TH' : 'en-GB',
    { weekday: 'short', day: 'numeric', month: 'short' }) : '–');
  const unitLabel = (unit) => t('u_' + unit);
  function fmtQty(value, base) {
    if (base === 'ml' && value >= 1000) return `${+(value / 1000).toFixed(1)} ${unitLabel('l')}`;
    if (base === 'g' && value >= 1000) return `${+(value / 1000).toFixed(1)} ${unitLabel('kg')}`;
    if (base === 'pcs') return `${+value.toFixed(value < 10 ? 1 : 0)} ${unitLabel('pcs')}`;
    return `${Math.round(value)} ${unitLabel(base)}`;
  }
  const ACTIVE = (unit) => unit.status !== 'finished' && unit.status !== 'discarded';
  let toastTimer = null;
  function toast(message) {
    const box = $('#toast'); box.textContent = message; box.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => box.classList.remove('show'), 2600);
  }
  const itemById = (id) => state.items.find((item) => item.id === id);
  const unitsOf = (itemId) => state.units.filter((unit) => unit.itemId === itemId);
  const catalogFor = (item) => state.catalog[item.catalogKey] || null;
  const liveItems = () => state.items.filter((item) => !item.archived);

  // ---------- names (per language) & matching ----------
  const itemName = (item) => (lang() === 'th' ? item.nameTh || item.name : item.nameEn || item.name);
  const otherName = (item) => (lang() === 'th' ? item.nameEn : item.nameTh);
  const itemNames = (item) => [item.name, item.nameEn, item.nameTh, ...(item.altNames || [])].filter(Boolean);
  const itemCandidates = (exceptId) => liveItems().filter((item) => item.id !== exceptId)
    .map((item) => ({ id: item.id, label: itemName(item), names: itemNames(item) }));
  function starterCandidates() {
    const taken = new Set(liveItems().map((item) => item.catalogKey));
    return STARTER.filter(([name]) => !taken.has(catalogKey(name)))
      .map(([name, nameTh]) => ({ id: 'cat:' + catalogKey(name), label: lang() === 'th' ? nameTh : name, names: [name, nameTh] }));
  }
  /** Same item = any name matches after normalisation (case, spaces, punctuation, plurals). */
  function findExactItem(names, exceptId) {
    const keys = new Set(names.filter(Boolean).map(HH.matchKey));
    return liveItems().find((item) => item.id !== exceptId && itemNames(item).some((name) => keys.has(HH.matchKey(name)))) || null;
  }
  const namesFromTyped = (typed) => (HH.isThai(typed) ? { nameTh: typed, nameEn: null } : { nameEn: typed, nameTh: null });

  function predictionFor(item) {
    const entry = catalogFor(item);
    const defaultRate = entry && entry.baseUnit === item.baseUnit ? entry.perPersonPerDay : null;
    return HH.predict({ units: unitsOf(item.id), baseUnit: item.baseUnit, memberCount: state.settings.memberCount,
      defaultPerPersonPerDay: defaultRate, overridePerDay: item.overridePerDay || null }, today());
  }
  function reasonText(prediction, item) {
    const members = state.settings.memberCount;
    const cycles = HH.observedRates(unitsOf(item.id)).length;
    const source = { household: t('srcHousehold', cycles), blended: t('srcBlended'), ai_default: t('srcDefault', members), override: t('srcOverride') }[prediction.source];
    return t('reasonBasedOn', source, fmtQty(prediction.usagePerDay, item.baseUnit), fmtQty(prediction.remaining, item.baseUnit));
  }
  function fmcgForecasts() {
    return liveItems().filter((item) => item.kind === 'fmcg')
      .map((item) => ({ itemId: item.id, name: itemName(item), item, prediction: predictionFor(item) }));
  }
  const currentPlan = () => HH.planTrip(today(), state.settings.shoppingWeekdays, state.settings.leadDays, fmcgForecasts());
  function daysPill(daysLeft, isAiDefault) {
    if (daysLeft == null) return `<span class="pill">${t('noEstimate')}</span>`;
    const days = Math.floor(daysLeft);
    const label = (isAiDefault ? '~' : '') + (days <= 0 ? t('outQ') : t('days', days));
    const cls = days <= 3 ? 'p-bad' : days <= 10 ? 'p-warn' : isAiDefault ? 'p-ai' : 'p-ok';
    return `<span class="pill ${cls}">${label}</span>`;
  }
  function stockSummary(item) {
    const active = unitsOf(item.id).filter(ACTIVE);
    const count = (status) => active.filter((unit) => unit.status === status).length;
    const parts = [];
    if (count('opened')) parts.push(t('sOpen', count('opened')));
    if (count('low')) parts.push(t('sLow', count('low')));
    if (count('unopened')) parts.push(t('sSpare', count('unopened')));
    return parts.join(' · ') || t('sNone');
  }

  // ---------- data actions ----------
  function findOrCreateItem({ nameEn, nameTh, kind, baseUnit, packSize, category }) {
    let item = findExactItem([nameEn, nameTh]);
    if (item) {
      if (!item.nameEn && nameEn) item.nameEn = nameEn;
      if (!item.nameTh && nameTh) item.nameTh = nameTh;
      return item;
    }
    const primary = nameEn || nameTh;
    const key = catalogKey(primary);
    const entry = state.catalog[key];
    item = { id: uid(), name: primary.trim(), nameEn: nameEn || null, nameTh: nameTh || null, altNames: [],
      kind: kind || entry?.kind || 'fmcg', baseUnit: baseUnit || entry?.baseUnit || 'pcs', category: category || entry?.category || 'other',
      catalogKey: key, preferredPackSize: packSize || entry?.typicalPack || null, overridePerDay: null, archived: false,
      defaultsStatus: entry ? 'done' : 'missing', createdAt: today() };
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
  /** Grocery: if nothing is open, start using the oldest spare (people usually buy because they ran out). */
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
  /** Move everything from one item into another, keeping all names so future matches find it. */
  function mergeItems(fromId, toId) {
    const from = itemById(fromId), to = itemById(toId);
    if (!from || !to || from === to) return;
    state.units.forEach((unit) => { if (unit.itemId === fromId) unit.itemId = toId; });
    state.aliases.forEach((alias) => { if (alias.itemId === fromId) alias.itemId = toId; });
    state.shopping.manual.forEach((entry) => { if (entry.itemId === fromId) entry.itemId = toId; });
    state.prices.forEach((entry) => { if (entry.itemId === fromId) entry.itemId = toId; });
    if (!to.nameEn && from.nameEn) to.nameEn = from.nameEn;
    if (!to.nameTh && from.nameTh) to.nameTh = from.nameTh;
    const known = new Set(itemNames(to).map(HH.matchKey));
    to.altNames = [...(to.altNames || [])];
    for (const name of itemNames(from)) {
      if (!known.has(HH.matchKey(name))) { to.altNames.push(name); known.add(HH.matchKey(name)); }
    }
    state.items = state.items.filter((item) => item.id !== fromId);
    state.items.forEach((item) => { if (item.possibleDuplicateOf === fromId) delete item.possibleDuplicateOf; });
    delete to.possibleDuplicateOf;
    if (to.kind === 'fmcg') {   // keep only one open pack after merging
      const open = unitsOf(toId).filter((unit) => unit.status === 'opened').sort((a, b) => ((a.openedOn || '') < (b.openedOn || '') ? -1 : 1));
      open.slice(1).forEach((unit) => { unit.status = 'unopened'; unit.openedOn = null; });
    }
  }

  async function fetchDefaults(item) {
    if (catalogFor(item) || !getKey()) return;
    item.defaultsStatus = 'pending'; save();
    try {
      const defaults = await Gemini.lookupDefaults({ key: getKey(), model: state.settings.model, fallbackModel: state.settings.fallbackModel,
        itemName: item.nameEn || item.name, packHint: item.preferredPackSize ? HH.formatQty(item.preferredPackSize, item.baseUnit) : null });
      state.catalog[item.catalogKey] = defaults;
      item.defaultsStatus = 'done';
      // AI's canonical name is a second chance to spot duplicates ("toilet papr" vs "Toilet paper", "ทิชชู่" vs "กระดาษชำระ").
      // Check before borrowing AI names, so a duplicate keeps the user's own name and stays easy to tell apart.
      const twin = findExactItem([defaults.name, defaults.nameTh], item.id);
      if (twin) item.possibleDuplicateOf = twin.id;
      else {
        if (!item.nameEn) item.nameEn = defaults.name;
        if (!item.nameTh && defaults.nameTh) item.nameTh = defaults.nameTh;
        const known = new Set(itemNames(item).map(HH.matchKey));
        [defaults.name, defaults.nameTh].filter((name) => name && !known.has(HH.matchKey(name))).forEach((name) => item.altNames.push(name));
      }
      if (defaults.baseUnit !== item.baseUnit) item.defaultsNote = `AI estimate is in ${defaults.baseUnit}, item uses ${item.baseUnit}; usage default not applied.`;
    } catch (error) {
      item.defaultsStatus = 'failed'; item.defaultsError = String(error.message || error);
    }
    save(); render(); if (sheet && sheet.type === 'item' && sheet.data.itemId === item.id) renderSheet();
  }
  const fetchMissingDefaults = (items) => items.forEach((item) => { if (!catalogFor(item)) fetchDefaults(item); });

  // ---------- views ----------
  let tab = 'home';
  let shopShowAll = false;
  const TABS = [['home', '⌂', 'tabHome'], ['stock', '▤', 'tabStock'], ['fridge', '❄︎', 'tabFridge'], ['list', '☑︎', 'tabList'], ['more', '⚙︎', 'tabMore']];

  function render() {
    document.documentElement.lang = lang();
    if (!state.settings.lang) { renderLanguagePicker(); return; }
    $('#tabs').style.display = '';
    $('#tabs').innerHTML = TABS.map(([id, icon, label]) => `<button data-action="tab" data-tab="${id}" class="${tab === id ? 'on' : ''}"><b>${icon}</b>${t(label)}</button>`).join('');
    $('#title').textContent = t({ home: 'titleHome', stock: 'titleStock', fridge: 'titleFridge', list: 'titleList', more: 'titleMore' }[tab]);
    $('#subtitle').textContent = tab === 'home' ? `${state.settings.householdName} · ${shortDate(today())}` : '';
    $('#topAction').innerHTML = tab === 'stock' || tab === 'fridge'
      ? `<button class="btn small ghost" data-action="openAdd" data-kind="${tab === 'fridge' ? 'fridge' : 'fmcg'}">${t('add')}</button>` : '';
    $('#fab').textContent = t('fab');
    $('#fab').style.display = tab === 'home' || tab === 'stock' || tab === 'fridge' ? '' : 'none';
    $('#view').innerHTML = { home: viewHome, stock: viewStock, fridge: viewFridge, list: viewList, more: viewMore }[tab]();
    if (tab === 'list') renderShopSuggest();
  }

  function renderLanguagePicker() {
    $('#tabs').style.display = 'none'; $('#fab').style.display = 'none'; $('#topAction').innerHTML = '';
    $('#title').textContent = 'Household'; $('#subtitle').textContent = '';
    $('#view').innerHTML = `<div class="card" style="margin-top:24px;text-align:center;padding:28px 18px">
      <div style="font-size:44px">🏠</div><h2 style="margin:8px 0 4px">เลือกภาษา · Choose language</h2>
      <p class="hint">เปลี่ยนได้ภายหลังในหน้าตั้งค่า · You can change this later in Settings</p>
      <button class="btn block" style="min-height:54px;font-size:18px;margin-top:16px" data-action="setLang" data-lang="th">ภาษาไทย</button>
      <button class="btn ghost block" style="min-height:54px;font-size:18px" data-action="setLang" data-lang="en">English</button></div>`;
  }

  function setupCard() {
    const steps = [
      [state.settings.setupDone && getKey(), t('stepSettings'), t('stepSettingsHint'), 'openSettingsTab'],
      [state.items.length > 0, t('stepAdd'), t('stepAddHint'), 'openAdd'],
      [state.purchases.length > 0, t('stepScan'), t('stepScanHint'), 'openScan'],
    ];
    if (steps.every(([done]) => done)) return '';
    return `<div class="card"><h3>${t('getStarted')}</h3>${steps.map(([done, title, hint, action], index) => `
      <div class="step tap ${done ? 'done' : ''}" data-action="${action}"><span class="n">${done ? '✓' : index + 1}</span>
      <div class="grow"><b>${title}</b><small class="hint">${hint}</small></div><span>›</span></div>`).join('')}</div>`;
  }

  /** One list for both worlds: grocery running out + fridge food expiring, ranked by days left. */
  const ATTENTION_LIMIT = 10;
  function attentionList(plan) {
    const onTrip = new Set(plan.buy.map((forecast) => forecast.itemId));
    const restock = fmcgForecasts().filter((forecast) => forecast.prediction).map((forecast) => ({
      kind: 'restock', item: forecast.item, days: Math.floor(forecast.prediction.daysLeft), date: forecast.prediction.runOutOn,
      onTrip: onTrip.has(forecast.itemId), aiDefault: forecast.prediction.source === 'ai_default' }));
    const soonestPerItem = new Map();
    for (const row of fridgeRows()) {
      if (row.status.daysToExpiry == null || soonestPerItem.has(row.item.id)) continue;   // fridgeRows is already sorted
      soonestPerItem.set(row.item.id, { kind: 'expiry', item: row.item, days: row.status.daysToExpiry, date: row.status.expiry, basis: row.status.basis });
    }
    // ties: food safety first
    return [...restock, ...soonestPerItem.values()]
      .sort((a, b) => a.days - b.days || (a.kind === 'expiry' ? -1 : 1))
      .slice(0, ATTENTION_LIMIT);
  }
  function viewHome() {
    const plan = currentPlan();
    const list = attentionList(plan);
    const restockCount = plan.buy.length;
    const expiringCount = fridgeRows().filter((row) => row.status.daysToExpiry != null && row.status.daysToExpiry <= 3).length;
    const tiles = `<div class="tiles">
      <button class="tile" data-action="tab" data-tab="list"><b>${restockCount}</b><span>${t('statRestock')}</span></button>
      <button class="tile" data-action="tab" data-tab="fridge"><b class="${expiringCount ? 'bad' : ''}">${expiringCount}</b><span>${t('statExpiring')}</span></button>
      <button class="tile" data-action="${plan.tripOn ? 'tab' : 'openSettingsTab'}" data-tab="list"><b class="small">${plan.tripOn ? esc(shortDate(plan.tripOn)) : t('notSet')}</b><span>${t('statTrip')}</span></button></div>`;
    const rows = list.map((entry) => {
      const pillClass = entry.days <= 1 ? 'p-bad' : entry.days <= 3 ? 'p-warn' : entry.kind === 'restock' && entry.aiDefault ? 'p-ai' : entry.days <= 10 ? 'p-warn' : 'p-ok';
      const daysText = entry.kind === 'restock'
        ? (entry.days <= 0 ? t('outQ') : (entry.aiDefault ? '~' : '') + t('days', entry.days))
        : (entry.days < 0 ? t('pastDate') : entry.days === 0 ? t('today') : t('days', entry.days));
      const detail = entry.kind === 'restock'
        ? t('runsOutOn', shortDate(entry.date)) + (entry.onTrip && plan.tripOn ? ' · ' + t('buyThisTrip') : '')
        : t('expiresOnDate', shortDate(entry.date)) + (entry.basis !== 'label' ? ' · ' + basisText(entry.basis) : '');
      return `<div class="row tap" data-action="openItem" data-id="${entry.item.id}">
        <span class="kind ${entry.kind}">${entry.kind === 'restock' ? '🛒' : '⏰'}</span>
        <div class="grow">${esc(itemName(entry.item))}<small>${esc(detail)}</small></div>
        <span class="pill ${pillClass}">${daysText}</span></div>`;
    }).join('');
    const dashboard = state.items.length ? `<div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline"><h3>${t('dashTitle')}</h3><span class="hint">${t('dashSub')}</span></div>
      ${rows || `<div class="hint">${t('allGood')}</div>`}
      ${plan.buy.length && plan.tripOn ? `<div class="btns"><button class="btn small ghost" data-action="calendar">${t('addToCalendar')}</button><button class="btn small ghost" data-action="tab" data-tab="list">${t('openList')}</button></div>` : ''}</div>`
      : `<div class="card"><div class="hint">${t('noEstimatesYet')}</div></div>`;
    return setupCard() + (state.items.length ? tiles : '') + dashboard;
  }

  function viewStock() {
    const rows = fmcgForecasts().sort((a, b) => (a.prediction?.daysLeft ?? 1e9) - (b.prediction?.daysLeft ?? 1e9));
    if (!rows.length) return `<div class="empty">${t('noGrocery')}<br><button class="btn block" data-action="openAdd" data-kind="fmcg">${t('addWhatYouHave')}</button></div>`;
    return `<div class="card">${rows.map(({ item, prediction }) => {
      const days = prediction?.daysLeft;
      const width = days == null ? 0 : Math.max(4, Math.min(100, (days / 45) * 100));
      const barClass = days == null ? '' : days <= 3 ? 'd' : days <= 10 ? 'w' : '';
      return `<div class="row tap" data-action="openItem" data-id="${item.id}" style="display:block">
        <div style="display:flex;justify-content:space-between;gap:8px"><span>${esc(itemName(item))}${item.possibleDuplicateOf ? ' <span class="pill p-warn">?</span>' : ''}</span>${daysPill(days, prediction?.source === 'ai_default')}</div>
        <small>${esc(stockSummary(item))}${item.defaultsStatus === 'pending' ? t('estimating') : ''}</small>
        <div class="bar ${barClass}"><i style="width:${width}%"></i></div></div>`;
    }).join('')}</div><p class="hint">${t('estimatesImprove')}</p>`;
  }

  function basisText(basis) {
    return { label: t('bLabel'), ai: t('bAi'), estimate: t('bEstimate'), opened_rule: t('bOpened'), user: t('bUser'), unknown: t('bUnknown') }[basis] || basis;
  }
  function expiryPill(status) {
    if (status.daysToExpiry == null) return '<span class="pill">?</span>';
    const days = status.daysToExpiry;
    const cls = days <= 1 ? 'p-bad' : days <= 3 ? 'p-warn' : status.basis === 'estimate' || status.basis === 'ai' ? 'p-ai' : 'p-ok';
    return `<span class="pill ${cls}">${days < 0 ? t('pastDate') : days === 0 ? t('today') : t('days', days)}</span>`;
  }
  function fridgeRows() {
    return state.units.filter(ACTIVE).map((unit) => ({ unit, item: itemById(unit.itemId) }))
      .filter((row) => row.item && row.item.kind === 'fridge' && !row.item.archived)
      .map((row) => ({ ...row, status: HH.fridgeStatus(row.unit, catalogFor(row.item), today()) }))
      .sort((a, b) => (a.status.daysToExpiry ?? 999) - (b.status.daysToExpiry ?? 999));
  }
  function viewFridge() {
    const rows = fridgeRows();
    if (!rows.length) return `<div class="empty">${t('fridgeEmpty')}<br><button class="btn block" data-action="openAdd" data-kind="fridge">${t('addFridge')}</button></div>`;
    return rows.map(({ unit, item, status }) => `<div class="card">
      <div class="row" style="padding-top:0"><div class="grow"><b class="tap" data-action="openItem" data-id="${item.id}">${esc(itemName(item))}</b> <span class="hint" style="display:inline">${esc(fmtQty(unit.packSize * (unit.fractionLeft ?? 1), item.baseUnit))}${unit.fractionLeft != null ? t('leftWord') : ''}</span>
        <small>${basisText(status.basis)}${status.expiry ? ' · ' + shortDate(status.expiry) : ''}${unit.openedOn ? ' · ' + t('openedOn', shortDate(unit.openedOn)) : ''}</small></div>${expiryPill(status)}</div>
      <div class="btns">${unit.openedOn ? '' : `<button class="btn small ghost" data-action="fridgeUnit" data-op="open" data-id="${unit.id}">${t('opened')}</button>`}
        <button class="btn small ghost" data-action="fridgeUnit" data-op="half" data-id="${unit.id}">${t('halfLeft')}</button>
        <button class="btn small ghost" data-action="fridgeUnit" data-op="used" data-id="${unit.id}">${t('usedUp')}</button>
        <button class="btn small danger" data-action="fridgeUnit" data-op="discard" data-id="${unit.id}">${t('thrownAway')}</button></div></div>`).join('')
      + `<p class="hint">${t('fridgeNote')}</p>`;
  }

  // Shopping list
  const manualLabel = (entry) => (entry.itemId && itemById(entry.itemId) ? itemName(itemById(entry.itemId)) : entry.name);
  function listedItemIds() {
    const ids = new Set(currentPlan().buy.map((forecast) => forecast.itemId));
    state.shopping.manual.forEach((entry) => { if (entry.itemId && !entry.done) ids.add(entry.itemId); });
    return ids;
  }
  function viewList() {
    const plan = currentPlan();
    const tripKey = plan.tripOn || 'any';
    const ticked = state.shopping.ticked[tripKey] || {};
    const autoRows = plan.buy.map((forecast) => `<label class="row tap"><input type="checkbox" class="check" data-action="tick" data-key="${tripKey}" data-id="${forecast.itemId}" ${ticked[forecast.itemId] ? 'checked' : ''}>
      <span class="grow ${ticked[forecast.itemId] ? 'done-text' : ''}">${esc(forecast.name)}${forecast.item.preferredPackSize ? ` <small style="display:inline">· ${esc(fmtQty(forecast.item.preferredPackSize, forecast.item.baseUnit))}</small>` : ''}</span>
      <span class="pill p-warn">≈${t('days', Math.max(0, Math.floor(forecast.prediction.daysLeft)))}</span></label>`).join('');
    const manualRows = state.shopping.manual.map((entry) => `<div class="row"><input type="checkbox" class="check" data-action="tickManual" data-id="${entry.id}" ${entry.done ? 'checked' : ''}>
      <span class="grow ${entry.done ? 'done-text' : ''}">${esc(manualLabel(entry))}${entry.itemId ? '' : ` <span class="pill">${t('newTag')}</span>`}</span>
      <button class="x" data-action="removeManual" data-id="${entry.id}" aria-label="${t('close')}">✕</button></div>`).join('');
    return `<div class="card"><h3>${plan.tripOn ? t('forDate', shortDate(plan.tripOn)) : t('runningLowPredicted')}</h3>${autoRows || `<div class="hint">${t('nothingPredicted')}</div>`}</div>
      <div class="card"><h3>${t('alsoBuy')}</h3>${manualRows}
        <div style="display:flex;gap:8px;margin-top:8px"><input type="text" id="manualName" placeholder="${t('addItemPh')}" enterkeyhint="done" autocomplete="off"><button class="btn small" data-action="addManual">${t('addBtn')}</button></div>
        <div id="shopSuggest" style="margin-top:8px"></div></div>
      ${plan.buy.length || state.shopping.manual.length ? `<div class="btns"><button class="btn ghost" data-action="copyList">${t('copyList')}</button><button class="btn ghost" data-action="clearTicked">${t('clearTicked')}</button></div>` : ''}
      <p class="hint">${t('afterShopping')}</p>`;
  }
  function renderShopSuggest() {
    const box = $('#shopSuggest'); if (!box) return;
    const query = ($('#manualName')?.value || '').trim();
    const listed = listedItemIds();
    const candidates = itemCandidates().filter((candidate) => !listed.has(candidate.id));
    if (!query) {
      if (!candidates.length) { box.innerHTML = ''; return; }
      const forecastDays = new Map(fmcgForecasts().map((forecast) => [forecast.itemId, forecast.prediction?.daysLeft ?? 1e9]));
      const sorted = candidates.sort((a, b) => (forecastDays.get(a.id) ?? 2e9) - (forecastDays.get(b.id) ?? 2e9));
      const shown = shopShowAll ? sorted : sorted.slice(0, 10);
      box.innerHTML = `<div class="hint" style="margin-bottom:4px">${t('fromYourItems')}</div><div class="chips">${shown.map((candidate) =>
        `<button class="chip" data-action="shopPick" data-id="${candidate.id}">${esc(candidate.label)}</button>`).join('')}
        ${sorted.length > 10 ? `<button class="chip" data-action="shopToggleAll">${shopShowAll ? t('showLess') : t('showAll')}</button>` : ''}</div>`;
      return;
    }
    const itemMatches = HH.findSimilar(query, candidates, { min: 0.5, limit: 6 });
    const starterMatches = HH.findSimilar(query, starterCandidates(), { min: 0.6, limit: 3 });
    const exact = itemMatches.some((match) => match.score === 1) || starterMatches.some((match) => match.score === 1);
    box.innerHTML = `<div class="chips">${itemMatches.map((match) => `<button class="chip" data-action="shopPick" data-id="${match.id}">${esc(match.label)}</button>`).join('')}
      ${starterMatches.map((match) => `<button class="chip" data-action="shopNew" data-name="${esc(match.label)}">${esc(match.label)} <span class="hint" style="display:inline">${t('newTag')}</span></button>`).join('')}
      ${exact ? '' : `<button class="chip on" data-action="shopNew" data-name="${esc(query)}">${esc(t('addAsNew', query))}</button>`}</div>`;
  }

  function viewMore() {
    const settings = state.settings;
    const month = today().slice(0, 7);
    const wasted = state.units.filter((unit) => unit.status === 'discarded' && (unit.discardedOn || '').startsWith(month));
    const wastedValue = wasted.reduce((sum, unit) => sum + (unit.unitPrice || 0), 0);
    return `<div class="card"><h3>${t('language')}</h3><div class="seg"><button class="${lang() === 'th' ? 'on' : ''}" data-action="setLang" data-lang="th">ภาษาไทย</button><button class="${lang() === 'en' ? 'on' : ''}" data-action="setLang" data-lang="en">English</button></div></div>
    <div class="card"><h3>${t('household')}</h3>
      <label class="f">${t('name')}</label><input type="text" data-setting="householdName" value="${esc(settings.householdName)}">
      <label class="f">${t('people')}</label><input type="number" min="1" max="20" inputmode="numeric" data-setting="memberCount" value="${settings.memberCount}">
      <label class="f">${t('shoppingDays')}</label><div class="chips">${t('weekdays').map((label, index) => `<button class="chip ${settings.shoppingWeekdays.includes(index + 1) ? 'on' : ''}" data-action="toggleDay" data-day="${index + 1}">${label}</button>`).join('')}</div>
      <label class="f">${t('leadDays')}</label><select data-setting="leadDays">${[0, 1, 2, 3, 4, 5].map((days) => `<option value="${days}" ${settings.leadDays === days ? 'selected' : ''}>${days}</option>`).join('')}</select></div>
    <div class="card"><h3>${t('aiSection')}</h3>
      <label class="f">${t('apiKey')}</label><input type="password" id="apiKey" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${t('apiKeyPh')}" value="${esc(getKey())}">
      <label class="f">${t('model')}</label><input type="text" data-setting="model" autocapitalize="off" spellcheck="false" value="${esc(settings.model)}">
      <label class="f">${t('backupModel')}</label><input type="text" data-setting="fallbackModel" autocapitalize="off" spellcheck="false" value="${esc(settings.fallbackModel || '')}">
      <div class="btns"><button class="btn" data-action="saveKey">${t('saveSettings')}</button><button class="btn ghost" data-action="testKey" id="testKeyBtn">${t('testConnection')}</button></div>
      <div id="testResult" class="hint" style="margin-top:6px"></div></div>
    <div class="card"><h3>${t('yourData')}</h3>
      <div class="hint">${t('dataNote')}</div>
      <div class="btns"><button class="btn ghost" data-action="exportData">${t('exportBackup')}</button><label class="btn ghost" for="importFile">${t('importBackup')}</label></div>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
      <div class="row"><span>${t('storageProtection')}</span><span id="persistState" class="hint">${t('checking')}</span></div>
      <div class="row"><span>${t('thrownThisMonth')}</span><b>${t('itemsN', wasted.length)}${wastedValue ? ' · ' + baht(wastedValue) : ''}</b></div>
      <div class="row"><span>${t('receiptsScanned')}</span><b>${state.purchases.length}</b></div></div>
    <div class="card"><h3>${t('reset')}</h3><div id="resetArea"><button class="btn danger block" data-action="resetAsk">${t('deleteAll')}</button></div></div>
    <p class="hint" style="text-align:center">${t('version', APP_VERSION)}</p>`;
  }

  // ---------- sheets ----------
  let sheet = null;
  function openSheet(type, data, titleKey) { sheet = { type, data, titleKey }; $('#sheet').classList.remove('hidden'); renderSheet(); }
  function closeSheet() { sheet = null; $('#sheet').classList.add('hidden'); $('#sheetBody').innerHTML = ''; render(); }
  function renderSheet() {
    if (!sheet) return;
    $('#sheetTitle').textContent = sheet.type === 'item' ? itemName(itemById(sheet.data.itemId) || { name: '' }) : t(sheet.titleKey);
    $('#sheetBody').innerHTML = { add: sheetAdd, scan: sheetScan, confirm: sheetConfirm, item: sheetItem }[sheet.type]();
  }
  const unitOptions = (selected) => PACK_UNITS.map((unit) => `<option value="${unit}" ${selected === unit ? 'selected' : ''}>${unitLabel(unit)}</option>`).join('');

  // Add existing stock
  function newAddRow({ nameEn, nameTh, kind, existingItemId = null }) {
    const entry = state.catalog[catalogKey(nameEn || nameTh)];
    const unitGuess = entry ? (entry.baseUnit === 'ml' && entry.typicalPack >= 1000 ? 'l' : entry.baseUnit === 'g' && entry.typicalPack >= 1000 ? 'kg' : entry.baseUnit) : 'pcs';
    const packValue = entry?.typicalPack ? (unitGuess === 'l' || unitGuess === 'kg' ? entry.typicalPack / 1000 : entry.typicalPack) : null;
    return { nameEn, nameTh, kind: entry?.kind || kind, existingItemId, packValue, packUnit: unitGuess, count: 1, state: 'opened', expiry: '', opened: false };
  }
  const rowLabel = (row) => (lang() === 'th' ? row.nameTh || row.nameEn : row.nameEn || row.nameTh);
  function sheetAdd() {
    const data = sheet.data;
    const chosen = new Set(data.rows.map((row) => HH.matchKey(row.nameEn || row.nameTh)));
    const chips = STARTER.filter((entry) => entry[3] === data.kind).map(([name, nameTh]) =>
      `<button class="chip ${chosen.has(HH.matchKey(name)) ? 'on' : ''}" data-action="addChip" data-name="${esc(name)}">${esc(lang() === 'th' ? nameTh : name)}</button>`).join('');
    const suggestion = data.suggest ? `<div class="card warn" style="margin:0 0 10px"><b>${esc(t('didYouMean', data.suggest.label))}</b>
      <div class="btns"><button class="btn small" data-action="addSuggestUse">${t('use')}</button><button class="btn small ghost" data-action="addSuggestKeep">${esc(t('keepTyped', data.suggest.typed))}</button></div></div>` : '';
    const rows = data.rows.map((row, index) => `<div class="line-card">
      <div style="display:flex;justify-content:space-between;align-items:center"><b>${esc(rowLabel(row))}</b><button class="x" data-action="removeAddRow" data-index="${index}" aria-label="${t('close')}">✕</button></div>
      ${row.existingItemId ? `<div class="hint">${esc(t('alreadyTracked', rowLabel(row)))}</div>` : ''}
      <div class="grid3"><div><label class="f">${t('packSize')}</label><input type="number" inputmode="decimal" data-bind="rows.${index}.packValue" data-type="number" value="${row.packValue ?? ''}"></div>
        <div><label class="f">${t('unit')}</label><select data-bind="rows.${index}.packUnit">${unitOptions(row.packUnit)}</select></div>
        <div><label class="f">${t('howMany')}</label><input type="number" inputmode="numeric" min="1" data-bind="rows.${index}.count" data-type="number" value="${row.count}"></div></div>
      ${row.kind === 'fmcg' ? `<label class="f">${t('inUseIs')}</label><div class="seg">${[['unopened', 'unopened'], ['opened', 'mostlyFull'], ['half', 'aboutHalf'], ['low', 'runningLow']].map(([value, label]) =>
        `<button class="${row.state === value ? 'on' : ''}" data-action="addRowState" data-index="${index}" data-value="${value}">${t(label)}</button>`).join('')}</div>`
      : `<div class="grid2"><div><label class="f">${t('expiryOptional')}</label><input type="date" data-bind="rows.${index}.expiry" value="${esc(row.expiry)}"></div>
        <div><label class="f">${t('alreadyOpened')}</label><div class="seg"><button class="${row.opened ? '' : 'on'}" data-action="addRowOpened" data-index="${index}" data-value="0">${t('no')}</button><button class="${row.opened ? 'on' : ''}" data-action="addRowOpened" data-index="${index}" data-value="1">${t('yes')}</button></div></div></div>`}
    </div>`).join('');
    return `<div class="seg" style="margin-bottom:10px"><button class="${data.kind === 'fmcg' ? 'on' : ''}" data-action="addKind" data-kind="fmcg">${t('grocery')}</button><button class="${data.kind === 'fridge' ? 'on' : ''}" data-action="addKind" data-kind="fridge">${t('fridge')}</button></div>
      <div class="chips">${chips}</div>
      <div style="display:flex;gap:8px;margin:12px 0"><input type="text" id="addCustom" placeholder="${t('otherItemPh')}" autocomplete="off"><button class="btn small" data-action="addCustom">${t('addBtn')}</button></div>
      ${suggestion}
      ${rows || `<div class="hint">${t('tapAbove')}</div>`}
      ${data.rows.length ? `<button class="btn block" data-action="saveAdd">${t('saveN', data.rows.length)}</button>` : ''}
      ${!getKey() ? `<p class="hint">${t('keyTip')}</p>` : ''}`;
  }
  function addRowFor({ nameEn, nameTh, existingItemId = null }) {
    const rows = sheet.data.rows;
    const key = HH.matchKey(nameEn || nameTh);
    if (rows.some((row) => HH.matchKey(row.nameEn || row.nameTh) === key)) return;
    rows.push(newAddRow({ nameEn, nameTh, kind: sheet.data.kind, existingItemId }));
  }
  /** Typed name → exact item/starter match, a "did you mean" suggestion, or a new item. */
  function addTypedName(typed) {
    const exactItem = findExactItem([typed]);
    if (exactItem) { addRowFor({ nameEn: exactItem.nameEn, nameTh: exactItem.nameTh, existingItemId: exactItem.id }); return; }
    const starter = STARTER.find(([name, nameTh]) => HH.matchKey(name) === HH.matchKey(typed) || HH.matchKey(nameTh) === HH.matchKey(typed));
    if (starter) { addRowFor({ nameEn: starter[0], nameTh: starter[1] }); return; }
    const best = HH.findSimilar(typed, [...itemCandidates(), ...starterCandidates()], { min: SUGGEST_AT, limit: 1 })[0];
    if (best) { sheet.data.suggest = { typed, id: best.id, label: best.label }; return; }
    addRowFor(namesFromTyped(typed));
  }
  function saveAdd() {
    const created = [];
    for (const row of sheet.data.rows) {
      const { qty, base } = HH.toBase(row.packValue, row.packUnit);
      const item = row.existingItemId && itemById(row.existingItemId)
        ? itemById(row.existingItemId) : findOrCreateItem({ nameEn: row.nameEn, nameTh: row.nameTh, kind: row.kind, baseUnit: base, packSize: qty });
      addUnits(item, { count: row.count, packSize: base === item.baseUnit ? qty : null, state: row.kind === 'fmcg' ? row.state : 'unopened',
        expiresOn: row.expiry || null, expirySource: row.expiry ? 'label' : null, opened: row.opened });
      created.push(item);
    }
    save(); closeSheet(); toast(t('tSavedN', created.length));
    fetchMissingDefaults(created);
  }

  // Scan
  function sheetScan() {
    const data = sheet.data;
    return `<p class="hint" style="margin-top:0">${t('scanHint')}</p>
      <label class="pick" for="scanFiles">${t('takePhoto')}</label>
      <input type="file" id="scanFiles" accept="image/*" multiple hidden>
      <div class="thumbs">${data.previews.map((url) => `<img src="${url}" alt="">`).join('')}</div>
      <button class="btn block" data-action="readReceipt" ${data.files.length && !data.busy ? '' : 'disabled'}>${data.busy ? `<span class="spinner"></span> ${t('reading')}` : t('readReceipt')}</button>
      ${data.busy && data.statusText ? `<p class="hint" style="text-align:center">${esc(data.statusText)}</p>` : ''}
      ${data.error ? `<p class="err">${esc(data.error)}</p>` : ''}
      <button class="btn ghost block" data-action="manualPurchase">${t('enterManually')}</button>
      ${!getKey() ? `<p class="hint">${t('addKeyFirst')}</p>` : ''}`;
  }
  async function readReceipt() {
    const data = sheet.data;
    data.busy = true; data.error = null; data.statusText = null; renderSheet();
    try {
      const aliasHints = state.aliases.map((alias) => ({ raw: alias.raw, name: itemById(alias.itemId)?.nameEn || itemById(alias.itemId)?.name })).filter((hint) => hint.name);
      const result = await Gemini.parseReceipt({ key: getKey(), model: state.settings.model, fallbackModel: state.settings.fallbackModel,
        files: data.files, aliasHints, onStatus: (text) => { if (sheet && sheet.type === 'scan') { data.statusText = text; renderSheet(); } } });
      if (!sheet || sheet.type !== 'scan') return;
      openConfirm(result.receipt, result.usage);
    } catch (error) {
      if (!sheet || sheet.type !== 'scan') return;
      data.busy = false; data.error = String(error.message || error); renderSheet();
    }
  }
  const lineDefaultName = (line) => (lang() === 'th' ? line.nameTh || line.name : line.name || line.nameTh || '');
  function openConfirm(receipt, usage) {
    const lines = receipt.lines.map((line) => {
      const alias = HH.findAlias(line.raw, receipt.store, state.aliases);
      const aliasItem = alias ? itemById(alias.itemId) : null;
      const byName = aliasItem ? null : findExactItem([line.name, line.nameTh]);
      const target = aliasItem || byName;
      const remark = line.promo || (line.discount ? t('discountX', baht(line.discount)) : '');
      return { ...line, remark, target: target ? target.id : 'new', newName: lineDefaultName(line), remember: true,
        matched: aliasItem ? 'alias' : byName ? 'name' : null, packValue: line.packValue ?? (alias?.packSize ?? null) };
    });
    openSheet('confirm', { store: receipt.store || '', date: receipt.date || today(), total: receipt.total, notes: receipt.notes,
      isReceipt: receipt.isReceipt, usage, lines }, 'checkItems');
  }
  function lineSuggestion(line) {
    if (line.target !== 'new' || line.route === 'ignore' || line.suggestDismissed) return null;
    let best = null;
    for (const name of [line.newName, line.name, line.nameTh].filter(Boolean)) {
      const match = HH.findSimilar(name, itemCandidates(), { min: SUGGEST_AT, limit: 1 })[0];
      if (match && (!best || match.score > best.score)) best = match;
    }
    return best;
  }
  function sheetConfirm() {
    const data = sheet.data;
    const kept = data.lines.filter((line) => line.route !== 'ignore');
    const sum = data.lines.reduce((total, line) => total + (Number(line.lineTotal) || 0), 0);
    const totalNote = data.total != null ? (Math.abs(sum - data.total) <= 1 ? t('matchesReceipt', baht(data.total)) : t('linesVs', baht(sum), baht(data.total))) : t('linesTotal', baht(sum));
    const itemOptions = (line) => `<option value="new" ${line.target === 'new' ? 'selected' : ''}>${t('newItem')}</option>` + liveItems()
      .map((item) => `<option value="${item.id}" ${line.target === item.id ? 'selected' : ''}>${esc(itemName(item))}</option>`).join('');
    const cards = data.lines.map((line, index) => {
      const suggestion = lineSuggestion(line);
      return `<div class="line-card ${line.confidence !== 'high' ? 'low' : ''}">
      <div class="raw">${esc(line.raw || t('manual'))}</div>
      ${line.issue ? `<div class="hint" style="color:var(--warn)">⚠ ${esc(line.issue)}</div>` : ''}
      <label class="f">${t('item')} ${line.matched === 'alias' ? `<span class="pill p-ok">${t('remembered')}</span>` : ''}</label>
      <select data-bind="lines.${index}.target" data-rerender="1">${itemOptions(line)}</select>
      ${line.target === 'new' ? `<input type="text" style="margin-top:6px" data-bind="lines.${index}.newName" data-rerender="1" value="${esc(line.newName)}" class="${line.confidence === 'low' ? 'flag' : ''}">` : ''}
      ${suggestion ? `<div class="hint" style="margin-top:6px;color:var(--warn)">${esc(t('didYouMean', suggestion.label))}
        <button class="btn small" style="margin-left:6px" data-action="lineUseSuggestion" data-index="${index}" data-id="${suggestion.id}">${t('use')}</button>
        <button class="btn small ghost" data-action="lineDismissSuggestion" data-index="${index}">✕</button></div>` : ''}
      <div class="seg" style="margin-top:8px">${[['fmcg', 'grocery'], ['fridge', 'fridge'], ['ignore', 'ignore']].map(([value, label]) =>
        `<button class="${line.route === value ? 'on' : ''}" data-action="lineRoute" data-index="${index}" data-value="${value}">${t(label)}</button>`).join('')}</div>
      ${line.route === 'ignore' ? '' : `<div class="grid3"><div><label class="f">${t('packs')}</label><input type="number" inputmode="decimal" data-bind="lines.${index}.quantity" data-type="number" value="${line.quantity ?? 1}"></div>
        <div><label class="f">${t('packSize')}</label><input type="number" inputmode="decimal" data-bind="lines.${index}.packValue" data-type="number" value="${line.packValue ?? ''}" class="${line.packValue == null ? 'flag' : ''}"></div>
        <div><label class="f">${t('unit')}</label><select data-bind="lines.${index}.packUnit">${unitOptions(line.packUnit)}</select></div></div>
        <div class="grid2"><div><label class="f">${t('pricePaid')}</label><input type="number" inputmode="decimal" data-bind="lines.${index}.lineTotal" data-type="number" value="${line.lineTotal ?? ''}"></div>
        ${line.route === 'fridge' ? `<div><label class="f">${t('expiryBlank')}</label><input type="date" data-bind="lines.${index}.expiry" value="${esc(line.expiry || '')}"></div>` : '<div></div>'}</div>
        <label class="f">${t('promoNote')}</label><input type="text" data-bind="lines.${index}.remark" value="${esc(line.remark || '')}" placeholder="${t('promoPh')}">
        ${line.raw ? `<label class="hint" style="margin-top:8px;display:flex;gap:8px;align-items:center"><input type="checkbox" class="check" data-bind="lines.${index}.remember" data-type="bool" ${line.remember ? 'checked' : ''}> ${t('rememberName')}</label>` : ''}`}
    </div>`;
    }).join('');
    return `${!data.isReceipt ? `<p class="err">${t('maybeNotReceipt')}</p>` : ''}
      <div class="grid2"><div><label class="f">${t('store')}</label><input type="text" data-bind="store" value="${esc(data.store)}"></div>
      <div><label class="f">${t('date')}</label><input type="date" data-bind="date" value="${esc(data.date)}"></div></div>
      <p class="hint">${t('linesN', data.lines.length)} · ${totalNote}${data.usage ? ` · ${esc(data.usage.model || '')} · ${t('tokens', data.usage.input + data.usage.output)}` : ''}</p>
      ${data.notes ? `<p class="hint" style="color:var(--warn)">${esc(data.notes)}</p>` : ''}
      ${cards}
      <button class="btn ghost block" data-action="addLine">${t('addLine')}</button>
      <button class="btn block" data-action="saveConfirm">${t('saveToStock', kept.length)}</button>`;
  }
  function namesForNewLine(line) {
    const typed = String(line.newName || '').trim();
    if (typed === line.name || typed === line.nameTh) return { nameEn: line.name || null, nameTh: line.nameTh || null };
    return namesFromTyped(typed);
  }
  function saveConfirm() {
    const data = sheet.data;
    const purchaseId = uid();
    const touched = [];
    for (const line of data.lines) {
      if (line.route === 'ignore') continue;
      const { qty, base } = HH.toBase(line.packValue, line.packUnit);
      let item = line.target !== 'new' ? itemById(line.target) : null;
      if (!item) item = findOrCreateItem({ ...namesForNewLine(line), kind: line.route, baseUnit: base, packSize: qty, category: line.category });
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
      if (line.lineTotal != null && Number(line.lineTotal) > 0) {
        state.prices.push({ id: uid(), itemId: item.id, purchaseId, date: data.date, store: (data.store || '').trim(), packSize,
          packs: count, totalPaid: Number(line.lineTotal), unitPrice, remark: (line.remark || '').trim(), source: 'receipt' });
      }
      state.shopping.manual.forEach((entry) => { if (entry.itemId === item.id) entry.done = true; });   // bought → ticked
      touched.push(item);
    }
    state.purchases.push({ id: purchaseId, store: data.store, date: data.date, total: data.total, usage: data.usage || null,
      lines: data.lines.map((line) => ({ raw: line.raw, name: line.newName || line.name, route: line.route, quantity: line.quantity, packValue: line.packValue, packUnit: line.packUnit, lineTotal: line.lineTotal, remark: line.remark || '' })) });
    save(); closeSheet(); toast(t('tAddedStock', touched.length));
    fetchMissingDefaults(touched);
  }

  // Price history (per item): compare per litre / kg / piece so different pack sizes are fair
  const perUnitLabel = (base) => ({ ml: unitLabel('l'), g: unitLabel('kg'), pcs: unitLabel('pcs') }[base]);
  const perUnitValue = (pricePerBase, base) => pricePerBase * (base === 'pcs' ? 1 : 1000);
  const perUnitText = (pricePerBase, base) => {
    const value = perUnitValue(pricePerBase, base);
    return `฿${value.toLocaleString('en-US', { maximumFractionDigits: value < 10 ? 2 : 0, minimumFractionDigits: value < 10 ? 2 : 0 })}${t('perUnit', perUnitLabel(base))}`;
  };
  function changeBadge(change) {
    if (change == null) return `<span class="chg flat">${t('firstPurchase')}</span>`;
    const pct = Math.round(Math.abs(change) * 100);
    if (pct < 1) return `<span class="chg flat">= ${t('samePrice')}</span>`;
    return change > 0 ? `<span class="chg up">▲ ${pct}%</span>` : `<span class="chg down">▼ ${pct}%</span>`;
  }
  const knownStores = () => [...new Set(state.prices.map((entry) => entry.store).filter(Boolean))].sort();
  function priceCard(item) {
    const history = HH.priceHistory(state.prices.filter((entry) => entry.itemId === item.id));
    const form = sheet.data.priceForm;
    const summary = history.cheapest ? `<div class="hint" style="margin-bottom:4px">${esc(t('cheapestAt', perUnitText(history.cheapest.pricePerUnit, item.baseUnit), history.cheapest.store || t('unknownStore'), shortDate(history.cheapest.date)))}
        · ${esc(t('averagePrice', perUnitText(history.average, item.baseUnit)))}
        ${history.latestVsAverage != null && Math.abs(history.latestVsAverage) >= 0.01 && history.rows.filter((row) => row.pricePerUnit != null).length > 1
          ? `<br><b style="color:${history.latestVsAverage > 0 ? 'var(--bad)' : 'var(--accent)'}">${esc(t('latestVsAvg', Math.round(Math.abs(history.latestVsAverage) * 100) + '%', history.latestVsAverage > 0 ? t('pricier') : t('cheaper')))}</b>` : ''}</div>` : '';
    const rows = history.rows.map((row) => `<div class="row">
        <div class="grow">${esc(row.store || t('unknownStore'))} <span class="hint" style="display:inline">· ${shortDate(row.date)}</span>
          <small>${row.packs > 1 ? `${row.packs} × ` : ''}${esc(fmtQty(row.packSize, item.baseUnit))} · ${baht(row.totalPaid)}${row.pricePerUnit != null ? ' · ' + esc(perUnitText(row.pricePerUnit, item.baseUnit)) : ''}</small>
          ${row.remark ? `<span class="remark">🏷 ${esc(row.remark)}</span>` : ''}</div>
        <div style="text-align:right">${row.pricePerUnit != null ? changeBadge(row.change) : ''}<br><button class="x" style="width:28px;height:28px;font-size:13px;margin-top:4px" data-action="deletePrice" data-id="${row.id}" aria-label="✕">✕</button></div></div>`).join('');
    const formHtml = form ? `<div class="line-card" style="margin-top:8px">
        <label class="f">${t('storeLabel')}</label><input type="text" list="storeList" data-bind="priceForm.store" value="${esc(form.store)}" placeholder="${t('storePh')}">
        <datalist id="storeList">${knownStores().map((store) => `<option value="${esc(store)}">`).join('')}</datalist>
        <div class="grid3"><div><label class="f">${t('pricePaid')}</label><input type="number" inputmode="decimal" data-bind="priceForm.total" data-type="number" value="${form.total ?? ''}"></div>
          <div><label class="f">${t('packsBought')}</label><input type="number" inputmode="numeric" min="1" data-bind="priceForm.packs" data-type="number" value="${form.packs}"></div>
          <div><label class="f">${t('packSize')} (${unitLabel(item.baseUnit)})</label><input type="number" inputmode="decimal" data-bind="priceForm.packSize" data-type="number" value="${form.packSize ?? ''}"></div></div>
        <div class="grid2"><div><label class="f">${t('date')}</label><input type="date" data-bind="priceForm.date" value="${esc(form.date)}"></div><div></div></div>
        <label class="f">${t('promoNote')}</label><input type="text" data-bind="priceForm.remark" value="${esc(form.remark)}" placeholder="${t('promoPh')}">
        <label class="hint" style="margin-top:8px;display:flex;gap:8px;align-items:center"><input type="checkbox" class="check" data-bind="priceForm.addStock" data-type="bool" ${form.addStock ? 'checked' : ''}> ${t('alsoAddStock')}</label>
        <div class="btns"><button class="btn ghost" data-action="togglePriceForm">${t('cancel')}</button><button class="btn" data-action="savePrice">${t('savePrice')}</button></div></div>`
      : `<button class="btn small ghost block" data-action="togglePriceForm">${t('addPrice')}</button>`;
    return `<div class="card" style="margin-top:12px"><h3>${t('priceHistory')}</h3>${summary}${rows || `<div class="hint">${t('noPrices')}</div>`}${formHtml}</div>`;
  }

  // Item detail
  function sheetItem() {
    const item = itemById(sheet.data.itemId);
    if (!item) return '';
    const units = unitsOf(item.id);
    const active = units.filter(ACTIVE);
    const entry = catalogFor(item);
    const prediction = item.kind === 'fmcg' ? predictionFor(item) : null;
    const hasOpen = active.some((unit) => unit.status === 'opened' || unit.status === 'low');
    const hasOpened = active.some((unit) => unit.status === 'opened');
    const hasSpare = active.some((unit) => unit.status === 'unopened');
    const finished = units.filter((unit) => unit.status === 'finished' && unit.finishedOn).sort((a, b) => (a.finishedOn < b.finishedOn ? 1 : -1));
    const twin = item.possibleDuplicateOf ? itemById(item.possibleDuplicateOf) : null;
    const otherNames = [...new Map([otherName(item), ...(item.altNames || [])].filter(Boolean)
      .map((name) => [HH.matchKey(name), name])).entries()].filter(([key]) => key !== HH.matchKey(itemName(item))).map(([, name]) => name);
    const dupBanner = twin ? `<div class="card warn"><b>${esc(t('possibleDup', itemName(item), itemName(twin)))}</b>
      <button class="btn small block" data-action="mergeInto" data-to="${twin.id}">${esc(t('mergeIntoX', itemName(twin)))}</button></div>` : '';
    const predictionBlock = item.kind !== 'fmcg' ? '' : prediction ? `<div class="card"><div class="hint">${t('predictedRunOut')}</div>
        <div class="big">${shortDate(prediction.runOutOn)}</div><div class="hint">${t('rangeLeft', shortDate(prediction.runOutEarliest), shortDate(prediction.runOutLatest), Math.max(0, Math.floor(prediction.daysLeft)))}</div>
        <div class="reason">${esc(reasonText(prediction, item))}</div></div>`
      : `<div class="card"><div class="hint">${t('noEstimateYet')}</div><div class="reason">${item.defaultsStatus === 'pending' ? t('askingGemini')
        : item.defaultsStatus === 'failed' ? esc(t('aiFailed', item.defaultsError || '')) : getKey() ? t('markFinishedHint') : t('addKeyOrFinish')}</div>
        ${getKey() && item.defaultsStatus !== 'pending' ? `<button class="btn small ghost block" data-action="refetchDefaults">${t('askAi')}</button>` : ''}</div>`;
    const actions = item.kind === 'fmcg' ? `<div class="btns">
        ${hasOpened ? `<button class="btn ghost" data-action="itemOp" data-op="low">${t('runningLow')}</button>` : ''}
        ${hasOpen ? `<button class="btn" style="background:var(--bad);border-color:var(--bad)" data-action="itemOp" data-op="finish">${t('finished')}${hasSpare ? t('openNext') : ''}</button>` : ''}
        ${!hasOpen && hasSpare ? `<button class="btn" data-action="itemOp" data-op="open">${t('openNew')}</button>` : ''}
        <button class="btn ghost" data-action="itemOp" data-op="addPack">${t('plusPack')}</button></div>` : '';
    const mergeTargets = liveItems().filter((other) => other.id !== item.id);
    return `<div class="hint" style="margin:-4px 0 10px">${esc(stockSummary(item))}${item.preferredPackSize ? ' · ' + esc(fmtQty(item.preferredPackSize, item.baseUnit)) : ''}
        ${otherNames.length ? `<br>${t('alsoKnownAs')}: ${esc(otherNames.join(', '))}` : ''}</div>
      ${dupBanner}${predictionBlock}${actions}
      ${priceCard(item)}
      ${item.kind === 'fmcg' ? `<div class="card" style="margin-top:12px"><h3>${t('settings')}</h3>
        <label class="f">${t('usageOverride', unitLabel(item.baseUnit))}</label>
        <input type="number" inputmode="decimal" id="overrideInput" value="${item.overridePerDay ?? ''}" placeholder="${prediction ? (+prediction.usagePerDay.toFixed(2)) : ''}">
        <label class="f">${t('usualPack', unitLabel(item.baseUnit))}</label><input type="number" inputmode="decimal" id="packInput" value="${item.preferredPackSize ?? ''}">
        <button class="btn small ghost block" data-action="saveItemSettings">${t('save')}</button></div>` : ''}
      ${entry ? `<div class="card"><h3>${t('typicalValues')} ${entry.source === 'ai' ? `<span class="pill p-ai">${t('aiTag')}</span>` : `<span class="pill">${t('starterTag')}</span>`}</h3>
        <div class="hint">${entry.perPersonPerDay != null ? esc(t('perPersonDay', fmtQty(entry.perPersonPerDay, entry.baseUnit))) : ''}${entry.shelfLifeUnopenedDays != null ? t('keepsUnopened', entry.shelfLifeUnopenedDays) : ''}${entry.shelfLifeOpenedDays != null ? t('afterOpening', entry.shelfLifeOpenedDays) : ''}${esc(entry.assumptions || '')}</div>
        ${item.defaultsNote ? `<div class="hint" style="color:var(--warn)">${esc(item.defaultsNote)}</div>` : ''}</div>` : ''}
      <div class="card"><h3>${t('history')}</h3>${finished.length ? finished.slice(0, 8).map((unit) => `<div class="row"><span>${t('finishedOn', shortDate(unit.finishedOn))}<small>${t('lasted', Math.max(1, HH.daysBetween(unit.openedOn || unit.acquiredOn, unit.finishedOn)))}</small></span><span class="hint">${esc(fmtQty(unit.packSize, item.baseUnit))}</span></div>`).join('') : `<div class="hint">${t('noHistory')}</div>`}</div>
      ${mergeTargets.length ? `<div class="card"><h3>${t('mergeInto')}</h3><div style="display:flex;gap:8px"><select id="mergeTarget"><option value="">${t('mergeChoose')}</option>${mergeTargets.map((other) => `<option value="${other.id}">${esc(itemName(other))}</option>`).join('')}</select>
        <button class="btn small" data-action="mergeSelected">${t('mergeBtn')}</button></div></div>` : ''}
      <button class="btn danger block" data-action="archiveItem">${t('stopTracking')}</button>`;
  }

  // ---------- events ----------
  function doMerge(toId) {
    const from = itemById(sheet.data.itemId), to = itemById(toId);
    if (!from || !to) return;
    const fromLabel = itemName(from), toLabel = itemName(to);
    mergeItems(from.id, to.id); save();
    sheet.data.itemId = to.id; renderSheet(); toast(t('tMerged', fromLabel, toLabel));
  }
  function addManualEntry({ itemId = null, name }) {
    if (itemId && state.shopping.manual.some((entry) => entry.itemId === itemId && !entry.done)) { toast(t('alreadyInList')); return; }
    state.shopping.manual.push({ id: uid(), itemId, name, done: false });
    save(); render(); $('#manualName')?.focus();
  }
  const actions = {
    setLang: (el) => { state.settings.lang = el.dataset.lang; I18N.setLang(el.dataset.lang); save(); render(); if (sheet) renderSheet(); },
    tab: (el) => { tab = el.dataset.tab; render(); window.scrollTo(0, 0); },
    openSettingsTab: () => { tab = 'more'; render(); },
    closeSheet,
    openAdd: (el) => openSheet('add', { kind: el.dataset.kind || 'fmcg', rows: [], suggest: null }, 'addTitle'),
    addKind: (el) => { sheet.data.kind = el.dataset.kind; renderSheet(); },
    addChip: (el) => {
      const rows = sheet.data.rows, name = el.dataset.name;
      const index = rows.findIndex((row) => HH.matchKey(row.nameEn || row.nameTh) === HH.matchKey(name));
      if (index >= 0) { rows.splice(index, 1); renderSheet(); return; }
      const starter = STARTER.find(([english]) => english === name);
      const existing = findExactItem([starter[0], starter[1]]);
      addRowFor({ nameEn: starter[0], nameTh: starter[1], existingItemId: existing ? existing.id : null });
      renderSheet();
    },
    addCustom: () => { const typed = $('#addCustom').value.trim(); if (!typed) return; sheet.data.suggest = null; addTypedName(typed); renderSheet(); },
    addSuggestUse: () => {
      const suggestion = sheet.data.suggest; sheet.data.suggest = null;
      if (suggestion.id.startsWith('cat:')) {
        const starter = STARTER.find(([name]) => 'cat:' + catalogKey(name) === suggestion.id);
        addRowFor({ nameEn: starter[0], nameTh: starter[1] });
      } else {
        const item = itemById(suggestion.id);
        addRowFor({ nameEn: item.nameEn, nameTh: item.nameTh, existingItemId: item.id });
      }
      renderSheet();
    },
    addSuggestKeep: () => { const typed = sheet.data.suggest.typed; sheet.data.suggest = null; addRowFor(namesFromTyped(typed)); renderSheet(); },
    removeAddRow: (el) => { sheet.data.rows.splice(Number(el.dataset.index), 1); renderSheet(); },
    addRowState: (el) => { sheet.data.rows[Number(el.dataset.index)].state = el.dataset.value; renderSheet(); },
    addRowOpened: (el) => { sheet.data.rows[Number(el.dataset.index)].opened = el.dataset.value === '1'; renderSheet(); },
    saveAdd,
    openScan: () => openSheet('scan', { files: [], previews: [], busy: false, error: null }, 'scanTitle'),
    readReceipt,
    manualPurchase: () => openConfirm({ store: '', date: today(), total: null, notes: null, isReceipt: true,
      lines: [{ raw: '', name: '', nameTh: null, route: 'fmcg', quantity: 1, packValue: null, packUnit: 'pcs', lineTotal: null, confidence: 'high', issue: null }] }, null),
    lineRoute: (el) => { sheet.data.lines[Number(el.dataset.index)].route = el.dataset.value; renderSheet(); },
    lineUseSuggestion: (el) => { sheet.data.lines[Number(el.dataset.index)].target = el.dataset.id; renderSheet(); },
    lineDismissSuggestion: (el) => { sheet.data.lines[Number(el.dataset.index)].suggestDismissed = true; renderSheet(); },
    addLine: () => { sheet.data.lines.push({ raw: '', name: '', nameTh: null, newName: '', target: 'new', route: 'fmcg', quantity: 1, packValue: null, packUnit: 'pcs', lineTotal: null, confidence: 'high', remember: false }); renderSheet(); },
    saveConfirm: () => {
      const missing = sheet.data.lines.find((line) => line.route !== 'ignore' && line.target === 'new' && !String(line.newName || '').trim());
      if (missing) { toast(t('nameAllNew')); return; }
      saveConfirm();
    },
    openItem: (el) => { const item = itemById(el.dataset.id); if (item) openSheet('item', { itemId: item.id }, null); },
    itemOp: (el) => {
      const item = itemById(sheet.data.itemId); const op = el.dataset.op;
      const active = unitsOf(item.id).filter(ACTIVE);
      if (op === 'finish') { finishCurrent(item); toast(t('tFinished')); }
      if (op === 'low') { const unit = active.find((candidate) => candidate.status === 'opened'); if (unit) { unit.status = 'low'; unit.lowOn = today(); } toast(t('tLow')); }
      if (op === 'open') { ensureOneOpen(item); toast(t('tOpened')); }
      if (op === 'addPack') { addUnits(item, { count: 1, packSize: item.preferredPackSize }); ensureOneOpen(item); toast(t('tAddedPack')); }
      save(); renderSheet();
    },
    saveItemSettings: () => {
      const item = itemById(sheet.data.itemId);
      const override = parseFloat($('#overrideInput').value); const pack = parseFloat($('#packInput').value);
      item.overridePerDay = Number.isFinite(override) && override > 0 ? override : null;
      item.preferredPackSize = Number.isFinite(pack) && pack > 0 ? pack : item.preferredPackSize;
      save(); renderSheet(); toast(t('tSaved'));
    },
    refetchDefaults: () => { const item = itemById(sheet.data.itemId); delete state.catalog[item.catalogKey]; fetchDefaults(item); renderSheet(); },
    togglePriceForm: () => {
      const item = itemById(sheet.data.itemId);
      const lastStore = state.prices.filter((entry) => entry.itemId === item.id).sort((a, b) => (a.date < b.date ? 1 : -1))[0]?.store || '';
      sheet.data.priceForm = sheet.data.priceForm ? null
        : { store: lastStore, total: null, packs: 1, packSize: item.preferredPackSize, date: today(), remark: '', addStock: true };
      renderSheet();
    },
    savePrice: () => {
      const item = itemById(sheet.data.itemId), form = sheet.data.priceForm;
      if (!(Number(form.total) > 0)) { toast(t('enterPrice')); return; }
      const packs = Math.max(1, Math.round(Number(form.packs) || 1));
      const packSize = Number(form.packSize) > 0 ? Number(form.packSize) : item.preferredPackSize || 1;
      const purchaseId = uid();
      state.prices.push({ id: uid(), itemId: item.id, purchaseId, date: form.date || today(), store: (form.store || '').trim(), packSize, packs,
        totalPaid: Number(form.total), unitPrice: Number(form.total) / packs, remark: (form.remark || '').trim(), source: 'manual' });
      if (form.addStock) { addUnits(item, { count: packs, packSize, acquiredOn: form.date || today(), unitPrice: Number(form.total) / packs, purchaseId }); ensureOneOpen(item); }
      sheet.data.priceForm = null; save(); renderSheet(); toast(t('tPriceSaved'));
    },
    deletePrice: (el) => { state.prices = state.prices.filter((entry) => entry.id !== el.dataset.id); save(); renderSheet(); toast(t('tPriceRemoved')); },
    mergeInto: (el) => doMerge(el.dataset.to),
    mergeSelected: () => { const toId = $('#mergeTarget').value; if (toId) doMerge(toId); },
    archiveItem: () => { const item = itemById(sheet.data.itemId); item.archived = true; save(); closeSheet(); toast(t('tStopped', itemName(item))); },
    fridgeUnit: (el) => {
      const unit = state.units.find((candidate) => candidate.id === el.dataset.id); if (!unit) return;
      const op = el.dataset.op;
      if (op === 'open') { unit.status = 'opened'; unit.openedOn = today(); }
      if (op === 'half') { unit.fractionLeft = Math.round(((unit.fractionLeft ?? 1) / 2) * 100) / 100; if (!unit.openedOn) { unit.openedOn = today(); unit.status = 'opened'; } }
      if (op === 'used') { unit.status = 'finished'; unit.finishedOn = today(); }
      if (op === 'discard') { unit.status = 'discarded'; unit.discardedOn = today(); }
      save(); render(); toast(op === 'discard' ? t('tThrown') : t('tUpdated'));
    },
    tick: (el) => {
      const key = el.dataset.key; state.shopping.ticked = { [key]: { ...(state.shopping.ticked[key] || {}), [el.dataset.id]: el.checked } };
      save(); render();
    },
    tickManual: (el) => { const entry = state.shopping.manual.find((candidate) => candidate.id === el.dataset.id); if (entry) entry.done = el.checked; save(); render(); },
    removeManual: (el) => { state.shopping.manual = state.shopping.manual.filter((entry) => entry.id !== el.dataset.id); save(); render(); },
    addManual: () => {
      const typed = ($('#manualName')?.value || '').trim(); if (!typed) return;
      const exact = findExactItem([typed]);
      addManualEntry(exact ? { itemId: exact.id, name: itemName(exact) } : { name: typed });
    },
    shopPick: (el) => { const item = itemById(el.dataset.id); if (item) addManualEntry({ itemId: item.id, name: itemName(item) }); },
    shopNew: (el) => addManualEntry({ name: el.dataset.name }),
    shopToggleAll: () => { shopShowAll = !shopShowAll; renderShopSuggest(); },
    clearTicked: () => { state.shopping.manual = state.shopping.manual.filter((entry) => !entry.done); state.shopping.ticked = {}; save(); render(); },
    copyList: async () => {
      const plan = currentPlan();
      const text = [...plan.buy.map((forecast) => `- ${forecast.name}`), ...state.shopping.manual.filter((entry) => !entry.done).map((entry) => `- ${manualLabel(entry)}`)].join('\n');
      try { await navigator.clipboard.writeText(text); toast(t('tCopied')); } catch (_) { toast(t('tNoCopy')); }
    },
    calendar: () => {
      const plan = currentPlan(); if (!plan.tripOn) return;
      const names = plan.buy.map((forecast) => forecast.name);
      const ics = HH.buildICS({ uid: `trip-${plan.tripOn}@household`, title: t('calendarTitle', names.length),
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
    saveKey: () => { setKey($('#apiKey').value); state.settings.setupDone = true; save(); toast(t('tSettings')); render(); },
    testKey: async () => {
      setKey($('#apiKey').value); const button = $('#testKeyBtn'); const result = $('#testResult');
      button.disabled = true; button.innerHTML = `<span class="spinner"></span> ${t('testing')}`; result.textContent = '';
      try {
        const check = await Gemini.diagnose({ key: getKey(), model: state.settings.model, fallbackModel: state.settings.fallbackModel });
        result.style.color = check.ok ? 'var(--accent)' : check.busy ? 'var(--warn)' : 'var(--bad)';
        result.style.whiteSpace = 'pre-wrap';
        result.innerHTML = `<div id="diagText">${esc(check.lines.join('\n'))}</div>`;
        if (check.suggestedModel) {
          result.insertAdjacentHTML('beforeend', `<button class="btn small block" data-action="useModel" data-model="${esc(check.suggestedModel)}">${esc(t('useModel', check.suggestedModel))}</button>`);
        }
        result.insertAdjacentHTML('beforeend', `<button class="btn small ghost block" data-action="copyDiagnostics">${t('copyDetails')}</button>`);
        if (check.ok) { state.settings.setupDone = true; save(); }
      } catch (error) { result.style.color = 'var(--bad)'; result.textContent = String(error.message || error); }
      button.disabled = false; button.textContent = t('testConnection');
    },
    useModel: (el) => { state.settings.model = el.dataset.model; save(); render(); toast(t('tModelSet', el.dataset.model)); },
    copyDiagnostics: async () => {
      const text = ($('#diagText')?.innerText || '').trim();
      try { await navigator.clipboard.writeText(text); toast(t('tDiagCopied')); } catch (_) { toast(t('tDiagNoCopy')); }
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
    resetAsk: () => { $('#resetArea').innerHTML = `<p class="err">${t('resetWarn')}</p><div class="btns"><button class="btn ghost" data-action="tab" data-tab="more">${t('cancel')}</button><button class="btn danger" data-action="resetConfirm">${t('deleteEverything')}</button></div>`; },
    resetConfirm: () => { const keepLang = state.settings.lang; state = defaultState(); state.settings.lang = keepLang; save(); toast(t('tDeleted')); tab = 'home'; render(); },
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
    if (input.id === 'manualName' && event.type === 'input') renderShopSuggest();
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
        state = migrate({ ...defaultState(), ...imported, prices: imported.prices, settings: { ...defaultState().settings, ...imported.settings } });
        I18N.setLang(state.settings.lang || 'en'); save(); render(); toast(t('tImported', state.items.length));
      }).catch((error) => toast(t('tImportFailed', error.message)));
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
      if (!navigator.storage || !navigator.storage.persisted) { box.textContent = t('notAvailable'); return; }
      let persisted = await navigator.storage.persisted();
      if (!persisted && navigator.storage.persist) persisted = await navigator.storage.persist();
      box.textContent = persisted ? t('protected') : t('notGuaranteed');
    } catch (_) { box.textContent = t('unknown'); }
  }
  new MutationObserver(() => { if ($('#persistState')?.textContent === t('checking')) showPersistence(); }).observe($('#view'), { childList: true });

  render();
  window.__app = { get state() { return state; }, render };   // for debugging in the console
}
