'use strict';

const dayMs = 86400000;
const maximumReplayDays = 1827;
const replayDay = ts => new Date((ts + 19800) * 1000).toISOString().slice(0, 10);
const isoDay = ms => new Date(ms).toISOString().slice(0, 10);

function replayEarliest(today) {
  const year = Number(today.slice(0, 4)) - 5;
  const candidate = year + today.slice(4);
  return parseDay(candidate) == null ? year + '-02-28' : candidate;
}

// Use completed minute closes only. A candle's internal path and the option execution book are unknown.
async function replayStrategy(bars, selection, from, through, reference = {}, control = {}) {
  const signals = Object.fromEntries(strategies.map(({ id }) => [id, {}]));
  const state = { signals };
  const result = { sessions: 0, covered: 0, signals: 0, trades: [] };
  let date, days = [], current = [], five = [], minuteGroup = [], ema, previousEma, pending, position, previous;
  let used, previousContextSize = -1, points = 0, cutoffReached = false, covered = false;
  const expiries = new Set(reference.expiryDays || []);
  const snapshots = (reference.oiSnapshots || []).slice().sort((a, b) => a.t - b.t);
  let snapshotIndex = -1, summary;
  const finish = (time, price, reason) => {
    const realized = round((price - position.entry) * position.dir);
    points += realized;
    result.trades.push({ ...position, exitAt: time, points: realized, reason });
    position = null;
  };
  let processed = 0;
  for (const bar of bars) {
    if (++processed % 5000 === 0) {
      control.progress?.(processed, bars.length);
      await new Promise(resolve => setTimeout(resolve, 0));
      if (control.signal?.aborted) throw new Error('Replay cancelled.');
    }
    const day = replayDay(bar.t);
    if (day > through) break;
    if (date !== day) {
      if (position && previous) finish(previous.t + 60, previous.c, 'End of available session');
      if (current.length) {
        days.push(current);
        days = days.slice(-3);
      }
      date = day; current = []; minuteGroup = []; pending = null; cutoffReached = false; covered = false;
      state.previousSpot = undefined;
      state.sessionLevels = undefined;
      state.momentum = state.v2 = null;
      state.expiry = expiries.has(day) ? day : null;
      previousContextSize = -1;
      for (const { id } of strategies) signals[id] = {};
      const prior = days.at(-1);
      summary = prior && { ...range(prior), close: prior.at(-1).c };
      if (day >= from) result.sessions++;
    }
    const now = (bar.t + 60) * 1000;
    if (position && previous && previous.t + 60 !== bar.t) finish(previous.t + 60, previous.c, 'Data gap');
    if (pending && previous?.t + 60 === bar.t && !position) {
      if ((bar.o - (pending.trigger ?? pending.level)) * pending.dir > 0 &&
            (pending.trigger == null || (bar.o - pending.level) * pending.dir <= pending.atr * 1.10)) position = {
        side: pending.side, dir: pending.dir, entry: bar.o, entryAt: bar.t, level: pending.level, setup: pending.why,
      };
    }
    pending = null;
    current.push(bar);
    minuteGroup = minuteGroup.filter(x => Math.floor(x.t / 300) === Math.floor(bar.t / 300));
    minuteGroup.push(bar);
    let freshFive = false;
    if (minuteGroup.length === 5 && (bar.t + 60) % 300 === 0) {
      const next = fiveMinute(minuteGroup)[0];
      five.push(next);
      previousEma = ema;
      if (five.length === 20) ema = five.reduce((total, b) => total + b.c, 0) / 20;
      else if (five.length > 20) ema += (next.c - ema) * 2 / 21;
      freshFive = true;
    }
    const recent = current.slice(-3);
    const opening = current.filter(x => minuteIST(x.t) < 570);
    state.context = { last: bar, recent: recent.length === 3 && recent[2].t - recent[0].t === 120 ? range(recent) : null,
      prior: summary, opening: opening.length === 15 ? range(opening) : null, five: five.at(-1),
      previousFive: five.at(-2), ema, previousEma };
    if (day >= from && selection.input === 'oi') {
      while (snapshotIndex + 1 < snapshots.length && snapshots[snapshotIndex + 1].t * 1000 <= now) snapshotIndex++;
      const snapshot = snapshots[snapshotIndex];
      const valid = snapshot && now - snapshot.t * 1000 <= 25000;
      state.seller = valid ? snapshot : null;
      state.chainAt = valid ? snapshot.t * 1000 : 0;
    }
    const hasInput = !selection.input || (selection.input === 'expiry' ? Boolean(state.expiry) : Boolean(state.seller));
    if (day >= from && hasInput && !covered) { result.covered++; covered = true; }
    if (position && ((bar.c - position.level) * position.dir < -3 || minuteIST(bar.t + 60) >= 925)) {
      finish(bar.t + 60, bar.c, minuteIST(bar.t + 60) >= 925 ? 'Session cutoff' : 'Signal level invalidated');
    }
    if (minuteIST(bar.t + 60) >= 925) cutoffReached = true;
    if (day >= from && hasInput && !cutoffReached) {
      if (isV2(selection.id)) {
        if (freshFive || previousContextSize === -1) state.v2 = v2Context([...days.flat(), ...current], state.context);
        if (state.v2) state.v2.last = bar;
        state.sessionLevels = sessionLevels(state.context, now, state.sessionLevels);
      }
      if (selection.id === 'momentum' && freshFive) state.momentum = momentumContext([...days.flat(), ...current], now);
      if (selection.id === 'expiry-burst' && freshFive) state.burstContext = burstContext(five);
      const tick = { price: bar.c, trade: bar.t + 59 };
      const previousSpot = state.previousSpot;
      const id = selection.id;
      const ordinary = ['sweep', 'retest', 'opening', 'ema'].includes(id);
      if (ordinary) scan(state, tick, now);
      else {
        state.previousSpot = tick.price;
        if (id === 'opening-v2') {
          if (freshFive) state.openingV2 = opening15Context(five.slice(-75), now);
          scanOpeningV2(state, now);
        }
        else if (isV2(id)) scanV2(state, tick, previousSpot, now);
        else if (id === 'momentum') scanMomentum(state, tick, now);
        else if (id === 'oi-seller') scanSeller(state, tick, previousSpot, now);
        else if (id === 'oi-wall') scanOiWall(state, now);
        else if (id === 'expiry-burst') scanExpiryBurst(state, now);
      }
      const candidate = signals[id].candidate;
      const cutoff = isV2(id) || id === 'expiry-burst' ? 900 : 915;
      if (candidate && candidate !== used && now <= candidate.until && minuteIST(bar.t + 60) >= 556 &&
          minuteIST(bar.t + 60) < cutoff) {
        used = candidate;
        result.signals++;
        const dir = candidate.side === 'CE' ? 1 : -1;
        if (!position) pending = { ...candidate, dir };
      }
      previousContextSize = current.length;
    }
    if (!hasInput) state.previousSpot = undefined;
    previous = bar;
  }
  if (position && previous) finish(previous.t + 60, previous.c, 'End of available session');
  return { ...result, points: round(points) };
}

let replayAbort;
const familySelect = el('backtestStrategy'), versionSelect = el('backtestVersion');
const replayFamilies = [...new Set(replayVersions.map(x => x.family))];
familySelect.replaceChildren(...replayFamilies.map(family => {
  const spec = replayVersions.find(item => item.family === family);
  const name = strategies.find(item => item.id === spec.id)?.name || family;
  return new Option(name, family);
}));
familySelect.value = 'ema20';

function updateReplayOptions() {
  const options = replayVersions.filter(item => item.family === familySelect.value);
  versionSelect.replaceChildren(...options.map(item => new Option(item.version + ' · revision ' + item.revision, item.id)));
  el('backtestReferenceWrap').hidden = !options.some(item => item.input);
}
familySelect.onchange = updateReplayOptions;
updateReplayOptions();
el('cancelBacktest').onclick = () => replayAbort?.abort();

async function replayReference(file, type) {
  if (!file || file.size > 8 * 1024 * 1024) throw new Error('Provide a historical context JSON file up to 8 MB.');
  const raw = JSON.parse(await file.text());
  if (type === 'expiry') {
    if (!Array.isArray(raw.expiryDays) || !raw.expiryDays.length || raw.expiryDays.some(d => parseDay(d) == null)) {
      throw new Error('Provide verified exchange expiry dates in expiryDays.');
    }
    return { expiryDays: raw.expiryDays };
  }
  const validWall = wall => wall && Number.isFinite(wall.level) && wall.level > 0 && Number.isFinite(wall.oi) && wall.oi >= 0;
  if (!Array.isArray(raw.oiSnapshots) || !raw.oiSnapshots.length || raw.oiSnapshots.some(x => !x ||
      !Number.isSafeInteger(x.t) || x.t < 1 || x.t > 9999999999 ||
      !Array.isArray(x.support) || !x.support.every(validWall) || !Array.isArray(x.resistance) || !x.resistance.every(validWall) ||
      !(x.pcr == null || (Number.isFinite(x.pcr) && x.pcr >= 0)))) throw new Error('Provide timestamped historical OI wall snapshots.');
  return { oiSnapshots: raw.oiSnapshots };
}

async function saveReplayRun(payload) {
  const response = await fetch('/api/backtest-runs', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000), body: JSON.stringify(payload) });
  if (!response.ok) throw new Error('Could not save the backtest record.');
  return (await response.json()).runId;
}

el('backtestForm').onsubmit = async event => {
  event.preventDefault();
  if (replayAbort) return;
  const from = el('backtestFrom').value, through = el('backtestThrough').value;
  const selection = replayVersions.find(item => item.id === versionSelect.value);
  const status = el('backtestStatus'), button = el('runBacktest');
  const today = calendar.format(Date.now());
  const earliest = replayEarliest(today);
  const error = checkDates(from, through, today, maximumReplayDays);
  if (!selection || error || from < earliest) {
    status.textContent = error || (!selection ? 'Choose a strategy version.' : 'Dhan history starts at most five calendar years back (' + displayDay(earliest) + ').');
    return;
  }
  button.disabled = true;
  el('cancelBacktest').disabled = false;
  el('backtestTotals').replaceChildren();
  el('backtestRows').replaceChildren();
  const abort = replayAbort = new AbortController();
  const record = { id: selection.id, from, through };
  let started;
  try {
    status.textContent = 'Preparing replay…';
    const reference = selection.input ? await replayReference(el('backtestReference').files[0], selection.input) : {};
    started = await saveReplayRun({ ...record, outcome: 'started' });
    const byTime = new Map();
    const final = parseDay(through), fromMs = parseDay(from);
    for (let cursor = fromMs; cursor <= final; cursor += 30 * dayMs) {
      const to = isoDay(Math.min(cursor + 29 * dayMs, final));
      status.textContent = 'Downloading candles through ' + displayDay(to) + '…';
      const data = await post({ abort }, 'backtest', { 'x-from': isoDay(cursor), 'x-through': to });
      for (const bar of candles(data, Date.now())) byTime.set(bar.t, bar);
    }
    const result = await replayStrategy([...byTime.values()].sort((a,b) => a.t - b.t), selection, from, through, reference, {
      signal: abort.signal, progress: (done, total) => { status.textContent = 'Replaying ' + Math.floor(done / total * 100) + '%…'; },
    });
    const runId = await saveReplayRun({ ...record, started, outcome: 'completed', sessions: result.sessions,
      covered: result.covered, signals: result.signals, trades: result.trades.length, points: result.points });
    status.textContent = result.covered + ' / ' + result.sessions + ' sessions with required inputs · ' +
      (result.trades.length > 500 ? 'Showing latest 500 trades · ' : '') + 'Run ' + runId;
    row(el('backtestTotals'), [selection.version, result.signals, result.trades.length,
      result.trades.filter(trade => trade.points > 0).length, fmt(result.points)]);
    const newest = [...result.trades].sort((a, b) => b.exitAt - a.exitAt || b.entryAt - a.entryAt);
    for (const trade of newest.slice(0, 500)) row(el('backtestRows'), [trade.side,
      stamp(trade.entryAt * 1000), stamp(trade.exitAt * 1000), fmt(trade.points), trade.setup, trade.reason]);
  } catch (cause) {
    let message = abort.signal.aborted ? 'Replay cancelled.' : cause.message || 'Historical data request failed.';
    if (started) {
      try { await saveReplayRun({ ...record, started, outcome: abort.signal.aborted ? 'cancelled' : 'failed' }); }
      catch { message += ' The final run status could not be saved.'; }
    }
    status.textContent = message;
  } finally { replayAbort = null; el('cancelBacktest').disabled = true; button.disabled = false; }
};
el('backtestFrom').min = replayEarliest(calendar.format(Date.now()));
