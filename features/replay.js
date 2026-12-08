'use strict';

// This is an underlying-price study. Historical candles cannot reproduce option books or execution.
function replayEma(raw, from, through, now = Date.now()) {
  const minuteBars = candles(raw, now);
  const five = fiveMinute(minuteBars);
  const beforeCutoff = bar => minuteIST(bar.t) <= 920;
  const results = [];
  const getDay = ts => new Date((ts + 19800) * 1000).toISOString().slice(0, 10);
  for (const version of ['V1', 'V2']) {
    let position, pending, ema, emaTrail = [], previous;
    const stats = { version, signals: 0, trades: [], skipped: 0 };
    for (let i = 0; i < five.length; i++) {
      const bar = five[i], day = getDay(bar.t), completeAt = (bar.t + 300) * 1000;
      const inRange = day >= from && day <= through;
      const adjacent = previous?.t + 300 === bar.t;
      if (pending) {
        if (adjacent && inRange && beforeCutoff(bar)) {
          if (pending.type === 'entry') {
            if ((bar.o - pending.level) * pending.direction > 0) {
              position = { entryAt: bar.t, entry: bar.o, direction: pending.direction, level: pending.level };
            } else stats.skipped++;
          } else if (position) {
            stats.trades.push(replayClose(position, bar.t, bar.o, pending.reason));
            position = null;
          }
        } else if (pending.type === 'entry') stats.skipped++;
        pending = null;
      }
      if (position && ((!adjacent && i > 0) || !inRange)) {
        stats.trades.push(replayClose(position, previous.t + 300, previous.c, 'Session end / data gap'));
        position = null;
      }
      const previousEma = ema;
      if (i === 19) ema = five.slice(0, 20).reduce((sum, b) => sum + b.c, 0) / 20;
      else if (i >= 20) ema += (bar.c - ema) * 2 / 21;
      if (ema != null) emaTrail.push(ema);
      const atr = i >= 14 ? five.slice(i - 13, i + 1).reduce((sum, b, index) => {
        const close = five[i - 14 + index].c;
        return sum + Math.max(b.high - b.low, Math.abs(b.high - close), Math.abs(b.low - close));
      }, 0) / 14 : 0;
      if (position && minuteIST(bar.t) >= 920) {
        stats.trades.push(replayClose(position, bar.t + 300, bar.c, 'Session cutoff'));
        position = null;
      } else if (position) {
        const stop = version === 'V1' ? position.level : ema;
        const margin = version === 'V1' ? 3 : Math.max(2, atr * 0.12);
        if ((bar.c - stop) * position.direction < -margin) pending = { type: 'exit', reason: 'Bar-close invalidation' };
      } else if (inRange && adjacent && previousEma != null && minuteIST(bar.t + 300) < (version === 'V1' ? 915 : 900)) {
        const threshold = version === 'V1' ? 0 : atr * 0.12;
        const slope = version === 'V1' ? ema - previousEma : ema - emaTrail.at(-4);
        const up = slope > 0 && slope >= threshold && bar.low <= previousEma && bar.c > ema && bar.c > bar.o;
        const down = slope < 0 && -slope >= threshold && bar.high >= previousEma && bar.c < ema && bar.c < bar.o;
        if (up || down) {
          stats.signals++;
          pending = { type: 'entry', direction: up ? 1 : -1, level: ema };
        }
      }
      // Never carry a proxy position through a missing session boundary.
      const next = five[i + 1];
      if (position && (!next || next.t - bar.t !== 300)) {
        stats.trades.push(replayClose(position, completeAt / 1000, bar.c, 'Session end / data gap'));
        position = null;
      }
      previous = bar;
    }
    if (pending?.type === 'entry') stats.skipped++;
    results.push(stats);
  }
  return { results, sessions: new Set(five.map(bar => getDay(bar.t)).filter(day => day >= from && day <= through)).size };
}

function replayClose(position, exitAt, exit, reason) {
  return { ...position, exitAt, exit, points: round((exit - position.entry) * position.direction), reason };
}

el('backtestForm').onsubmit = async event => {
  event.preventDefault();
  const from = el('backtestFrom').value, through = el('backtestThrough').value;
  const status = el('backtestStatus'), button = el('runBacktest');
  const error = checkDates(from, through, calendar.format(Date.now()), 31);
  if (error) { status.textContent = error; return; }
  button.disabled = true;
  status.textContent = 'Loading historical NIFTY candles…';
  el('backtestTotals').replaceChildren();
  el('backtestRows').replaceChildren();
  try {
    const raw = await post({ abort: new AbortController() }, 'backtest', { 'x-from': from, 'x-through': through });
    const result = replayEma(raw, from, through);
    status.textContent = result.sessions ? result.sessions + ' trading sessions with completed candles. Results are NIFTY points.' :
      'No completed trading sessions were returned for this range.';
    for (const stats of result.results) {
      const pts = stats.trades.reduce((sum, trade) => sum + trade.points, 0);
      row(el('backtestTotals'), [stats.version, stats.signals, stats.trades.length,
        stats.trades.filter(t => t.points > 0).length, fmt(pts), stats.skipped]);
      for (const trade of stats.trades) row(el('backtestRows'), [stats.version, trade.direction > 0 ? 'CE bias' : 'PE bias',
        stamp(trade.entryAt * 1000), stamp(trade.exitAt * 1000), fmt(trade.points), trade.reason]);
    }
  } catch (cause) {
    status.textContent = cause.message || 'Historical data request failed.';
  } finally { button.disabled = false; }
};
