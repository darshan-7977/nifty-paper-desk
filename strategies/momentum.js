'use strict';

const momentumId = 'momentum';
const momentumCapital = 25000;
const momentumRisk = 500;
const momentumDailyLoss = 1000;
strategies.push({
  id: momentumId, name: 'Intraday Momentum',
  rule: 'Trades a confirmed five-minute breakout or a retest of a historical level or a tight 30-minute range. One lot, up to two entries per day, and a trailing stop. The opening range is optional context.',
});

function momentumContext(bars, now) {
  const five = fiveMinute(bars);
  if (five.length < 24) return null;
  const day = sessionKey(now / 1000);
  const today = five.filter(b => sessionKey(b.t) === day);
  const previous = new Map();
  for (const b of bars) {
    const key = sessionKey(b.t);
    if (key >= day) continue;
    const session = previous.get(key) || { high: b.h, low: b.l };
    session.high = Math.max(session.high, b.h);
    session.low = Math.min(session.low, b.l);
    previous.set(key, session);
  }
  const levels = [...previous.values()].slice(-3).reverse()
    .map((session, index) => ({ ...session, name: 'prior session ' + (index + 1) }));
  const b = today.at(-1);
  const consolidation = today.slice(-7, -1);
  const atr = five.slice(-15, -1).reduce((sum, bar, i) => {
    const prev = five[five.length - 16 + i].c;
    return sum + Math.max(bar.high - bar.low, Math.abs(bar.high - prev), Math.abs(bar.low - prev));
  }, 0) / 14;
  if (!(atr > 0)) return null;
  if (consolidation.length === 6 && consolidation.at(-1).t - consolidation[0].t === 1500) {
    const low = Math.min(...consolidation.map(x => x.low));
    const high = Math.max(...consolidation.map(x => x.high));
    if (high - low <= 3 * atr) levels.push({ low, high, name: '30-minute consolidation' });
  }
  const ema = length => five.slice(length).reduce((value, bar) => value + 2 / (length + 1) * (bar.c - value),
    five.slice(0, length).reduce((sum, bar) => sum + bar.c, 0) / length);
  const moves = five.slice(1).map((bar, i) => bar.c - five[i].c);
  let gain = moves.slice(0, 14).reduce((sum, x) => sum + Math.max(0, x), 0) / 14;
  let loss = moves.slice(0, 14).reduce((sum, x) => sum + Math.max(0, -x), 0) / 14;
  for (const move of moves.slice(14)) {
    gain = (13 * gain + Math.max(0, move)) / 14;
    loss = (13 * loss + Math.max(0, -move)) / 14;
  }
  const fifteen = [];
  for (let i = 2; i < today.length; i++) {
    const [a, b, c] = today.slice(i - 2, i + 1);
    if (a.t % 900 === 0 && b.t - a.t === 300 && c.t - b.t === 300) {
      fifteen.push({ high: Math.max(a.high, b.high, c.high), low: Math.min(a.low, b.low, c.low) });
    }
  }
  const [a15, b15] = fifteen.slice(-2);
  const higherBias = b15 && b15.high > a15.high && b15.low > a15.low ? 1 :
    b15 && b15.high < a15.high && b15.low < a15.low ? -1 : 0;
  return { b, recent: today.slice(-3), previousBar: today.at(-2), day, atr, levels, ema9: ema(9), ema20: ema(20),
    rsi: gain + loss ? 100 * gain / (gain + loss) : 50, higherBias };
}

function scanMomentum(state, tick, now) {
  const ctx = state.momentum, signal = state.signals[momentumId];
  const bar = ctx?.b;
  if (!bar || ctx.day !== sessionKey(now / 1000) || now - (bar.t + 300) * 1000 > 120000) return;
  if (signal.momentumDay !== ctx.day) {
    signal.momentumDay = ctx.day;
    signal.pending = signal.candidate = null;
    signal.lastBar = undefined;
  }
  const dirOf = side => side === 'CE' ? 1 : -1;
  const buffer = Math.max(2, ctx.atr * 0.10);
  if (signal.lastBar !== bar.t) {
    signal.lastBar = bar.t;
    const range = bar.high - bar.low;
    const direction = Math.sign(bar.c - bar.o);
    const edge = direction > 0 ? bar.high : bar.low;
    const body = Math.abs(bar.c - bar.o);
    const confirm = direction !== 0 && range > 0 && range <= 2 * ctx.atr &&
      body >= (signal.pending ? 0.45 : 0.6) * range && Math.abs(edge - bar.c) <= 0.25 * range;
    const score = Number((ctx.ema9 - ctx.ema20) * direction > 0) +
      Number(direction > 0 ? ctx.rsi >= 55 : ctx.rsi <= 45) + Number(ctx.higherBias === direction);
    const prior = signal.pending;
    if (prior && (bar.t - prior.barTime > 900 || (bar.c - prior.level) * dirOf(prior.side) < -buffer)) signal.pending = null;
    if (signal.pending && bar.t > signal.pending.barTime && confirm && direction === dirOf(signal.pending.side) && score >= 1) {
      const p = signal.pending;
      const touch = direction > 0 ? bar.low : bar.high;
      if (Math.abs(touch - p.level) <= 0.45 * ctx.atr && (bar.c - p.level) * direction >= buffer) {
        setMomentumCandidate(signal, bar, p, ctx, now, 'Breakout retest', score);
        signal.pending = null;
      }
    }
    if (!signal.pending && (!signal.candidate || now > signal.candidate.until) && confirm && ctx.previousBar) {
      const crossed = ctx.levels.map(v => ({ level: direction > 0 ? v.high : v.low, name: v.name }))
        .filter(v => (ctx.previousBar.c - v.level) * direction <= buffer && (bar.c - v.level) * direction >= buffer)
        .sort((a, b) => Math.abs(bar.c - a.level) - Math.abs(bar.c - b.level))[0];
      if (crossed) {
        const p = { ...crossed, side: direction > 0 ? 'CE' : 'PE', barTime: bar.t };
        signal.pending = p;
        signal.status = 'Break detected · waiting for a retest or continuation';
        if (score >= 2 && body >= 0.65 * range && range >= 0.70 * ctx.atr &&
            Math.abs(bar.c - p.level) <= 0.8 * ctx.atr) {
          setMomentumCandidate(signal, bar, p, ctx, now, 'Direct breakout', score);
        }
      }
    }
  }
  const setup = signal.candidate;
  if (setup && now <= setup.until && (tick.price - setup.level) * dirOf(setup.side) <= 0) signal.candidate = null;
}

function setMomentumCandidate(signal, bar, level, ctx, now, type, score) {
  setCandidate(signal, level.side, level.level, type + ' · ' + level.name +
    ' · ' + (score >= 2 ? 'strong' : 'moderate') + ' momentum confirmation', now, type + ':' + bar.t);
  Object.assign(signal.candidate, { type, trigger: level.side === 'CE' ? bar.high : bar.low, atr: ctx.atr,
    bar: { ...bar }, rsi: ctx.rsi, ema9: ctx.ema9, ema20: ctx.ema20, higherBias: ctx.higherBias, score });
}

function momentumNet(ledger, now) {
  const day = sessionKey(now / 1000);
  return ledger.journal.filter(p => Number.isFinite(p.exitAt) && sessionKey(p.exitAt / 1000) === day)
    .reduce((sum, p) => sum + gross(p, p.exit) - fees(p), 0);
}

function momentumGuard(ledger, setup, spot, now) {
  if (ledger.journal.filter(p => sessionKey(p.at / 1000) === sessionKey(now / 1000)).length >= 2) {
    return 'Two entries already taken today';
  }
  if (momentumNet(ledger, now) <= -momentumDailyLoss) return 'Daily loss limit reached';
  const direction = setup.side === 'CE' ? 1 : -1;
  if ((spot.price - setup.trigger) * direction <= 0) return 'Waiting for continuation beyond the signal candle';
  if ((spot.price - setup.level) * direction > setup.atr * 1.10) return 'Move has extended too far from the level';
  return '';
}

function momentumPlan(history, quote, leg, setup, ledger, now) {
  const bars = history.filter(b => sessionKey(b.t) === sessionKey(now / 1000)).slice(-3);
  if (bars.length !== 3 || bars[2].t - bars[0].t !== 120 || now - bars[2].t * 1000 > 125000 ||
      bars[2].c <= bars[1].c || quote.price < bars[2].c) return { block: 'Waiting for rising exact-option premium candles' };
  const support = Math.min(...bars.map(b => b.l));
  const entry = round(quote.ask);
  const stop = Math.floor((support - Math.max(0.05, (quote.ask - quote.bid) / 2)) * 20) / 20;
  const risk = entry - stop, quantity = leg.paper_lot_size;
  const rupeeRisk = round(risk * quantity + 40);
  if (!(stop > 0 && stop < quote.bid && risk > Math.max(0.5, quote.ask - quote.bid))) {
    return { block: 'No usable premium swing stop below the bid' };
  }
  if (rupeeRisk > momentumRisk || Math.max(0, -momentumNet(ledger, now)) + rupeeRisk > momentumDailyLoss) {
    return { block: 'One lot exceeds the remaining paper risk budget' };
  }
  const equity = momentumCapital + ledger.journal.reduce((sum, p) => sum + gross(p, p.exit) - fees(p), 0);
  if (entry * quantity + 20 > equity) return { block: 'One lot exceeds available paper cash' };
  const buffer = Math.max(2, 0.1 * setup.atr);
  const niftyStop = setup.side === 'CE' ? Math.min(setup.level, setup.bar.low) - buffer :
    Math.max(setup.level, setup.bar.high) + buffer;
  return { support, stop, target: null, rupeeRisk, risk, momentum: true, niftyStop,
    stopWhy: 'Below the recent premium swing. A completed NIFTY candle through the underlying invalidation can also exit.',
    targetWhy: 'Trailing stop only. No fixed profit target.' };
}

function momentumExit(position, q, now, state) {
  if (q.bid <= position.stop) return position.stop > position.plan.stop ? 'Momentum trailing stop' : 'Premium stop';
  if (minuteIST(now / 1000) >= 925 || dayChanged(position, now)) return 'Session exit';
  const context = state.momentum;
  const b = context?.b;
  if (b && (b.t + 300) * 1000 > position.at && now - (b.t + 300) * 1000 <= 120000 &&
      (position.side === 'CE' ? b.c < position.structureStop : b.c > position.structureStop)) return 'Momentum structure invalidated';
  position.bestBid = Math.max(position.bestBid, q.bid);
  position.worstBid = Math.min(position.worstBid, q.bid);
  if (position.bestBid >= position.entry + position.plan.risk) {
    const swing = context?.recent;
    if (swing?.length === 3) {
      const [left, mid, right] = swing;
      if (right.t - left.t === 600 && (mid.t + 300) * 1000 > position.at) {
        const buffer = Math.max(2, position.setup.atr * 0.1);
        if (position.side === 'CE' && mid.low < Math.min(left.low, right.low)) {
          position.structureStop = Math.max(position.structureStop, mid.low - buffer);
        } else if (position.side === 'PE' && mid.high > Math.max(left.high, right.high)) {
          position.structureStop = Math.min(position.structureStop, mid.high + buffer);
        }
      }
    }
    const costFloor = position.entry + 40 / lotQuantity(position);
    const next = Math.max(Math.ceil(costFloor * 20), Math.floor((position.bestBid - position.plan.risk) * 20)) / 20;
    const cap = Math.floor((q.bid - 0.05) * 20) / 20;
    position.stop = Math.max(position.stop, Math.min(next, cap));
  }
  return '';
}
