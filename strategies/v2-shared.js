'use strict';

const v2Ids = ['sweep-v2', 'ema-v2'];
const isV2 = id => v2Ids.includes(id);
const limitsV2 = { positions: 2, entries: 4 };
strategies.push(
  { id: v2Ids[0], name: 'Failed Breakout V2', rule: 'Created to reduce fee-heavy repeat entries. Requires a sweep of a saved session level, a completed reclaim candle, and a premium target that clears costs.' },
  { id: v2Ids[1], name: 'EMA20 V2', rule: 'Created to address distant targets and noisy EMA exits. Requires sustained EMA slope and a pullback near the trigger, then checks reachable premium targets and uses completed-bar EMA invalidation.' },
);

function sessionLevels(context, now, cached) {
  const day = sessionKey(now / 1000);
  const valid = cached?.day === day ? cached : { day };
  if (!valid.prior && context.prior && context.prior.close > 0) {
    const { low, high, close } = context.prior;
    const pivot = (high + low + close) / 3;
    valid.prior = { low, high, close, pivot: round(pivot),
      s1: round(2 * pivot - high), r1: round(2 * pivot - low) };
    valid.priorAt = now;
  }
  if (!valid.opening && context.opening) {
    valid.opening = context.opening;
    valid.openingAt = now;
  }
  return valid;
}

function v2Context(bars, base) {
  const five = fiveMinute(bars);
  if (five.length < 24) return null;
  const ranges = five.slice(-14).map((b, i) => {
    const prev = five[five.length - 15 + i].c;
    return Math.max(b.high - b.low, Math.abs(b.high - prev), Math.abs(b.low - prev));
  });
  const atr = ranges.reduce((sum, value) => sum + value, 0) / ranges.length;
  if (!(atr > 0)) return null;
  let ema = five.slice(0, 20).reduce((sum, x) => sum + x.c, 0) / 20;
  const trail = [ema];
  for (const bar of five.slice(20)) {
    ema += (bar.c - ema) * 2 / 21;
    trail.push(ema);
  }
  return { atr, ema, slope: ema - trail.at(-4), five: five.at(-1), previousEma: trail.at(-2), last: base.last };
}

function scanV2(state, tick, previous, now) {
  const ctx = state.v2, levels = state.sessionLevels;
  if (!ctx?.last || now - ctx.last.t * 1000 > 125000 ||
      levels?.day !== sessionKey(now / 1000) || previous == null) return;
  scanSweepV2(state, tick, previous, now, ctx, levels);
  scanEmaV2(state, now, ctx, levels);
}

function v2EntryBlock(id, ledger, setup, state, quote, now) {
  const positions = ledger.positions || [];
  const today = sessionKey(now / 1000);
  const sameDay = [...positions, ...ledger.journal].filter(p => sessionKey(p.at / 1000) === today);
  if (positions.length >= limitsV2.positions) return 'Two positions already open';
  if (positions.some(p => p.id === quote.id || (p.side === setup.side &&
      Math.abs(p.setup.level - setup.level) <= setup.atr * 0.2))) return 'Equivalent setup already open';
  if (sameDay.length >= limitsV2.entries) return 'Four-entry daily ceiling reached';
  const recent = ledger.journal.find(p => p.side === setup.side && Math.abs(p.setup.level - setup.level) <= setup.atr * 0.2);
  if (recent && now - recent.exitAt < 600000) return 'This level is cooling down after its last trade';
  const distance = Math.abs(state.spot.price - setup.level);
  if (distance > setup.atr * (id === 'ema-v2' ? 0.55 : 0.8)) return 'Price has extended too far from the trigger';
  if (minuteIST(now / 1000) >= 900) return 'V2 entry window ends at 3:00 PM IST';
  const flow = state.v2Flow.get(quote.id);
  if (!flow || flow.count < 2 || now - flow.at > 2500) return 'Waiting for consecutive bid-support updates';
  return '';
}

function v2Exit(id, p, bid, now, state) {
  const hard = exitReason({ ...p, setup: null }, bid, now, state.spot);
  if (hard) return hard;
  const dir = p.side === 'CE' ? 1 : -1;
  const ctx = state.v2;
  const bar = id === 'ema-v2' ? ctx?.five : ctx?.last;
  const seconds = id === 'ema-v2' ? 300 : 60;
  if (!bar || (bar.t + seconds) * 1000 <= p.at || now - (bar.t + seconds) * 1000 > 120000) return '';
  const level = id === 'ema-v2' ? ctx.ema : p.setup.level;
  return (bar.c - level) * dir < -Math.max(2, p.setup.atr * 0.12) ?
    (id === 'ema-v2' ? 'Five-minute EMA invalidation' : 'One-minute level invalidation') : '';
}
