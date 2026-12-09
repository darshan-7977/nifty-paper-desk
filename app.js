'use strict';

const el = id => document.getElementById(id);
const fmt = (n, digits = 2) => n == null || !Number.isFinite(Number(n)) ? '—' :
  Number(n).toLocaleString('en-IN', { maximumFractionDigits: digits });
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
});
const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const displayDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('-') : '—';
const stamp = ms => Number.isFinite(ms) ? displayDay(calendar.format(ms)) + ' ' + clock.format(ms) : '—';
const money = value => '₹' + fmt(value);
const label = leg => displayDay(leg.expiry) + ' · ' + leg.strike + ' ' + leg.side;
const band = value => value ? fmt(value.low) + ' / ' + fmt(value.high) : '—';
const key = 'nifty-paper-desk-v1';
let saved;
let storageError;
try { saved = JSON.parse(localStorage.getItem(key)); } catch { storageError = true; }
const ledgers = Object.fromEntries(strategies.map(({ id }) => [
  id, saved?.ledgers?.[id] || { position: id === 'sweep' ? saved?.position || null : null, journal: id === 'sweep' ? saved?.journal || [] : [] },
]));
let sessionCache = saved?.sessionLevels;
const archiveSynced = new Set();
let archiveBusy = false;
let archiveRetry;
const versionByStrategy = { sweep: 'sweep', ema: 'ema', opening: 'opening-v2' };
let usageResult, usageError, diagnosticsResult;
let archivedOrders = new Map(), archivedLogs = [], archiveRevision = 0, archiveLogDay = '', archiveRequest = 0;
const orderKey = trade => trade.at + ':' + trade.id;

function displayJournal(id) {
  return [...(archivedOrders.get(id)?.values() || [])];
}

async function loadArchives() {
  const button = el('reloadArchives');
  const status = el('archiveSummary');
  const logDate = el('archiveLogDate');
  const selected = logDate.value;
  const request = ++archiveRequest;
  button.disabled = logDate.disabled = true;
  try {
    const query = selected ? '?logDay=' + encodeURIComponent(selected) : '';
    const response = await fetch('/api/archives' + query, { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Archive request failed.');
    if (request !== archiveRequest) return;
    const byStrategy = new Map();
    for (const { strategy, trade } of data.orders) {
      if (!byStrategy.has(strategy)) byStrategy.set(strategy, new Map());
      byStrategy.get(strategy).set(orderKey(trade), trade);
    }
    archivedOrders = byStrategy;
    archivedLogs = data.logs;
    archiveLogDay = selected;
    logDate.replaceChildren(new Option('Recent across dates', ''),
      ...data.logDays.map(day => new Option(displayDay(day), day)));
    logDate.value = selected;
    archiveRevision++;
    const days = data.tickDays;
    const range = days.length ? ' (' + displayDay(days.at(-1)) +
      (days.length > 1 ? ' to ' + displayDay(days[0]) : '') + ')' : '';
    status.textContent = 'Archive: ' + data.orders.length + ' closed trades, ' + data.logs.length +
      ' recent log events, ' + data.tickFiles + ' tick files' + range +
      (data.open ? '. Archived open snapshots kept inactive: ' + data.open : '') +
      (data.invalid ? '. Unreadable order records skipped: ' + data.invalid : '');
  } catch (error) {
    if (request === archiveRequest) status.textContent = 'Archive unavailable: ' + error.message;
  } finally {
    if (request === archiveRequest) {
      button.disabled = logDate.disabled = false;
      render();
    }
  }
}
const lastUiLog = new Map();
let run;
let active = 'market';
const journalDates = new Map();
const isPrototype = id => ['expiry-burst', 'oi-wall'].includes(id);
const strategyEnabled = Object.fromEntries(strategies.map(({ id }) => [
  id, typeof saved?.strategyEnabled?.[id] === 'boolean' ? saved.strategyEnabled[id] : id !== 'opening' && !isPrototype(id),
]));
let renderedJournal;
let renderedLength;
let renderedPosition;
const monitoredLegs = state => [...state.legs, ...(state.seller?.legs || [])];
const positionsFor = id => isV2(id) ? ledgers[id].positions || [] : [ledgers[id].position].filter(Boolean);
const newestEntry = (a, b) => (b.at ?? 0) - (a.at ?? 0) || Number(a.id) - Number(b.id);
const newestExit = (a, b) => (b.exitAt ?? 0) - (a.exitAt ?? 0) || newestEntry(a, b);
const visiblePositions = id => [...positionsFor(id)].sort(newestEntry);
const openPositions = () => strategies.flatMap(({ id }) => positionsFor(id));

function uiLog(event) {
  const now = Date.now();
  if (now - (lastUiLog.get(event) || 0) < 10000) return;
  lastUiLog.set(event, now);
  fetch('/api/ui-event', { method: 'POST', headers: { 'x-ui-event': event } }).catch(() => {});
}
window.addEventListener('error', () => uiLog('client-error'));
window.addEventListener('unhandledrejection', () => uiLog('client-error'));

function save() {
  try { localStorage.setItem(key, JSON.stringify({ ledgers, sessionLevels: sessionCache, strategyEnabled })); }
  catch {
    storageError = true;
    uiLog('browser-storage-unavailable');
    el('arm').checked = false;
  }
}

async function syncOrders() {
  if (archiveBusy) return;
  archiveBusy = true;
  clearTimeout(archiveRetry);
  try {
    const pending = strategies.flatMap(({ id }) => [...positionsFor(id), ...ledgers[id].journal]
      .map(trade => ({ strategy: id, trade, key: [id, trade.at, trade.id, trade.exitAt || 'open'].join(':') })))
      .filter(x => !archiveSynced.has(x.key));
    const wroteOrders = pending.length > 0;
    if (wroteOrders) el('recording').textContent = 'Saving paper files…';
    while (pending.length) {
      const batch = pending.splice(0, 25);
      const response = await fetch('/api/paper-orders', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batch.map(({ strategy, trade }) => ({ strategy, trade }))),
        signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error('Paper files not synced');
      for (const item of batch) archiveSynced.add(item.key);
    }
    if (wroteOrders) await loadArchives();
    el('recording').textContent = 'Paper files synced';
  } catch {
    uiLog('order-sync-unavailable');
    el('recording').textContent = 'Paper files pending · retrying';
    archiveRetry = setTimeout(syncOrders, 10000);
  } finally {
    archiveBusy = false;
  }
}

function row(tbody, values) {
  const tr = tbody.insertRow();
  for (const value of values) tr.insertCell().textContent = value;
  return tr;
}

function stream(url, onData, onStatus) {
  const source = new EventSource(url);
  let rotating = false;
  source.onmessage = event => {
    const data = JSON.parse(event.data);
    rotating = Boolean(data.reconnect);
    if (data.status) onStatus(data.status);
    if (data.ended) source.close();
    if (data.price) onData({ ...data, at: Date.now() });
  };
  source.onerror = () => {
    if (rotating && source.readyState !== EventSource.CLOSED) return;
    source.close();
    uiLog('feed-unavailable');
    onStatus('Disconnected · reconnect to retry');
  };
  return source;
}

function subscribe(state) {
  const ids = [...new Set([...monitoredLegs(state), ...openPositions()].map(leg => leg.id))].sort();
  const signature = ids.join(',');
  if (signature === state.signature) return;
  state.signature = signature;
  state.optionFeed?.close();
  state.quotes.clear();
  state.v2Flow.clear();
  if (!signature) return;
  state.optionStatus = 'Connecting option depth';
  state.optionFeed = stream('/api/feed?ids=' + signature, q => onQuote(state, q),
    status => { state.optionStatus = status; });
}

function closeTrade(id, q, reason, p = ledgers[id].position) {
  const ledger = ledgers[id];
  ledger.journal.unshift({ ...p, exit: round(q.bid), exitAt: Date.now(), exitBidQty: q.bidQty, reason });
  if (isV2(id)) ledger.positions = positionsFor(id).filter(position => position !== p);
  else ledger.position = null;
  if (run && !isV2(id)) {
    const signal = run.signals[id];
    signal.candidate = null;
    signal.cooldown = Date.now() + 60000;
    signal.status = 'Closed · ' + reason;
  }
  save();
  syncOrders();
}

function onQuote(state, quote) {
  if (run !== state) return;
  const now = Date.now();
  const previous = state.quotes.get(quote.id);
  state.quotes.set(quote.id, quote);
  const flow = state.v2Flow.get(quote.id);
  const supports = book(quote, now) && quote.askDepth > 0 && quote.bidDepth >= quote.askDepth * 1.10 &&
    quote.sell > 0 && quote.buy >= quote.sell;
  if (supports) state.v2Flow.set(quote.id, { at: now, count: flow && now - flow.at <= 2500 ? flow.count + 1 : 1 });
  else state.v2Flow.delete(quote.id);
  for (const strategy of strategies) {
    const id = strategy.id, ledger = ledgers[id], signal = state.signals[id];
    const isSeller = id === sellerId;
    const isMomentum = id === momentumId;
    const isEma = id === 'ema' || id === 'ema-v2';
    const candidates = isSeller ? state.seller?.legs || [] : state.legs;
    const leg = candidates.find(item => item.id === quote.id);
    const v2 = isV2(id);
    const positions = positionsFor(id);
    for (const p of positions) {
      if (p.id !== quote.id || !canExit(p, quote, now)) continue;
      const revised = usesManagedPaperPlan(p);
      if (v2 || (revised && !isMomentum)) {
        p.bestBid = Math.max(p.bestBid, quote.bid);
        p.worstBid = Math.min(p.worstBid, quote.bid);
      }
      const stop = p.stop, structureStop = p.structureStop;
      const reason = revised && isEma ? managedEmaExit(p, quote, now, state) :
        revised && isSeller ? exitReason({ ...p, setup: null }, quote.bid, now, state.spot) :
        isMomentum ? momentumExit(p, quote, now, state) :
        v2 ? v2Exit(id, p, quote.bid, now, state) :
        (isSeller ? sellerExit : exitReason)(p, quote.bid, now, state.spot);
      if (reason) closeTrade(id, quote, reason, p);
      else if (p.stop !== stop || p.structureStop !== structureStop) save();
    }
    if (!strategyEnabled[id] || (!v2 && positions.length)) continue;
    const setup = signal.candidate;
    if (!setup || now > setup.until || leg?.side !== setup.side) continue;
    const minute = minuteIST(now / 1000);
    if (minute < 556 || minute >= 915 || now < (signal.cooldown || 0)) {
      signal.status = 'Candidate · entry window or cooldown';
      continue;
    }
    if (!state.context?.last || now - state.context.last.t * 1000 > 125000) {
      signal.status = 'Candidate · waiting for fresh index candles';
      continue;
    }
    if (isMomentum) {
      const block = momentumGuard(ledger, setup, state.spot, now);
      if (block) { signal.status = block; continue; }
    }
    if (v2) {
      const block = v2EntryBlock(id, ledger, setup, state, quote, now);
      if (block) { signal.status = label(leg) + ' · ' + block; continue; }
    }
    const guard = entryBlock({ quote, previous, leg, chainAt: state.chainAt, spot: state.spot,
      setup, now, reversal: id === 'sweep' || id === 'sweep-v2' || id === 'oi-wall' });
    if (guard) { signal.status = label(leg) + ' · ' + guard; continue; }
    const candlesForLeg = state.histories.get(leg.id) || [];
    const plan = realisticPaperPlan(candlesForLeg, quote, now, leg.paper_lot_size, isMomentum);
    if (plan.block) { signal.status = label(leg) + ' · ' + plan.block; continue; }
    if (isMomentum) {
      const buffer = Math.max(2, 0.1 * setup.atr);
      Object.assign(plan, { momentum: true, target: null, targetWhy: 'Trailing stop, no fixed target',
        niftyStop: setup.side === 'CE' ? Math.min(setup.level, setup.bar.low) - buffer :
          Math.max(setup.level, setup.bar.high) + buffer });
    }
    const account = paperAccount(ledger.journal, positionsFor(id), now);
    const riskBlock = paperEntryBlock(account, plan, quote, leg.paper_lot_size);
    if (riskBlock) { signal.status = label(leg) + ' · ' + riskBlock; continue; }
    if ((id === 'sweep' || isSeller) && ledger.journal.some(t => t.side === setup.side &&
        now - t.exitAt < 600000 && tradeNet(t) < 0 && Math.abs(t.setup?.level - setup.level) <= 5)) {
      signal.status = 'Similar losing setup is cooling down for ten minutes';
      continue;
    }
    if (isPrototype(id) && ledger.journal.some(t => sessionKey(t.at / 1000) === sessionKey(now / 1000))) {
      signal.status = 'Prototype has already traded today';
      continue;
    }
    if (!el('arm').checked || storageError) { signal.status = 'Passed · ' + label(leg) + ' · auto entries off'; continue; }
    const position = {
      id: leg.id, expiry: leg.expiry, strike: leg.strike, side: leg.side, at: now,
      quantity: leg.paper_lot_size, brokerage: 40, entry: round(quote.ask), paperRevision,
      bestBid: quote.bid, worstBid: quote.bid,
      stop: plan.stop, target: plan.target, setup, plan,
      evidence: { spot: state.spot.price, bid: quote.bid, askQty: quote.askQty, bidDepth: quote.bidDepth,
        askDepth: quote.askDepth, buy: quote.buy, sell: quote.sell, lastTrade: quote.price,
        priorAsk: previous.ask, volumeChange: quote.volume - previous.volume, iv: leg.implied_volatility,
        Greeks: leg.greeks, oi: leg.oi, score: leg.score, rank: candidates.filter(x => x.side === leg.side).indexOf(leg) + 1,
        premiumClose: candlesForLeg.at(-1)?.c, premiumPrevious: candlesForLeg.at(-2)?.c },
    };
    if (isMomentum) Object.assign(position, { bestBid: quote.bid, worstBid: quote.bid,
      structureStop: plan.niftyStop });
    if (v2) {
      ledger.positions = [...positionsFor(id), position];
    } else ledger.position = position;
    signal.candidate = null;
    signal.pending = null;
    signal.status = 'Filled · ' + label(leg);
    save();
    syncOrders();
  }
}

async function post(state, name, headers = {}) {
  const response = await fetch('/api/' + name, { method: 'POST', headers, signal: state.abort.signal });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.message), { status: response.status });
  return data;
}

async function chainLoop(state) {
  try {
    const now = Date.now(), today = calendar.format(now);
    if (state.expiryListDay !== today || now - (state.expiryListAt || 0) >= 900000 ||
        !nextDeskExpiry(state.expiries || [], now)) {
      const dates = await post(state, 'expiries');
      if (run !== state) return;
      state.expiries = [...new Set(dates.filter(date => parseDay(date) != null && date >= today))].sort();
      state.expiryListDay = today;
      state.expiryListAt = now;
    }
    state.expiry = nextDeskExpiry(state.expiries, Date.now());
    if (!state.expiry) throw new Error('No unexpired NIFTY option series returned by Dhan');
    const data = await post(state, 'chain', { 'x-expiry': state.expiry });
    if (run !== state) return;
    state.chainAt = Date.now();
    state.legs = rankLegs(data, state.expiry);
    state.seller = sellerChain(data, state.expiry);
    state.chainStatus = displayDay(state.expiry) + ' · ' + clock.format(state.chainAt);
    if (!monitoredLegs(state).length && !openPositions().length) state.optionStatus = 'No strikes met the shortlist checks';
    const snapshot = readChainSnapshot(data, state.expiry, state.chainAt);
    if (snapshot) state.chainSnapshot = snapshot;
    subscribe(state);
    if (!state.premiumTimer && !state.premiumBusy) premiumLoop(state);
  } catch (error) {
    if (run === state) { uiLog('option-chain-unavailable'); state.chainAt = 0; state.chainStatus = error.message; }
  } finally {
    if (run === state) state.chainTimer = setTimeout(() => chainLoop(state), 10000);
  }
}

async function indexLoop(state) {
  try {
    if (Date.now() < (state.historyRetryAt || 0)) return;
    const raw = await post(state, 'history');
    if (run !== state) return;
    const bars = candles(raw, Date.now());
    const now = Date.now();
    state.context = indexContext(bars, now);
    const five = fiveMinute(bars);
    state.burstContext = burstContext(five);
    state.openingV2 = opening15Context(five, now);
    state.timelineBars = bars;
    const session = bars.filter(bar => sessionKey(bar.t) === sessionKey(now / 1000));
    state.sessionRange = session.length ? { ...range(session), close: session.at(-1).c } : null;
    state.v2 = v2Context(bars, state.context);
    state.momentum = momentumContext(bars, now);
    state.commentaryBars = fiveMinute(bars.filter(bar => sessionKey(bar.t) === sessionKey(now / 1000)));
    const old = JSON.stringify(sessionCache);
    sessionCache = state.sessionLevels = sessionLevels(state.context, now, sessionCache);
    if (JSON.stringify(sessionCache) !== old) save();
    state.historyStatus = bars.length + ' completed one-minute candles · ' + clock.format(Date.now());
  } catch (error) {
    if (run === state) {
      if (error.status === 429) state.historyRetryAt = Date.now() + 60000;
      uiLog('history-unavailable');
      state.historyStatus = error.status === 429 ? 'Dhan throttled history · keeping last candles · retrying in one minute' : error.message;
    }
  } finally {
    if (run === state) state.indexTimer = setTimeout(() => indexLoop(state), Math.max(14000, (state.historyRetryAt || 0) - Date.now()));
  }
}

async function premiumLoop(state) {
  state.premiumTimer = null;
  state.premiumBusy = true;
  try {
    const ids = new Set(monitoredLegs(state).map(leg => leg.id));
    for (const id of state.histories.keys()) if (!ids.has(id)) state.histories.delete(id);
    for (const id of ids) {
      if (run !== state || Date.now() < (state.historyRetryAt || 0)) return;
      try {
        const raw = await post(state, 'history', { 'x-security-id': String(id) });
        if (run !== state) return;
        const volumeAt = new Map((raw.timestamp || []).map((time, index) => [time, raw.volume?.[index]]));
        state.histories.set(id, candles(raw, Date.now()).map(bar => ({ ...bar,
          volume: volumeAt.get(bar.t) })));
      } catch (error) {
        if (run !== state) return;
        uiLog('premium-history-unavailable');
        if (error.status === 429) {
          state.historyRetryAt = Date.now() + 60000;
          state.historyStatus = 'Dhan throttled history · keeping last candles · retrying in one minute';
          return;
        }
      }
    }
  } finally {
    state.premiumBusy = false;
    if (run === state) state.premiumTimer = setTimeout(() => premiumLoop(state), Math.max(14000, (state.historyRetryAt || 0) - Date.now()));
  }
}

function signalText(id, now) {
  const p = ledgers[id].position;
  if (!strategyEnabled[id]) return positionsFor(id).length ? 'New entries disabled · Open positions still monitored' : 'New entries disabled';
  if (p) return 'Open · ' + label(p);
  if (!run) return 'Disconnected';
  if (!fresh(run.spot, now)) return 'Waiting for fresh index ticks';
  if (!run.context?.last) return 'Waiting for historical candles';
  if (id !== sellerId && !run.legs.length) return 'Waiting for eligible strikes and verified lot sizes';
  const signal = run.signals[id];
  if (!signal.candidate || now > signal.candidate.until) {
    if (id === momentumId) return signal.pending ? 'Break detected · waiting for confirmed continuation or retest' :
      'Watching historical levels and consolidations';
    if (id === sellerId) return signal.status || 'Waiting for OI, PCR and levels';
    const prefix = isV2(id) && positionsFor(id).length ? positionsFor(id).length + ' open · ' : '';
    return prefix + (signal.pending ? 'Level crossed · waiting for confirmation' : 'Watching for a setup');
  }
  return signal.candidate.side + ' · ' + signal.candidate.why + ' · ' + fmt(signal.candidate.level) +
    (id === sellerId && !run.seller?.legs.some(leg => leg.side === signal.candidate.side) ?
      ' · Waiting for an eligible option with |delta| ≥ 0.60' : signal.status ? ' · ' + signal.status : '');
}

function priorPivots(prior) {
  if (![prior?.low, prior?.high, prior?.close].every(Number.isFinite)) return null;
  const { low, high, close } = prior;
  const p = (high + low + close) / 3;
  return [low - 2 * (high - p), p - (high - low), 2 * p - high, p,
    2 * p - low, p + (high - low), high + 2 * (p - low)];
}

let renderedLevels;
function renderLevels(now) {
  const cache = sessionCache?.day === sessionKey(now / 1000) ? sessionCache : null;
  const signature = JSON.stringify(cache || null);
  if (signature === renderedLevels) return;
  renderedLevels = signature;
  const pivots = priorPivots(cache?.prior);
  el('levelStatus').textContent = pivots ? 'Classic pivots from prior-session high, low and close · Saved ' +
    stamp(cache.priorAt) : 'Connect data to load prior-session candles.';
  el('levelRows').replaceChildren();
  if (pivots) row(el('levelRows'), pivots.map(value => fmt(value)));
  el('levelContext').textContent = pivots ? 'Prior low / high ' + band(cache.prior) +
    ' · Prior close ' + fmt(cache.prior.close) +
    ' · Opening low / high ' + band(cache.opening) : '';
}

function compareMetrics(trades, from, through) {
  const totals = { count: 0, brokerage: 0, net: 0, legacy: 0, reasons: new Map() };
  for (const trade of trades) {
    if (!Number.isFinite(trade.exitAt)) continue;
    const date = calendar.format(trade.exitAt);
    if (date < from || date > through) continue;
    totals.count++;
    totals.brokerage += trade.brokerage || 0;
    totals.net += gross(trade, trade.exit) - fees(trade);
    if (lotQuantity(trade) === 1) totals.legacy++;
    const reason = trade.reason || 'Unrecorded';
    totals.reasons.set(reason, (totals.reasons.get(reason) || 0) + 1);
  }
  return totals;
}

let compareSignature;
function renderComparison() {
  const from = el('compareFrom').value, through = el('compareThrough').value;
  const ids = ['sweep', 'sweep-v2', 'ema', 'ema-v2', 'opening', 'opening-v2'];
  const revision = el('compareRevision').value;
  if (signature === compareSignature) return;
  compareSignature = signature;
  const rows = el('compareRows');
  rows.replaceChildren();
  if (!from || !through || from > through) {
    el('compareStatus').textContent = 'Choose a valid date range.';
    return;
  }
  const summaries = ids.map(id => compareMetrics(displayJournal(id).filter(trade => matchesPaperRevision(trade, revision)), from, through));
  const legacy = summaries.reduce((sum, result) => sum + result.legacy, 0);
  const total = summaries.reduce((sum, result) => sum + result.count, 0);
  el('compareStatus').textContent = total ? (legacy ? legacy + ' earlier one-unit ' +
    (legacy === 1 ? 'trade is' : 'trades are') + ' included at original size.' : '') : 'No closed trades in this date range.';
  for (const [i, result] of summaries.entries()) {
    const reasons = [...result.reasons].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => name + ' ×' + count).join(' · ');
    row(rows, [i < 2 ? 'Failed Breakout' : i < 4 ? 'EMA20' : 'Opening Range', ids[i].endsWith('-v2') ? 'V2' : 'V1',
      result.count, money(result.brokerage), money(result.net), reasons || '—']);
  }
}

function renderMarket(now) {
  renderLevels(now);
  const ctx = run?.context;
  el('feed').textContent = run ? (fresh(run.spot, now) ? 'NIFTY ticks live' : run.indexStatus) : 'Disconnected';
  el('spot').textContent = fmt(run?.spot?.price);
  el('history').textContent = run?.historyStatus || 'Waiting for candles';
  el('prior').textContent = band(ctx?.prior);
  el('recent').textContent = band(ctx?.recent);
  el('opening').textContent = band(ctx?.opening);
  el('ema').textContent = fmt(ctx?.ema);
  el('chain').textContent = run ? run.chainStatus + ' · ' +
    (run.legs.length ? run.optionStatus : 'No standard paper candidates passed the current rules') : 'Waiting for option chain';
  renderChainExplorer(now);
  el('status').textContent = storageError ? 'Browser storage unavailable · auto entries disabled' : 'Paper only · ₹20 entry + ₹20 exit brokerage';
  el('signals').replaceChildren();
  for (const { id } of strategies) row(el('signals'), [strategyDisplay(id), signalText(id, now)]);
  el('books').replaceChildren();
  for (const leg of run?.legs || []) {
    const q = run.quotes.get(leg.id), g = leg.greeks;
    const history = run.histories.get(leg.id) || [];
    const recent = range(history.slice(-8));
    row(el('books'), [label(leg), fmt(leg.paper_lot_size, 0),
      book(q, now) ? fmt(q.bid) + ' / ' + fmt(q.ask) : '—',
      q ? fmt(q.bidDepth, 0) + ' / ' + fmt(q.askDepth, 0) : '—',
      q ? fmt(q.buy, 0) + ' / ' + fmt(q.sell, 0) : '—', fmt(g.delta, 4), fmt(g.gamma, 6),
      fmt(g.theta, 4), fmt(g.vega, 4), fmt(leg.implied_volatility), fmt(leg.oi, 0), band(recent),
      history.length ? stamp(history.at(-1).t * 1000) : 'Waiting for candles']);
  }
}

function tradeLines(trade) {
  const lines = [
    'Entry ' + stamp(trade.at) + (trade.exitAt ? ' · Exit ' + stamp(trade.exitAt) + ' · Held ' +
      Math.floor(Math.max(0, trade.exitAt - trade.at) / 60000) + ' min ' +
      Math.floor(Math.max(0, trade.exitAt - trade.at) / 1000) % 60 + ' sec' : ' · Open'),
    'Premium paid ' + money(trade.entry * lotQuantity(trade)) + ' · Stop ' + money(trade.stop) +
      (trade.plan?.momentum ? ' · Trailing exit' : ' · Target ' + money(trade.target)) + (trade.exitAt ? ' · Exit bid qty ' + fmt(trade.exitBidQty, 0) : ''),
  ];
  const e = trade.evidence, plan = trade.plan;
  if (trade.setup && e && plan) {
    lines.push(
      'Setup · ' + trade.setup.why + ' at ' + fmt(trade.setup.level) + ' · Spot ' + fmt(e.spot),
      'Strike · Rank ' + e.rank + ' of eligible ' + trade.side + ' candidates. Delta ' + fmt(e.Greeks.delta, 4) +
        (plan.niftyStop != null && !plan.momentum ? ' versus minimum |Δ| 0.60, Gamma ' : ' versus preferred |Δ| 0.55, Gamma ') + fmt(e.Greeks.gamma, 6) + ', Theta ' + fmt(e.Greeks.theta, 4) +
        ', Vega ' + fmt(e.Greeks.vega, 4) + ', IV ' + fmt(e.iv) + '% and OI ' + fmt(e.oi, 0) +
        '. This candidate cleared the live spread, book and premium candle checks at entry.',
      'Entry · Premium closes ' + fmt(e.premiumPrevious) + ' → ' + fmt(e.premiumClose) +
        ' · Bid / ask ' + fmt(e.bid) + ' / ' + fmt(trade.entry) + ' · Ask qty ' + fmt(e.askQty, 0) +
        ' · Five-level bid / ask qty ' + fmt(e.bidDepth, 0) + ' / ' + fmt(e.askDepth, 0) +
        ' · Displayed buy / sell qty ' + fmt(e.buy, 0) + ' / ' + fmt(e.sell, 0) +
        ' · Last trade ' + fmt(e.lastTrade) + ' vs prior ask ' + fmt(e.priorAsk) +
        ' · Volume increase ' + fmt(e.volumeChange, 0),
      'Stop · ' + plan.stopWhy + (plan.niftyStop != null ? ' · NIFTY ' + fmt(plan.niftyStop) : ' · Support ' + money(plan.support)),
      plan.momentum ? 'Exit plan · ' + plan.targetWhy :
        'Target · ' + plan.targetWhy + (plan.niftyTarget != null ? ' · NIFTY ' + fmt(plan.niftyTarget) : '') + ' · Planned reward / risk after fees ' + fmt(plan.netRR) + '×',
    );
  } else {
    lines.push('Earlier paper fill' + (trade.level != null ? ' · Setup level ' + fmt(trade.level) : '') +
      (trade.reason === 'Time exit' ? ' · Closed under the earlier five-minute rule' : ''));
    if (e) lines.push('Entry bid ' + fmt(e.bid) + ' · Entry ask qty ' + fmt(e.askQty, 0) +
      ' · Five-level bid / ask qty ' + fmt(e.bidDepth, 0) + ' / ' + fmt(e.askDepth, 0) +
      ' · Delta ' + fmt(e.greeks?.delta, 4) + ' · IV ' + fmt(e.iv));
  }
  if (plan?.momentum) {
    lines.push('Initial premium stop ' + money(plan.stop) + ' · Current or final premium stop ' + money(trade.stop) +
      ' · Underlying swing stop ' + fmt(trade.structureStop));
    lines.push('Entry trigger ' + fmt(trade.setup.trigger) + ' · RSI ' + fmt(trade.setup.rsi) +
      ' · EMA9/20 ' + fmt(trade.setup.ema9) + ' / ' + fmt(trade.setup.ema20) +
      ' · 15-minute structure ' + ({ '-1': 'bearish', 0: 'mixed', 1: 'bullish' })[trade.setup.higherBias] +
      ' · Planned one-lot loss ' + money(plan.rupeeRisk));
  }
  if (trade.plan?.rupeeRisk != null) {
    lines.push('Planned loss including costs ' + money(trade.plan.rupeeRisk) +
      (plan.momentum ? '' : ' · Planned net reward ' + money(trade.plan.netReward)) +
      (trade.extraCosts > 0 ? ' · Estimated charges ' + money(trade.extraCosts) : ''));
    lines.push('Best / worst observed executable bid ' + fmt(trade.bestBid) + ' / ' + fmt(trade.worstBid));
    if (trade.setup?.emaSlope != null) lines.push('Three-bar EMA slope ' + fmt(trade.setup.emaSlope) +
      ' · Five-minute ATR ' + fmt(trade.setup.atr));
    if (trade.setup?.bar) lines.push('Signal candle close ' + fmt(trade.setup.bar.c) +
      ' · Candle start ' + stamp(trade.setup.bar.t * 1000));
  }
  return lines;
}

function copyText(button, content) {
  const original = button.textContent;
  navigator.clipboard.writeText(content).then(() => {
    button.textContent = 'Copied';
  }, () => { button.textContent = 'Copy failed'; }).finally(() => {
    setTimeout(() => { button.textContent = original; }, 1200);
  });
}

function detailsButton(trade, strategy) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'small-button';
  button.textContent = 'View';
  button.setAttribute('aria-label', 'View trade ' + label(trade));
  button.onclick = () => {
    const closed = trade.exitAt != null;
    const metrics = [
      ['Quantity', fmt(lotQuantity(trade), 0)], ['Entry ask', money(trade.entry)],
      ['Cash at entry', money(entryDebit(trade))],
      ...(closed ? [['Exit bid', money(trade.exit)], ['Net P&L', money(gross(trade, trade.exit) - fees(trade))]] :
        [['Stop', money(trade.stop)], ...(trade.plan?.momentum ? [] : [['Target', money(trade.target)]])]),
    ];
    el('tradeStrategy').textContent = strategyDisplay(strategy.id);
    el('tradeTitle').textContent = label(trade);
    el('tradeSummary').replaceChildren(...metrics.map(([name, value]) => {
      const card = document.createElement('div');
      const title = document.createElement('small');
      const text = document.createElement('strong');
      title.textContent = name; text.textContent = value;
      card.append(title, text);
      return card;
    }));
    const lines = tradeLines(trade);
    lines.unshift('Paper execution · ' + (trade.paperRevision || 'Legacy plan'));
    if (closed) lines.unshift('Exit reason · ' + trade.reason);
    el('tradeBody').replaceChildren(...lines.map(line => {
      const item = document.createElement('p');
      const [heading, ...rest] = line.split(' · ');
      if (rest.length) {
        const strong = document.createElement('strong');
        strong.textContent = heading;
        item.append(strong, document.createTextNode(' · ' + rest.join(' · ')));
      } else item.textContent = line;
      return item;
    }));
    const summary = metrics.map(([name, value]) => name + ' ' + value).join(' · ');
    el('copyTrade').onclick = () => copyText(el('copyTrade'),
      [strategyDisplay(strategy.id), label(trade), summary, ...lines].join('\n'));
    el('tradeDialog').showModal();
  };
  return button;
}

function renderLedger(now) {
  const strategy = strategies.find(x => x.id === active);
  const ledger = ledgers[active];
  const positions = visiblePositions(active);
  const select = el('positionSelect');
  const signature = active + ':' + positions.map(p => p.at + '-' + p.id).join(',');
  if (select.dataset.signature !== signature) {
    select.dataset.signature = signature;
    select.replaceChildren(...positions.map((p, index) => new Option(label(p) + ' · Opened ' + stamp(p.at), index)));
    select.value = '0';
  }
  select.hidden = positions.length < 2;
  const p = selectedPosition();
  const q = p && run?.quotes.get(p.id);
  el('v2Settings').hidden = !isV2(active);
  const cached = sessionCache?.day === sessionKey(now / 1000) ? sessionCache : null;
  el('sessionLevels').textContent = 'Saved session levels · Prior low/high ' + band(cached?.prior) +
    ' · Pivot ' + fmt(cached?.prior?.pivot) + ' · S1 ' + fmt(cached?.prior?.s1) +
    ' · R1 ' + fmt(cached?.prior?.r1) + ' · Opening low/high ' + band(cached?.opening) +
    (cached?.priorAt ? ' · Saved ' + stamp(cached.priorAt) : ' · Awaiting historical candles');
  const mark = q && fresh(q, now) && q.bid > 0;
  const family = strategyFamily(active);
  el('title').textContent = family === 'sweep' ? 'Failed Breakout' : family === 'ema' ? '5-minute 20 EMA' : family === 'opening' ? 'Opening Range Breakout' : strategy.name;
  el('versions').hidden = !['sweep', 'ema', 'opening'].includes(family);
  el('version1').setAttribute('aria-pressed', String(active === family));
  el('version2').setAttribute('aria-pressed', String(active !== family));
  el('version1').onclick = () => selectView(family);
  el('version2').onclick = () => selectView(family + '-v2');
  el('copyStrategy').onclick = () => copyText(el('copyStrategy'),
    [strategyDisplay(active), el('rule').textContent, el('signal').textContent, el('total').textContent,
      ...(isV2(active) ? [el('sessionLevels').textContent] : [])].join('\n'));
  el('rule').textContent = strategy.rule;
  el('strategyArm').checked = strategyEnabled[active];
  el('signal').textContent = signalText(active, now);
  el('exit').disabled = !p || !canExit(p, q, now);
  el('position').textContent = p ? label(p) + ' · ' + lotQuantity(p) + ' units · Entry ' + money(p.entry) +
    ' · Stop ' + money(p.stop) + (p.plan?.momentum ? ' · Underlying stop ' + fmt(p.structureStop) + ' · Trailing exit' :
      ' · Target ' + money(p.target)) +
    (mark ? ' · Bid ' + money(q.bid) + ' · Net mark ' + money(gross(p, q.bid) - fees(p)) : ' · Waiting for fresh bid') :
    'No open position';
  if (p && p.setup && p.plan) el('position').textContent += ' · ' + p.setup.why;
  if (positions.length > 1) el('position').textContent = positions.length + ' open · Selected ' + el('position').textContent;
  if (renderedPosition !== p) {
    renderedPosition = p;
    el('openDetails').replaceChildren();
    if (p) el('openDetails').append(detailsButton(p, strategy));
  }
  const revision = el('journalRevision').value;
  const dates = journalDates.get(active) || {};
  const from = el('journalFrom'), through = el('journalThrough');
  const today = calendar.format(now);
  if (from.dataset.ledger !== active) {
    from.dataset.ledger = active;
    from.value = dates.from || '';
    through.value = dates.through || '';
  }
  from.max = through.max = today;
  const error = dates.from || dates.through ? checkDates(dates.from, dates.through, today) : '';
  el('journalDateStatus').textContent = error;
  const trades = error ? [] : displayJournal(active).filter(trade =>
    matchesPaperRevision(trade, revision) &&
    (!dates.from || (calendar.format(trade.exitAt) >= dates.from && calendar.format(trade.exitAt) <= dates.through))).sort(newestExit);
  const account = paperAccount(ledger.journal, positions, now);
  const peak = capitalSummary(positions, displayJournal(active)).peak;
  el('capital').textContent = money(account.available) + ' available · ' + money(paperStartingCash) + ' starting cash · ' + money(paperCapitalCeiling) + ' ceiling' +
    ' · ' + money(account.used) + ' in open trades · ' + money(account.remainingRisk) + ' available daily risk' +
    ' · Historical peak cash ' + money(peak);
  const realized = trades.reduce((sum, trade) => sum + tradeNet(trade), 0);
  el('total').textContent = trades.length + ' closed · Net realized ' + money(realized);
  if (active === sellerId && run?.seller) {
    const live = run.seller;
    const walls = items => items.map(x => fmt(x.level, 0) + ' (' + fmt(x.oi, 0) + ' OI)').join(', ') || '—';
    const legs = live.legs.map(x => label(x) + ' |Δ| ' + fmt(Math.abs(x.greeks.delta), 3)).join(' / ') || '—';
    el('rule').textContent += ' PCR ' + fmt(live.pcr, 3) + ' · Put zones ' + walls(live.support) +
      ' · Call zones ' + walls(live.resistance) + ' · Shortlist ' + legs;
  }
  const journalKey = [active, archiveRevision, revision, dates.from, dates.through, error, ledger.journal.length].join('|');
  if (renderedJournal === journalKey && renderedLength === trades.length) return;
  renderedJournal = journalKey;
  renderedLength = trades.length;
  const journal = el('journal');
  const charges = trades.some(x => x.extraCosts > 0);
  el('chargesHead').hidden = !charges;
  el('journalEmpty').hidden = Boolean(error) || trades.length > 0;
  el('journalEmpty').textContent = dates.from ? 'No closed trades in this date range.' : 'No closed trades yet.';
  el('journalScroll').hidden = !trades.length;
  journal.replaceChildren();
  for (const trade of trades) {
    const value = gross(trade, trade.exit);
    const net = value - fees(trade);
    const entry = row(journal, [stamp(trade.exitAt), label(trade), lotQuantity(trade), fmt(trade.entry), fmt(trade.exit),
      money(value), money(trade.brokerage || 0), ...(charges ? [trade.extraCosts ? money(trade.extraCosts) : '—'] : []),
      money(net), trade.reason]);
    entry.cells[charges ? 8 : 7].className = net > 0 ? 'gain' : net < 0 ? 'loss' : '';
    entry.insertCell().append(detailsButton(trade, strategy));
  }
}

function selectedPosition() {
  return ledgers[active] ? visiblePositions(active)[Number(el('positionSelect').value) || 0] : null;
}

let lastSeenToken, tokenActionBusy = false;
async function refreshAuthStatus() {
  const target = el('authStatus');
  try {
    const response = await fetch('/api/auth', { signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('auth status unavailable');
    const auth = await response.json();
    if (!tokenActionBusy) {
      el('tokenMode').value = auth.automatic === false ? 'manual' : 'auto';
      el('tokenMode').disabled = false;
      el('tokenUpdate').disabled = !auth.canUpdate;
      el('tokenReplace').disabled = !auth.canReplace;
    }
    if (auth.state === 'Active' && auth.lastUpdatedAt && auth.lastUpdatedAt !== lastSeenToken) {
      lastSeenToken = auth.lastUpdatedAt;
      if (run?.indexFeed?.readyState === EventSource.CLOSED) startIndexFeed(run);
      if (run?.optionFeed?.readyState === EventSource.CLOSED) {
        run.signature = null;
        subscribe(run);
      }
    }
    target.replaceChildren();
    const summary = document.createElement('strong');
    summary.textContent = 'Dhan token · ' + auth.state + ' · ' + auth.mode;
    const detail = document.createElement('span');
    detail.textContent = 'Updated ' + stamp(auth.lastUpdatedAt) + ' · Expires ' + stamp(auth.expiresAt) +
      (auth.nextAt ? ' · Next check ' + stamp(Math.max(auth.nextAt, Date.now())) : '') +
      (auth.message ? ' · ' + auth.message : '') +
      (auth.persisted ? '' : ' · Token saved in memory only');
    target.append(summary, detail);
  } catch {
    target.textContent = 'Dhan token status unavailable';
  }
}

async function usageLoop() {
  if (active !== 'usage') return;
  try {
    const [response, diagnostic] = await Promise.all([fetch('/api/usage'), fetch('/api/diagnostics')]);
    if (!response.ok) throw new Error('Usage endpoint unavailable');
    usageResult = await response.json();
    diagnosticsResult = diagnostic.ok ? await diagnostic.json() : null;
    usageError = null;
  } catch (error) { usageError = error.message; }
  if (active === 'usage') renderUsage();
}
function renderUsage() {
  const result = usageResult;
  el('usageStatus').textContent = usageError || (result ? 'Today ' + displayDay(result.day) + ' · ' +
    result.lastSecond + ' REST calls in the last second · ' + result.throttled + ' throttled responses · Server started ' +
    stamp(result.started) : 'Loading local server counters');
  renderDiagnostics();
  if (!result) return;
  el('usageRows').replaceChildren();
  for (const [name, data] of Object.entries(result.routes).sort(([a], [b]) => a.localeCompare(b))) row(el('usageRows'), [name, data.calls, data.status ?? '—']);
  const files = result.archive;
  el('usageFiles').textContent = files ? 'Recorded since startup · ' + fmt(files.ticks, 0) + ' ticks · ' +
    fmt(files.orders, 0) + ' order file writes' + (files.droppedTicks ? ' · ' + fmt(files.droppedTicks, 0) + ' unrecorded ticks' : '') +
    (files.tickError || files.orderError ? ' · ' + [files.tickError, files.orderError].filter(Boolean).join(' ') : '') : '';
  el('usageWs').textContent = 'Live feed · ' + result.sockets + ' local connections · ' + result.packets +
    ' decoded packets since startup · Last disconnect ' + (result.disconnect ?? '—');
}

function renderDiagnostics() {
  const data = diagnosticsResult;
  const ranks = ['DEBUG', 'INFO', 'WARN', 'ERROR'];
  const minimum = ranks.indexOf(el('logLevel').value);
  const rows = el('logRows');
  rows.replaceChildren();
  const filtered = archivedLogs.filter(x => ranks.indexOf(x.level) >= minimum &&
    (!archiveLogDay || (Number.isFinite(x.at) && calendar.format(x.at) === archiveLogDay)))
    .sort((a, b) => b.at - a.at).slice(0, 40);
  for (const event of filtered) row(rows, [stamp(event.at), event.level, event.source,
    event.event + (event.code ? ' · ' + event.code : ''), event.status ?? '—', event.ms != null ? event.ms + ' ms' : '—']);
  el('logStatus').textContent = data?.unavailable ?
    'File logging is unavailable. Showing records already saved to disk.' : filtered.length ?
      'Showing up to 40 saved events at this level or higher.' : 'No events at this level.';
}

function noteCards(target, items) {
  target.replaceChildren(...items.map(([heading, detail]) => {
    const card = document.createElement('article');
    const title = document.createElement('h3');
    const text = document.createElement('p');
    title.textContent = heading;
    text.textContent = detail;
    card.append(title, text);
    return card;
  }));
}

function renderCommentary(now) {
  renderTimeline(now);
  const notes = commentaryFor(run, now);
  const indicators = [];
  const ctx = run?.context;
  const recent = run?.commentaryBars?.at(-1);
  el('commentaryTime').textContent = recent ? 'Latest completed five-minute candle ended ' + stamp((recent.t + 300) * 1000) :
    'Connect data to start commentary.';
  if (ctx?.ema > 0 && fresh(run?.spot, now)) indicators.push(['20 EMA / ATR',
    'NIFTY is ' + (run.spot.price >= ctx.ema ? 'above' : 'below') + ' its five-minute 20 EMA at ' +
    fmt(ctx.ema) + (run.v2?.atr ? '. Five-minute ATR is ' + fmt(run.v2.atr) + ' points.' : '.')]);
  if (ctx?.prior) {
    const { high, low } = ctx.prior;
    indicators.push(['Prior-range Fibonacci levels', [0.382, 0.5, 0.618].map(ratio =>
      fmt(ratio * 100, 1) + '% ' + fmt(high - (high - low) * ratio)).join(' · ')]);
  }
  for (const leg of run?.legs || []) {
    const bars = run.histories.get(leg.id) || [];
    const average = premiumVwap(bars, now);
    if (average == null) continue;
    const q = run.quotes.get(leg.id);
    const position = book(q, now) ? ' · Live mid ' + fmt((q.bid + q.ask) / 2) +
      ' · ' + ((q.bid + q.ask) / 2 >= average ? 'Above' : 'Below') + ' VWAP' : ' · Waiting for a fresh option book';
    const depth = book(q, now) && q.bidDepth > 0 && q.askDepth > 0 ?
      ' · Visible five-level bids / asks ' + fmt(q.bidDepth, 0) + ' / ' + fmt(q.askDepth, 0) : '';
    indicators.push([label(leg), 'Session premium VWAP ≈ ' + fmt(average) + position + depth]);
  }
  noteCards(el('commentaryNotes'), notes);
  noteCards(el('commentaryIndicators'), indicators.length ? indicators : [['Waiting for indicators', 'Watching for NIFTY and option premium candles.']]);
  const signals = strategies.map(({ id }) => [strategyDisplay(id), signalText(id, now)]);
  el('commentaryStrategies').replaceChildren();
  for (const signal of signals) row(el('commentaryStrategies'), signal);
  el('copyCommentary').onclick = () => copyText(el('copyCommentary'),
    [el('commentaryTime').textContent, ...[...notes, ...indicators, ...signals].map(pair => pair.join(' · '))].join('\n'));
}

function render() {
  const now = Date.now();
  if (active === 'market') renderMarket(now);
  else if (active === 'usage') renderUsage();
  else if (active === 'comparison') renderComparison();
  else if (active === 'live' || active === 'backtest') return;
  else if (active === 'commentary') renderCommentary(now);
  else renderLedger(now);
}

function startIndexFeed(state) {
  state.indexFeed = stream('/api/feed', tick => {
    if (run !== state || !fresh(tick, Date.now()) || tick.trade < (state.spot?.trade || 0)) return;
    state.spot = tick;
    const ticks = state.commentaryTicks;
    if (!ticks.length || tick.at - ticks.at(-1).at >= 1000) {
      ticks.push(tick);
      while (ticks.length > 1 && tick.at - ticks[0].at > 30000) ticks.shift();
    }
    const previous = state.previousSpot;
    const now = Date.now();
    scan(state, tick, now);
    scanOpeningV2(state, now);
    scanSeller(state, tick, previous, now);
    scanV2(state, tick, previous, now);
    scanMomentum(state, tick, now);
    scanExpiryBurst(state, now);
    scanOiWall(state, now);
  }, status => { state.indexStatus = status; });
}

el('connect').onclick = () => {
  if (run) return;
  uiLog('connect');
  const state = run = {
    abort: new AbortController(), quotes: new Map(), v2Flow: new Map(), histories: new Map(), legs: [],
    commentaryTicks: [],
    signals: Object.fromEntries(strategies.map(x => [x.id, {}])),
    chainStatus: 'Loading chain', indexStatus: 'Connecting index feed',
    historyStatus: 'Loading NIFTY candles', optionStatus: 'Waiting for eligible strikes',
  };
  startIndexFeed(state);
  subscribe(state);
  indexLoop(state);
  chainLoop(state);
  el('connect').disabled = true;
  el('stop').disabled = false;
  el('arm').disabled = !!storageError;
  render();
};

el('stop').onclick = () => {
  if (!run) return;
  uiLog('disconnect');
  const state = run;
  run = null;
  state.abort.abort();
  chainView.abort?.abort();
  chainView.snapshot = null;
  chainView.status = '';
  for (const timer of [state.indexTimer, state.chainTimer, state.premiumTimer]) clearTimeout(timer);
  state.indexFeed.close();
  state.optionFeed?.close();
  el('stop').disabled = el('arm').disabled = true;
  el('arm').checked = false;
  el('connect').disabled = false;
  render();
};

el('exit').onclick = () => {
  const p = selectedPosition();
  const q = p && run?.quotes.get(p.id);
  if (p && canExit(p, q, Date.now())) closeTrade(active, q, 'Manual close', p);
  render();
};

const strategyFamily = id => id === 'sweep-v2' ? 'sweep' : id === 'ema-v2' ? 'ema' : id === 'opening-v2' ? 'opening' : id;
const strategyDisplay = id => id === 'sweep' ? 'Failed Breakout V1' :
  id === 'ema' ? 'EMA20 V1' : id === 'opening' ? 'Opening Range V1' : strategies.find(x => x.id === id)?.name;
function selectView(id) {
  active = id;
  el('live').hidden = id !== 'live';
  el('backtest').hidden = id !== 'backtest';
  if (id === 'live') openLive();
  else el('liveArm').checked = false;
  const family = strategyFamily(id);
  if (family in versionByStrategy) versionByStrategy[family] = id;
  for (const button of el('menus').querySelectorAll('button[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === family));
  el('market').hidden = id !== 'market';
  el('usage').hidden = id !== 'usage';
  el('comparison').hidden = id !== 'comparison';
  el('commentary').hidden = id !== 'commentary';
  el('paper').hidden = !ledgers[id];
  if (id === 'usage') usageLoop();
  if (id === 'commentary') loadCommentaryHistory();
  if (window.matchMedia('(max-width: 760px)').matches) setMenu(false);
  render();
}

el('positionSelect').onchange = render;
el('journalFrom').onchange = el('journalThrough').onchange = () => {
  if (!ledgers[active]) return;
  journalDates.set(active, { from: el('journalFrom').value, through: el('journalThrough').value });
  render();
};
el('journalReset').onclick = () => {
  journalDates.delete(active);
  el('journalFrom').dataset.ledger = '';
  render();
};
el('backtestFrom').max = el('backtestThrough').max = calendar.format(Date.now());
el('backtestFrom').value = calendar.format(Date.now() - 6 * 86400000);
el('backtestThrough').value = calendar.format(Date.now());
el('logLevel').onchange = renderDiagnostics;
el('compareFrom').value = calendar.format(Date.now() - 6 * 86400000);
el('compareThrough').value = calendar.format(Date.now());
el('compareFrom').onchange = el('compareThrough').onchange = el('compareRevision').onchange = renderComparison;
el('strategyArm').onchange = () => {
  if (!ledgers[active]) return;
  strategyEnabled[active] = el('strategyArm').checked;
  if (run?.signals[active]) {
    const signal = run.signals[active];
    signal.candidate = null;
    signal.pending = null;
    signal.status = '';
  }
  save();
  render();
};
function setMenu(visible) {
  el('sidebar').hidden = !visible;
  el('menuToggle').setAttribute('aria-expanded', String(visible));
}
el('menuToggle').onclick = () => setMenu(el('sidebar').hidden);
setMenu(!window.matchMedia('(max-width: 760px)').matches);

function menuGroup(title, list) {
  const group = document.createElement('details');
  group.open = true;
  const heading = document.createElement('summary');
  heading.textContent = title;
  group.append(heading);
  for (const item of list) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = item.id === 'sweep' ? 'Failed Breakout' : item.name;
    button.dataset.view = item.id;
    button.setAttribute('aria-pressed', String(item.id === active));
    button.onclick = () => selectView(versionByStrategy[item.id] || item.id);
    group.append(button);
  }
  el('menus').append(group);
}
menuGroup('Market', [{ id: 'market', name: 'Overview' }, { id: 'commentary', name: 'Commentary' }]);
menuGroup('Paper strategies', strategies.filter(x => strategyFamily(x.id) === x.id));
menuGroup('Research', [{ id: 'backtest', name: 'Backtest' }, { id: 'comparison', name: 'Comparison' }]);
menuGroup('Account', [{ id: 'live', name: 'Live orders' }, { id: 'usage', name: 'API usage' }]);

async function changeTokenSetting(action, replacement) {
  if (tokenActionBusy) return;
  tokenActionBusy = true;
  el('tokenMode').disabled = el('tokenUpdate').disabled = el('tokenReplace').disabled = el('tokenSave').disabled = true;
  const target = el('tokenActionStatus');
  target.textContent = action === 'replace' ? 'Verifying token with Dhan…' : action === 'update' ? 'Requesting token update…' : 'Saving…';
  try {
    const response = await fetch('/api/auth/' + action, {
      method: 'POST',
      ...(action === 'replace' ? { headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: replacement }) } : {}),
    });
    const value = await response.json();
    if (!response.ok) throw new Error(value.message || 'Token request failed.');
    if (action === 'replace') {
      el('tokenReplaceForm').hidden = true;
      target.textContent = 'Token verified and saved. Manual renewal is on.';
    } else {
      target.textContent = action === 'update' ? (value.message || 'Token status refreshed.') : 'Scheduling preference saved.';
    }
  } catch (error) { target.textContent = error.message; }
  finally { tokenActionBusy = false; el('tokenSave').disabled = false; await refreshAuthStatus(); }
}
el('tokenMode').onchange = () => changeTokenSetting(el('tokenMode').value);
el('tokenUpdate').onclick = () => {
  if (window.confirm('Update the Dhan access token now? Other apps using the old token may disconnect.')) changeTokenSetting('update');
};
el('tokenReplace').onclick = () => {
  el('tokenReplaceForm').hidden = false;
  el('newDhanToken').focus();
};
el('tokenCancel').onclick = () => {
  el('newDhanToken').value = '';
  el('tokenReplaceForm').hidden = true;
};
el('tokenReplaceForm').onsubmit = event => {
  event.preventDefault();
  if (tokenActionBusy) return;
  const field = el('newDhanToken');
  const replacement = field.value.trim();
  field.value = '';
  if (replacement) changeTokenSetting('replace', replacement);
};
initChainExplorer();
el('reloadArchives').onclick = el('archiveLogDate').onchange = loadArchives;
el('journalRevision').onchange = render;
setInterval(() => { if (active === 'usage' && !el('reloadArchives').disabled) loadArchives(); }, 30000);
loadArchives();
setInterval(render, 750);
setInterval(usageLoop, 5000);
setInterval(refreshAuthStatus, 15000);
refreshAuthStatus();
setInterval(syncOrders, 5000);
syncOrders();
render();
