/* Household tracker — pure logic (no DOM, no storage). Ported from backend/app/*.py.
   Dates are ISO strings 'YYYY-MM-DD'. Quantities are in a base unit: 'ml', 'g' or 'pcs'.
   Works in the browser (window.HH) and in Node (module.exports) for tests. */
(function (root) {
  'use strict';

  // ---------- dates ----------
  const DAY_MS = 86400000;
  const toUTC = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const fromUTC = (ms) => new Date(ms).toISOString().slice(0, 10);
  const addDays = (iso, days) => fromUTC(toUTC(iso) + Math.floor(days) * DAY_MS);
  const daysBetween = (fromIso, toIso) => Math.round((toUTC(toIso) - toUTC(fromIso)) / DAY_MS);
  const isoWeekday = (iso) => { const day = new Date(toUTC(iso)).getUTCDay(); return day === 0 ? 7 : day; }; // 1=Mon..7=Sun
  const todayISO = (now = new Date()) =>
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const minDate = (a, b) => (a <= b ? a : b);

  // ---------- units ----------
  const UNIT_FACTORS = { ml: ['ml', 1], l: ['ml', 1000], g: ['g', 1], kg: ['g', 1000], pcs: ['pcs', 1], roll: ['pcs', 1], sheet: ['pcs', 1] };
  function toBase(value, unit) {
    if (value == null || unit == null || !(String(unit).toLowerCase() in UNIT_FACTORS)) return { qty: null, base: null };
    const [base, factor] = UNIT_FACTORS[String(unit).toLowerCase()];
    return { qty: Number(value) * factor, base };
  }
  function formatQty(value, base) {
    if (base === 'ml' && value >= 1000) return `${+(value / 1000).toFixed(1)} L`;
    if (base === 'g' && value >= 1000) return `${+(value / 1000).toFixed(1)} kg`;
    if (base === 'pcs') return `${+value.toFixed(value < 10 ? 1 : 0)} pcs`;
    return `${Math.round(value)} ${base}`;
  }

  // ---------- aliases ----------
  const normalizeRaw = (raw) => String(raw || '').replace(/\s+/g, ' ').trim().toLowerCase();
  function findAlias(raw, store, aliases) {
    const key = normalizeRaw(raw);
    const storeKey = String(store || '').trim().toLowerCase();
    let anyStore = null;
    for (const alias of aliases || []) {
      if (alias.raw !== key) continue;
      if (storeKey && String(alias.store || '').toLowerCase() === storeKey) return alias;
      if (!alias.store) anyStore = alias;
    }
    return anyStore;
  }

  // ---------- prediction ----------
  const LOW_FRACTION = 0.15, EWMA_ALPHA = 0.5;
  const U_OVERRIDE = 0.15, U_ONE = 0.25, U_DEFAULT = 0.35, U_MIN = 0.10, U_MAX = 0.40;

  const MIN_CYCLE_DAYS = 3;   // shorter cycles are usually a mis-tap or a same-day correction, not real usage
  function observedRates(units) {
    return units
      .filter((unit) => unit.status === 'finished' && unit.finishedOn
        && daysBetween(unit.openedOn || unit.acquiredOn, unit.finishedOn) >= MIN_CYCLE_DAYS)
      .sort((a, b) => (a.finishedOn < b.finishedOn ? -1 : 1))
      .map((unit) => {
        const startedOn = unit.openedOn || unit.acquiredOn;
        const used = unit.packSize * (unit.startFraction ?? 1);
        return used / Math.max(daysBetween(startedOn, unit.finishedOn), 1);
      });
  }

  const ewma = (values) => values.slice(1).reduce((smoothed, value) => EWMA_ALPHA * value + (1 - EWMA_ALPHA) * smoothed, values[0]);

  function estimateUsage({ units, memberCount = 1, defaultPerPersonPerDay = null, overridePerDay = null }) {
    const rates = observedRates(units);
    const defaultRate = defaultPerPersonPerDay ? defaultPerPersonPerDay * memberCount : null;
    if (overridePerDay) return { usagePerDay: overridePerDay, source: 'override', uncertainty: U_OVERRIDE, cycles: rates.length };
    if (rates.length >= 2) {
      const recent = rates.slice(-5);
      const mean = recent.reduce((s, v) => s + v, 0) / recent.length;
      const sd = Math.sqrt(recent.reduce((s, v) => s + (v - mean) ** 2, 0) / recent.length);
      return { usagePerDay: ewma(recent), source: 'household', uncertainty: Math.min(Math.max(sd / mean, U_MIN), U_MAX), cycles: rates.length };
    }
    if (rates.length === 1) {
      return { usagePerDay: defaultRate ? (rates[0] + defaultRate) / 2 : rates[0], source: 'blended', uncertainty: U_ONE, cycles: 1 };
    }
    if (defaultRate) return { usagePerDay: defaultRate, source: 'ai_default', uncertainty: U_DEFAULT, cycles: 0 };
    return null;
  }

  function remainingQty(units, usagePerDay, today) {
    let remaining = 0, openTotal = 0, earliestOpen = null;
    for (const unit of units) {
      if (unit.status === 'finished' || unit.status === 'discarded') continue;
      if (unit.fractionLeft != null) remaining += unit.packSize * unit.fractionLeft;
      else if (unit.status === 'unopened') remaining += unit.packSize;
      else if (unit.status === 'low') {
        remaining += Math.max(unit.packSize * LOW_FRACTION - usagePerDay * daysBetween(unit.lowOn || today, today), 0);
      } else {
        openTotal += unit.packSize * (unit.startFraction ?? 1);
        const openedOn = unit.openedOn || unit.acquiredOn;
        earliestOpen = earliestOpen ? minDate(earliestOpen, openedOn) : openedOn;
      }
    }
    if (openTotal) remaining += Math.max(openTotal - usagePerDay * daysBetween(earliestOpen, today), 0);
    return remaining;
  }

  const SOURCE_TEXT = {
    household: (u) => `your last ${u.cycles} packs`,
    blended: () => 'your first finished pack, blended with a typical rate',
    ai_default: (u, members) => `a typical rate for ${members} ${members === 1 ? 'person' : 'people'} (AI estimate)`,
    override: () => 'the rate you set',
  };

  function predict({ units, baseUnit, memberCount = 1, defaultPerPersonPerDay = null, overridePerDay = null }, today) {
    const usage = estimateUsage({ units, memberCount, defaultPerPersonPerDay, overridePerDay });
    if (!usage || usage.usagePerDay <= 0) return null;
    const remaining = remainingQty(units, usage.usagePerDay, today);
    const daysLeft = remaining / usage.usagePerDay;
    const daysEarliest = remaining / (usage.usagePerDay * (1 + usage.uncertainty));
    const daysLatest = remaining / (usage.usagePerDay * (1 - usage.uncertainty));
    return {
      usagePerDay: usage.usagePerDay, source: usage.source, remaining, daysLeft,
      runOutOn: addDays(today, daysLeft), runOutEarliest: addDays(today, daysEarliest), runOutLatest: addDays(today, daysLatest),
      reason: `Based on ${SOURCE_TEXT[usage.source](usage, memberCount)}: ≈ ${formatQty(usage.usagePerDay, baseUnit)}/day. About ${formatQty(remaining, baseUnit)} left.`,
    };
  }

  // ---------- fridge ----------
  const USE_SOON_DAYS = 2;
  function fridgeStatus(unit, catalogEntry, today) {
    const candidates = [];
    if (unit.expiresOn) candidates.push([unit.expiresOn, unit.expirySource || 'label']);
    else if (catalogEntry && catalogEntry.shelfLifeUnopenedDays != null) {
      candidates.push([addDays(unit.acquiredOn, catalogEntry.shelfLifeUnopenedDays), 'estimate']);
    }
    if (unit.openedOn && catalogEntry && catalogEntry.shelfLifeOpenedDays != null) {
      candidates.push([addDays(unit.openedOn, catalogEntry.shelfLifeOpenedDays), 'opened_rule']);
    }
    if (!candidates.length) return { expiry: null, daysToExpiry: null, basis: 'unknown', useSoon: false };
    candidates.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const [expiry, basis] = candidates[0];
    const daysToExpiry = daysBetween(today, expiry);
    return { expiry, daysToExpiry, basis, useSoon: daysToExpiry <= USE_SOON_DAYS };
  }

  // ---------- trip planning ----------
  const NO_SCHEDULE_DAYS = 3;
  function nextTripOn(today, weekdays) {
    if (!weekdays || !weekdays.length) return null;
    for (let offset = 0; offset < 7; offset++) {
      const candidate = addDays(today, offset);
      if (weekdays.includes(isoWeekday(candidate))) return candidate;
    }
    return null;
  }

  /** forecasts: [{itemId, name, prediction}] -> {tripOn, tripAfterOn, buy:[...], urgent:[...]} sorted by days left */
  function planTrip(today, weekdays, leadDays, forecasts) {
    const sorted = forecasts.filter((f) => f.prediction).sort((a, b) => a.prediction.daysLeft - b.prediction.daysLeft);
    const tripOn = nextTripOn(today, weekdays);
    if (!tripOn) {
      const buy = sorted.filter((f) => f.prediction.daysLeft <= leadDays + NO_SCHEDULE_DAYS);
      return { tripOn: null, tripAfterOn: null, buy, urgent: buy.filter((f) => f.prediction.daysLeft <= 1) };
    }
    const tripAfterOn = nextTripOn(addDays(tripOn, 1), weekdays);
    const buy = sorted.filter((f) => f.prediction.runOutEarliest < tripAfterOn);
    const urgent = sorted.filter((f) => f.prediction.runOutEarliest < tripOn);
    return { tripOn, tripAfterOn, buy, urgent };
  }

  // ---------- calendar (.ics) ----------
  function buildICS({ uid, title, dateISO, description, alarmDaysBefore = 1, stamp = new Date() }) {
    const day = dateISO.replace(/-/g, '');
    const next = addDays(dateISO, 1).replace(/-/g, '');
    const dtstamp = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const escapeText = (text) => String(text).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
    return [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//household-tracker//EN', 'BEGIN:VEVENT',
      `UID:${uid}`, `DTSTAMP:${dtstamp}`, `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${next}`,
      `SUMMARY:${escapeText(title)}`, `DESCRIPTION:${escapeText(description)}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(title)}`,
      `TRIGGER:-P${alarmDaysBefore}DT0H`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n');
  }

  const api = {
    addDays, daysBetween, isoWeekday, todayISO, toBase, formatQty, normalizeRaw, findAlias,
    observedRates, estimateUsage, remainingQty, predict, fridgeStatus, nextTripOn, planTrip, buildICS,
    LOW_FRACTION,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HH = api;
})(typeof window !== 'undefined' ? window : globalThis);
