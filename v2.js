'use strict';

const v2Ids = ['sweep-v2', 'ema-v2'];
const isV2 = id => v2Ids.includes(id);
const limitsV2 = { positions: 2, entries: 4, risk: 1000, minimumReward: 400 };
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
  const sweep = state.signals[v2Ids[0]], ema = state.signals[v2Ids[1]];
  const threshold = Math.max(2, ctx.atr * 0.12);
  if (sweep.pending && now > sweep.pending.until) sweep.pending = null;
  const anchors = [
    ['CE', levels.prior?.low, 'prior-session low'], ['PE', levels.prior?.high, 'prior-session high'],
    ['CE', levels.opening?.low, 'opening range low'], ['PE', levels.opening?.high, 'opening range high'],
    ['CE', levels.prior?.s1, 'pivot S1'], ['PE', levels.prior?.r1, 'pivot R1'],
  ];
  if (!sweep.pending) {
    for (const [side, level, name] of anchors) {
      if (!Number.isFinite(level)) continue;
      const dir = side === 'CE' ? 1 : -1;
      if ((previous - level) * dir > -threshold && (tick.price - level) * dir <= -threshold) {
        sweep.pending = { side, level, name, at: tick.trade, until: now + 150000 };
        break;
      }
    }
  }
  if (sweep.pending) {
    const p = sweep.pending, dir = p.side === 'CE' ? 1 : -1;
    if (ctx.last.t + 60 > p.at && (ctx.last.c - p.level) * dir >= threshold &&
        (tick.price - p.level) * dir >= threshold) {
      const key = p.side + ':' + p.level + ':' + ctx.last.t;
      if (sweep.used !== key) {
        setCandidate(sweep, p.side, p.level, 'Completed one-minute reclaim of ' + p.name, now, key);
        Object.assign(sweep.candidate, { atr: ctx.atr, bar: { ...ctx.last } });
      }
      sweep.pending = null;
    }
  }
  const b = ctx.five;
  if (!b || sessionKey(b.t) !== levels.day || now - (b.t + 300) * 1000 > 65000) return;
  const side = ctx.slope >= ctx.atr * 0.12 && b.low <= ctx.previousEma && b.c > ctx.ema && b.c > b.o ? 'CE' :
    ctx.slope <= -ctx.atr * 0.12 && b.high >= ctx.previousEma && b.c < ctx.ema && b.c < b.o ? 'PE' : null;
  if (side && ema.used !== b.t) {
    setCandidate(ema, side, round(ctx.ema), 'Five-minute reclaim/rejection with sustained 20 EMA slope', now, b.t);
    Object.assign(ema.candidate, { atr: ctx.atr, emaSlope: ctx.slope, bar: { ...b } });
  }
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

function v2Plan(history, quote, leg, setup, now, extraCosts) {
  const today = sessionKey(now / 1000);
  const bars = history.filter(b => sessionKey(b.t) === today).slice(-30);
  const tail = bars.slice(-3);
  if (tail.length !== 3 || tail[2].t - tail[0].t !== 120 || now - tail[2].t * 1000 > 125000 ||
      tail[2].c <= tail[1].c || tail[2].c <= tail[2].o || quote.price < tail[2].c) {
    return { block: 'Waiting for three recent premium candles and a bullish close' };
  }
  const support = range(bars.slice(-4)).low;
  const stop = round(support - Math.max(0.05, (quote.ask - quote.bid) / 2));
  const entry = round(quote.ask), quantity = leg.paper_lot_size;
  const risk = entry - stop, costs = 40 + extraCosts;
  const rupeeRisk = risk * quantity + costs;
  if (!(stop > 0 && risk > Math.max(0.5, quote.ask - quote.bid) && stop < quote.bid)) {
    return { block: 'Premium support does not give a valid stop' };
  }
  if (rupeeRisk > limitsV2.risk) return { block: 'Planned one-lot loss exceeds ₹1,000 including costs' };
  const swings = bars.filter((b, i) => i > 0 && i < bars.length - 1 &&
    b.h > bars[i - 1].h && b.h >= bars[i + 1].h && b.h > entry + 0.05);
  const ceiling = Math.min(...swings.map(b => b.h));
  const minutes = 925 - minuteIST(now / 1000);
  const move = setup.atr * Math.abs(leg.greeks.delta) * Math.sqrt(Math.min(6, minutes / 5));
  const targets = [ceiling - 0.05, entry + move, entry + (2 * rupeeRisk + costs) / quantity];
  const target = Math.floor(Math.min(...targets) * 20) / 20;
  const netReward = (target - entry) * quantity - costs;
  const netRR = netReward / rupeeRisk;
  if (!(netReward >= limitsV2.minimumReward && netRR >= 1.5)) {
    return { block: 'Reachable target fails ₹400 net reward or 1.5× net reward/risk' };
  }
  const source = targets.indexOf(Math.min(...targets));
  return { stop, target, support, rupeeRisk, netReward, netRR,
    stopWhy: 'Below recent premium support with a spread buffer',
    targetWhy: ['Below nearest confirmed intraday premium swing', 'Capped by NIFTY five-minute volatility, delta and time left',
      'Two times planned loss after estimated costs'][source] };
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
