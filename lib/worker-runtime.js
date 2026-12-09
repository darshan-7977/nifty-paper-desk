'use strict';

const ledgers = Object.fromEntries(strategies.map(({ id }) => {
  const ledger = saved.ledgers?.[id] || { position: null, journal: [] };
  if (!Array.isArray(ledger.journal) || (ledger.positions && !Array.isArray(ledger.positions))) {
    throw new Error('Invalid saved paper ledger');
  }
  return [id, ledger];
}));
const strategyEnabled = Object.fromEntries(strategies.map(({ id }) =>
  [id, saved.strategyEnabled?.[id] ?? (id !== 'opening' && !isPrototype(id))]));
let armed = saved.armed === true;
let sessionCache = saved.sessionLevels;
let run, lastMarket;
let mode = 'Starting';
let marketHours = false;
let syncBusy = false, diskError = false, archivedEntries;
const synced = new Set();
const lastLog = new Map();

function uiLog(event) {
  if (Date.now() - (lastLog.get(event) || 0) < 10000) return;
  lastLog.set(event, Date.now());
  fetch('/api/ui-event', { method: 'POST', headers: { 'x-ui-event': event } }).catch(() => {});
}

function save() {
  try {
    persistState({ armed, ledgers, strategyEnabled, sessionLevels: sessionCache });
    archivedEntries = null;
  } catch (cause) {
    diskError = true;
    stopPaperRun();
    const error = new Error('Paper state write failed', { cause });
    error.code = 'PAPER_STATE_WRITE';
    throw error;
  }
}

const engineEntriesAllowed = () => armed && marketHours && !diskError;

function archiveEntry(strategy, trade) {
  return { strategy, trade, key: [strategy, trade.at, trade.id, trade.exitAt || trade.stop].join(':') };
}

async function syncOrders() {
  if (syncBusy || diskError) return;
  syncBusy = true;
  try {
    archivedEntries ||= strategies.flatMap(({ id }) =>
      [...positionsFor(id), ...ledgers[id].journal].map(trade => archiveEntry(id, trade)));
    const pending = archivedEntries.filter(entry => !synced.has(entry.key));
    while (pending.length) {
      const batch = pending.splice(0, 25);
      const response = await fetch('/api/paper-orders', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000),
        body: JSON.stringify(batch.map(({ strategy, trade }) => ({ strategy, trade }))) });
      if (!response.ok) throw new Error('Archive sync failed');
      for (const { key } of batch) synced.add(key);
    }
  } catch { uiLog('order-sync-unavailable'); }
  finally { syncBusy = false; }
}

function configureWorker(settings) {
  if (Object.hasOwn(strategyEnabled, settings?.strategy) && settings.close) {
    const position = positionsFor(settings.strategy).find(p => p.at === settings.close.at && p.id === settings.close.id);
    const quote = position && run?.quotes.get(position.id);
    if (!position || !canExit(position, quote, Date.now())) throw new Error('No fresh executable bid for this position');
    closeTrade(settings.strategy, quote, 'Manual close', position);
    publishStatus();
    return { armed, strategyEnabled };
  }
  if (typeof settings?.armed === 'boolean' && settings.strategy == null) {
    armed = settings.armed;
  } else if (Object.hasOwn(strategyEnabled, settings?.strategy) && typeof settings.enabled === 'boolean') {
    strategyEnabled[settings.strategy] = settings.enabled;
    const signal = run?.signals[settings.strategy];
    if (signal) { signal.candidate = null; signal.pending = null; signal.status = ''; }
  } else throw new TypeError('Invalid settings');
  save();
  publishStatus();
  return { armed, strategyEnabled };
}

function paperSession(now) {
  const weekday = new Date(now + 19800000).getUTCDay();
  const minute = minuteIST(now / 1000);
  return weekday > 0 && weekday < 6 && minute >= 554 && minute < 935;
}

function tradeView(trade) {
  return { id: trade.id, strike: trade.strike, side: trade.side, expiry: trade.expiry, at: trade.at,
    qty: lotQuantity(trade), entry: trade.entry, exit: trade.exit, exitAt: trade.exitAt,
    stop: trade.stop, target: trade.target, reason: trade.reason, setup: trade.setup?.why,
    net: trade.exitAt != null ? tradeNet(trade) : null };
}

function publishStatus() {
  const now = Date.now();
  if (run && fresh(run.spot, now)) {
    lastMarket = { spot: run.spot.price, at: run.spot.at, commentary: commentaryFor(run, now),
      prior: run.context?.prior, opening: run.context?.opening, range: run.sessionRange };
  }
  const rows = strategies.map(({ id }) => {
    const positions = positionsFor(id), journal = ledgers[id].journal;
    const account = paperAccount(journal, positions, now);
    return { id, name: strategyDisplay(id), enabled: strategyEnabled[id], status: run?.signals[id]?.status || '',
      account, positions: positions.map(tradeView), count: journal.length,
      net: journal.reduce((sum, trade) => sum + tradeNet(trade), 0) };
  });
  const trades = strategies.flatMap(({ id }) => ledgers[id].journal.slice(0, 40)
    .map(trade => ({ strategy: strategyDisplay(id), ...tradeView(trade) })))
    .sort((a, b) => b.exitAt - a.exitAt).slice(0, 40);
  publish({ state: { at: now, armed, mode, market: lastMarket, strategies: rows, trades,
    feeds: run ? [run.indexStatus, run.chainStatus, run.optionStatus, run.historyStatus] : [] } });
}

let scheduleBusy = false;
async function schedule() {
  if (scheduleBusy) return;
  scheduleBusy = true;
  try {
    if (diskError) { mode = 'Paper state write failed'; return; }
    marketHours = paperSession(Date.now());
    if (marketHours) {
      const response = await fetch('/api/auth', { signal: AbortSignal.timeout(5000) });
      const auth = await response.json();
      if (!response.ok || !(auth.expiresAt > Date.now())) {
        stopPaperRun();
        mode = 'Waiting for a valid Dhan token';
      } else {
        startPaperRun();
        mode = armed ? 'Running' : 'Watching · new entries paused';
      }
    } else {
      stopPaperRun();
      mode = 'Outside market hours';
    }
  } catch { mode = 'Desk API unavailable'; stopPaperRun(); }
  finally {
    scheduleBusy = false;
    publishStatus();
  }
}

setInterval(schedule, 10000);
setInterval(publishStatus, 5000);
setInterval(syncOrders, 5000);
syncOrders();
schedule();
