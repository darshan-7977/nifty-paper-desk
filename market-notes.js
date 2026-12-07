'use strict';

function premiumVwap(bars, now) {
  let volume = 0, turnover = 0;
  for (const b of bars) {
    if (sessionKey(b.t) !== sessionKey(now / 1000) || !(b.volume > 0)) continue;
    volume += b.volume;
    turnover += (b.h + b.l + b.c) / 3 * b.volume;
  }
  return volume ? turnover / volume : null;
}

function commentaryFor(state, now) {
  if (!state?.spot || !fresh(state.spot, now)) return [['Feed', 'Waiting for fresh NIFTY ticks.']];
  const candle = state.commentaryBars?.at(-1);
  if (!candle || now - (candle.t + 300) * 1000 > 120000) return [['Candles', 'Waiting for a recent completed five-minute candle.']];
  const lines = [];
  const last = state.commentaryBars.slice(-3);
  const atr = state.v2?.atr;
  const size = candle.high - candle.low;
  const body = candle.c - candle.o;
  const points = n => Math.abs(n).toFixed(1);
  const openingBar = state.commentaryBars[0];
  if (minuteIST(openingBar.t) === 555 && atr && Math.abs(openingBar.c - openingBar.o) >= atr) {
    const openingBody = openingBar.c - openingBar.o;
    lines.push(['Opening move', 'The first five-minute candle was ' +
      (openingBody < 0 ? 'red' : 'green') + ' with a ' + points(openingBody) + '-point body.']);
  }
  if (atr && size >= 1.6 * atr && Math.abs(body) >= size * 0.6) {
    lines.push(['Impulse', 'The latest five-minute candle moved ' + points(body) + ' points ' +
      (body > 0 ? 'up' : 'down') + ' from open to close with a ' + points(size) + '-point range.']);
  }
  if (last.length === 3) {
    const [a,b,c] = last;
    const higherHigh = a.high < b.high && b.high < c.high;
    const higherLow = a.low < b.low && b.low < c.low;
    const lowerHigh = a.high > b.high && b.high > c.high;
    const lowerLow = a.low > b.low && b.low > c.low;
    if (higherHigh && higherLow) lines.push(['Structure', 'Three completed candles are making higher highs and higher lows.']);
    else if (lowerHigh && lowerLow) lines.push(['Structure', 'Three completed candles are making lower highs and lower lows.']);
    else if (atr && lowerHigh && Math.max(a.low,b.low,c.low) - Math.min(a.low,b.low,c.low) <= 0.3 * atr) {
      lines.push(['Compression', 'Lower highs are pressing against a roughly flat floor. This resembles a descending triangle. A close below the floor would confirm a break.']);
    } else if (atr && higherLow && Math.max(a.high,b.high,c.high) - Math.min(a.high,b.high,c.high) <= 0.3 * atr) {
      lines.push(['Compression', 'Higher lows are pressing against a roughly flat ceiling. This resembles an ascending triangle. A close above the ceiling would confirm a break.']);
    } else lines.push(['Structure', 'The recent highs and lows are mixed. Price is rotating inside ' +
      Math.min(...last.map(x=>x.low)).toFixed(2) + '–' + Math.max(...last.map(x=>x.high)).toFixed(2) + '.']);
  }
  if (size > 0 && Math.abs(body) > size * 0.45) lines.push(['Candle pressure',
    body > 0 ? 'The latest candle closed above its open with a substantial body, consistent with buying pressure in that interval.' :
      'The latest candle closed below its open with a substantial body, consistent with selling pressure in that interval.']);
  const opening = state.context?.opening, prior = state.context?.prior, live = state.spot.price;
  for (const [label, levels] of [['Opening range', opening], ['Prior session', prior]]) {
    if (!levels) continue;
    if (candle.low < levels.low && candle.c > levels.low) lines.push([label, 'Price swept below the low and closed back above it. This is a failed-break candidate.']);
    else if (candle.high > levels.high && candle.c < levels.high) lines.push([label, 'Price swept above the high and closed back inside. This is a failed-break candidate.']);
    else if (live > levels.high || live < levels.low) lines.push([label, 'Spot is ' + (live > levels.high ? 'above the high' : 'below the low') + '.']);
  }
  if (atr && state.commentaryTicks?.length > 2) {
    const ticks = state.commentaryTicks;
    const move = live - ticks[0].price;
    if (now - ticks[0].at >= 5000 && Math.abs(move) >= Math.max(6, atr * 0.55)) {
      lines.unshift(['Live move', 'NIFTY moved ' + points(move) + ' points ' + (move > 0 ? 'up' : 'down') +
        ' over ' + Math.round((now - ticks[0].at) / 1000) + ' seconds. The feed shows the move. Its cause is unverified.']);
    }
  }
  return lines;
}

function entryDebit(p) { return round(p.entry * lotQuantity(p) + (p.brokerage || 0) / 2); }

function capitalSummary(positions, trades) {
  const events = [];
  for (const p of [...positions, ...trades]) {
    if (!Number.isFinite(p.at)) continue;
    const debit = entryDebit(p);
    events.push({ at: p.at, change: debit });
    if (Number.isFinite(p.exitAt)) events.push({ at: p.exitAt, change: -debit });
  }
  let outstanding = 0, peak = 0;
  for (const event of events.sort((a,b) => a.at - b.at || a.change - b.change)) {
    outstanding += event.change;
    peak = Math.max(peak, outstanding);
  }
  return { current: round(positions.reduce((sum,p) => sum + entryDebit(p),0)), peak: round(peak) };
}
