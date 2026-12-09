'use strict';

const timelineIntervals = { '5': 5, '10': 10, '15': 15, '30': 30, '60': 60, day: 375, week: 375 };
let timelineRange, timelineSource, timelineBusy, shownSource, shownInterval;

function commentaryPeriods(bars, mode, now) {
  const interval = timelineIntervals[mode];
  const groups = new Map();
  for (const b of bars) {
    const day = sessionKey(b.t);
    const offset = minuteIST(b.t) - 555;
    if (offset < 0 || offset >= 375) continue;
    const weekday = new Date(day * 86400000).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const monday = day - (weekday + 6) % 7;
    const index = Math.floor(offset / interval);
    const key = mode === 'week' ? monday : day * 100 + index;
    const end = mode === 'week' ? (monday + 4) * 86400000 + 930 * 60000 - 19800000 :
      (day * 86400 + (555 + (index + 1) * interval) * 60 - 19800) * 1000;
    if (end > now || (mode !== 'week' && (index + 1) * interval > 375)) continue;
    const saved = groups.get(key) || { end, first: b.t, last: b.t, days: new Set(), count: 0, open: b.o, high: b.h, low: b.l };
    saved.high = Math.max(saved.high, b.h);
    saved.low = Math.min(saved.low, b.l);
    saved.close = b.c;
    saved.last = b.t;
    saved.days.add(day);
    saved.count++;
    groups.set(key, saved);
  }
  return [...groups.values()].filter(x => mode === 'week' ? x.days.size >= 3 && x.count >= 300 * x.days.size :
    mode === 'day' ? x.count >= 300 : x.count === interval && x.last - x.first === (interval - 1) * 60);
}

function commentarySentence(bar, before, earlier) {
  const extent = bar.high - bar.low;
  const move = bar.close - bar.open;
  const pts = x => Math.abs(x).toFixed(1);
  if (before && bar.low < before.low && bar.close > before.low && move > 0) {
    return 'NIFTY swept below the previous low of ' + fmt(before.low) + ' and closed back above it. The downside break failed on this bar.';
  }
  if (before && bar.high > before.high && bar.close < before.high && move < 0) {
    return 'Price poked above ' + fmt(before.high) + ' but closed back below it. The upper level is still a reference.';
  }
  if (before && earlier && earlier.high > before.high && before.high > bar.high &&
      Math.max(earlier.low, before.low, bar.low) - Math.min(earlier.low, before.low, bar.low) <= Math.max(2, extent * 0.20)) {
    return 'Lower highs are pressing against a roughly flat floor near ' + fmt(bar.low) + '. A break below the floor would confirm downside expansion.';
  }
  if (before && earlier && earlier.low < before.low && before.low < bar.low &&
      Math.max(earlier.high, before.high, bar.high) - Math.min(earlier.high, before.high, bar.high) <= Math.max(2, extent * 0.20)) {
    return 'Higher lows are pressing against a roughly flat ceiling near ' + fmt(bar.high) + '. A close above it would confirm upside expansion.';
  }
  if (before && bar.high > before.high && bar.low > before.low) return 'NIFTY made a higher high and a higher low, closing at ' + fmt(bar.close) + '.';
  if (before && bar.high < before.high && bar.low < before.low) return 'NIFTY made a lower high and a lower low, closing at ' + fmt(bar.close) + '.';
  if (extent > 0 && Math.abs(move) >= extent * 0.65) {
    return 'NIFTY closed ' + (move > 0 ? 'higher' : 'lower') + ' by ' + pts(move) +
      ' points from open, with a substantial candle body and a ' + pts(extent) + '-point range.';
  }
  if (before && bar.high <= before.high && bar.low >= before.low) {
    return 'This candle stayed inside the previous range. Watch ' + fmt(before.low) + ' and ' + fmt(before.high) + ' for the next break.';
  }
  return 'Price rotated between ' + fmt(bar.low) + ' and ' + fmt(bar.high) + ', closing at ' + fmt(bar.close) +
    '. The range remains the clearest reference for a break.';
}

function commentarySections(bar, before, earlier) {
  const move = bar.close - bar.open;
  const direction = move === 0 ? 'flat' : (move > 0 ? '+' : '−') + fmt(Math.abs(move)) + ' points from open';
  const width = bar.high - bar.low;
  const finish = !width ? 'at its only traded level' : (bar.close - bar.low) / width >= 0.75 ? 'near the high' :
    (bar.close - bar.low) / width <= 0.25 ? 'near the low' : 'inside the range';
  const low = before ? Math.min(bar.low, before.low) : bar.low;
  const high = before ? Math.max(bar.high, before.high) : bar.high;
  return [
    ['Price action', commentarySentence(bar, before, earlier)],
    ['Range and close', 'Open ' + fmt(bar.open) + ', high ' + fmt(bar.high) + ', low ' + fmt(bar.low) +
      ', close ' + fmt(bar.close) + ' (' + direction + '). Finished ' + finish +
      (before ? ' after a ' + fmt(width) + '-point range versus ' + fmt(before.high - before.low) + ' in the previous interval.' : '.')],
    ['Levels to watch', 'A completed close above ' + fmt(high) + ' would break the recent ceiling. A close below ' +
      fmt(low) + ' would break the recent floor.'],
  ];
}

function appendCommentaryLine(target, heading, detail) {
  const line = document.createElement('p');
  const label = document.createElement('strong');
  label.textContent = heading + ' ';
  line.append(label, detail);
  target.append(line);
}

async function loadCommentaryHistory() {
  const now = Date.now(), day = calendar.format(now);
  if (timelineBusy || timelineRange === day) return;
  timelineBusy = true;
  try {
    const from = calendar.format(now - 21 * 86400000);
    const data = await post({ abort: new AbortController() }, 'backtest', { 'x-from': from, 'x-through': day });
    timelineSource = candles(data, now);
    timelineRange = day;
    if (active === 'commentary') renderTimeline(now);
  } catch {
    el('timelineStatus').textContent = 'Extended history unavailable. Using the candles already loaded in this session.';
  } finally { timelineBusy = false; }
}

function renderTimeline(now) {
  const mode = el('commentInterval').value;
  const live = run?.timelineBars;
  const signature = [timelineSource?.length, timelineSource?.at(-1)?.t, live?.length, live?.at(-1)?.t, Math.floor(now / 15000), archiveRevision].join('|');
  if (signature === shownSource && mode === shownInterval) return;
  shownSource = signature;
  shownInterval = mode;
  const bars = [...new Map([...(timelineSource || []), ...(live || [])].map(b => [b.t, b])).values()].sort((a,b) => a.t - b.t);
  const periods = commentaryPeriods(bars, mode, now);
  const notes = periods.map((bar, i) => ({ bar, sections: commentarySections(bar, periods[i - 1], periods[i - 2]) }));
  const target = el('commentTimeline');
  const scrollTop = target.scrollTop;
  const saved = strategies.flatMap(({ id }) => displayJournal(id).map(trade => ({ id, trade })));
  target.replaceChildren();
  for (const { bar, sections } of notes.slice(-150).reverse()) {
    const item = document.createElement('li');
    const time = document.createElement('time');
    time.textContent = stamp(bar.end);
    const note = document.createElement('div');
    for (const [heading, detail] of sections) appendCommentaryLine(note, heading, detail);
    const within = ms => ms >= bar.first * 1000 && ms < bar.end &&
      bar.days.has(sessionKey(ms / 1000));
    const trades = saved.flatMap(({ id, trade }) => {
      const name = strategyDisplay(id) + ' ' + fmt(trade.strike, 0) + ' ' + trade.side;
      return [
        ...(within(trade.at) ? [{ at: trade.at, text: name + ' bought at ' + money(trade.entry) }] : []),
        ...(within(trade.exitAt) ? [{ at: trade.exitAt, text: name + ' closed for ' + money(tradeNet(trade)) +
          ' (' + trade.reason + ')' }] : []),
      ];
    }).sort((a, b) => a.at - b.at);
    if (trades.length) appendCommentaryLine(note, 'Paper activity', trades.map(({ at, text }) =>
      clock.format(at) + ' ' + text).join(' · '));
    item.append(time, note);
    target.append(item);
  }
  target.scrollTop = scrollTop;
  el('timelineStatus').textContent = notes.length ? 'Completed intervals · Latest first' :
    'No completed intervals yet. Connect data or wait for the historical candles.';
}
el('commentInterval').onchange = () => renderTimeline(Date.now());
