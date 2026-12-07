'use strict';

const strategies = [
  { id: 'sweep', name: 'Failed breakout', rule: 'A sweep through a recent or prior-session level reverses back inside. The option book must confirm buying pressure.' },
  { id: 'retest', name: 'Breakout retest', rule: 'Price breaks a prior-session high or low, retests the level, then resumes in the breakout direction.' },
  { id: 'opening', name: 'Opening range', rule: 'The first 15 completed minutes define the range. A completed five-minute close outside it confirms direction.' },
  { id: 'ema', name: '5-minute 20 EMA', rule: 'A completed five-minute candle touches and reclaims a rising 20 EMA, or rejects a falling 20 EMA. Direction must agree with the candle.' },
];
const lotQuantity = p => p.quantity ?? 1;
const gross = (p, bid) => (Math.round(bid * 100) - Math.round(p.entry * 100)) * lotQuantity(p) / 100;
const fees = p => (p.brokerage ?? 0) + (p.extraCosts ?? 0);
const fresh = (q, now) => !!q && now - q.at < 5000 && now - q.trade * 1000 < 12000 && q.trade * 1000 <= now + 2000;
const book = (q, now) => fresh(q, now) && q.bid > 0 && q.ask >= q.bid && q.bidQty > 0 && q.askQty > 0;
const canExit = (p, q, now) => fresh(q, now) && q.bid > 0 && q.bidQty >= lotQuantity(p);
const minuteIST = ts => (Math.floor(ts / 60) + 330) % 1440;
const sessionKey = ts => Math.floor((ts + 19800) / 86400);
const round = value => Math.round(value * 100) / 100;

function candles(raw, now) {
  const rows = new Map();
  for (const [i, t] of (raw?.timestamp || []).entries()) {
    const bar = { t, o: raw.open?.[i], h: raw.high?.[i], l: raw.low?.[i], c: raw.close?.[i] };
    if (Object.values(bar).every(Number.isFinite) && bar.l > 0 && bar.h >= Math.max(bar.o, bar.c) &&
        bar.l <= Math.min(bar.o, bar.c) && (t + 60) * 1000 <= now && minuteIST(t) >= 555 && minuteIST(t) < 930) {
      rows.set(t, bar);
    }
  }
  return [...rows.values()].sort((a, b) => a.t - b.t);
}

function range(bars) {
  return bars.length ? { low: Math.min(...bars.map(x => x.l)), high: Math.max(...bars.map(x => x.h)) } : null;
}

function fiveMinute(bars) {
  const groups = new Map();
  for (const bar of bars) {
    const bucket = Math.floor(bar.t / 300) * 300;
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(bar);
  }
  return [...groups.entries()].filter(([, group]) => group.length === 5)
    .map(([t, group]) => ({ t, o: group[0].o, c: group[4].c, ...range(group) }));
}

function indexContext(bars, now) {
  const today = sessionKey(now / 1000);
  const current = bars.filter(x => sessionKey(x.t) === today);
  const past = bars.filter(x => sessionKey(x.t) < today);
  const prior = past.at(-1);
  const priorDay = prior && { ...range(past.filter(x => sessionKey(x.t) === sessionKey(prior.t))), close: prior.c };
  const opening = current.filter(x => minuteIST(x.t) < 570);
  const recent = current.slice(-3);
  const recentRange = recent.length === 3 && recent[2].t - recent[0].t === 120 ? range(recent) : null;
  const five = fiveMinute(bars);
  let ema, previousEma;
  if (five.length >= 21) {
    ema = five.slice(0, 20).reduce((sum, x) => sum + x.c, 0) / 20;
    for (const bar of five.slice(20)) {
      previousEma = ema;
      ema += (bar.c - ema) * 2 / 21;
    }
  }
  return { prior: priorDay, recent: recentRange, opening: opening.length === 15 ? range(opening) : null,
    five: five.at(-1), previousFive: five.at(-2), ema, previousEma, last: current.at(-1) };
}

function setCandidate(signal, side, level, why, now, key) {
  if (signal.used === key) return;
  signal.used = key;
  signal.candidate = { side, level, why, ready: now, until: now + 45000 };
}

function scan(state, tick, now) {
  const ctx = state.context;
  const previous = state.previousSpot;
  state.previousSpot = tick.price;
  if (!ctx || previous == null || !ctx.last || now - ctx.last.t * 1000 > 125000) return;
  const signals = state.signals;
  const sweep = signals.sweep;
  if (sweep.pending && now > sweep.pending.until) sweep.pending = null;
  if (sweep.pending) {
    const { side, level, source } = sweep.pending;
    if (side === 'CE' ? tick.price >= level + 2 : tick.price <= level - 2) {
      setCandidate(sweep, side, level, 'Swept and reclaimed ' + source, now, now);
      sweep.pending = null;
    }
  } else {
    for (const [range, name] of [[ctx.prior, 'prior-session'], [ctx.recent, 'recent three-minute']]) {
      if (!range) continue;
      if (previous > range.low - 2 && tick.price <= range.low - 2) {
        sweep.pending = { side: 'CE', level: range.low, source: name + ' support', until: now + 45000 };
        break;
      }
      if (previous < range.high + 2 && tick.price >= range.high + 2) {
        sweep.pending = { side: 'PE', level: range.high, source: name + ' resistance', until: now + 45000 };
        break;
      }
    }
  }
  const retest = signals.retest;
  if (retest.pending && now > retest.pending.until) retest.pending = null;
  if (ctx.prior) {
    if (!retest.pending && previous <= ctx.prior.high + 4 && tick.price > ctx.prior.high + 4) {
      retest.pending = { side: 'CE', level: ctx.prior.high, until: now + 300000 };
    } else if (!retest.pending && previous >= ctx.prior.low - 4 && tick.price < ctx.prior.low - 4) {
      retest.pending = { side: 'PE', level: ctx.prior.low, until: now + 300000 };
    }
    if (retest.pending) {
      const p = retest.pending;
      const distance = (tick.price - p.level) * (p.side === 'CE' ? 1 : -1);
      if (distance < -3) retest.pending = null;
      else if (Math.abs(distance) <= 3) p.touched = true;
      else if (p.touched && distance >= 4) {
        setCandidate(retest, p.side, p.level, 'Prior-session breakout held on retest', now, now);
        retest.pending = null;
      }
    }
  }
  const bar = ctx.five;
  if (!bar || now - (bar.t + 300) * 1000 > 65000) return;
  if (ctx.opening && ctx.previousFive && minuteIST(bar.t) >= 570) {
    const { high, low } = ctx.opening;
    if (bar.c > high + 2 && ctx.previousFive.c <= high + 2) {
      setCandidate(signals.opening, 'CE', high, 'Five-minute close above the opening range', now, bar.t);
    } else if (bar.c < low - 2 && ctx.previousFive.c >= low - 2) {
      setCandidate(signals.opening, 'PE', low, 'Five-minute close below the opening range', now, bar.t);
    }
  }
  if (sessionKey(bar.t) !== sessionKey(now / 1000)) return;
  const { ema, previousEma } = ctx;
  if (ema > previousEma && bar.low <= previousEma && bar.c > ema && bar.c > bar.o) {
    setCandidate(signals.ema, 'CE', round(ema), 'Bullish pullback reclaimed a rising 20 EMA', now, bar.t);
  } else if (ema < previousEma && bar.high >= previousEma && bar.c < ema && bar.c < bar.o) {
    setCandidate(signals.ema, 'PE', round(ema), 'Bearish pullback rejected a falling 20 EMA', now, bar.t);
  }
}

function greekCheck(leg) {
  const g = leg.greeks || {};
  const delta = (leg.side === 'CE' ? 1 : -1) * g.delta;
  return delta >= 0.35 && delta <= 0.70 && g.gamma > 0 && g.theta < 0 && g.vega > 0 &&
    leg.implied_volatility >= 5 && leg.implied_volatility <= 65 &&
    Math.abs(g.theta) <= leg.last_price * 0.25;
}

function rankLegs(chain, expiry) {
  const ranked = { CE: [], PE: [] };
  for (const [strike, pair] of Object.entries(chain.oc || {})) {
    if (Math.abs(Number(strike) - chain.last_price) > 350) continue;
    for (const side of ['CE', 'PE']) {
      const leg = pair?.[side.toLowerCase()];
      if (!leg) continue;
      const bid = Number(leg.top_bid_price), ask = Number(leg.top_ask_price);
      const item = { ...leg, side, expiry, strike: Number(strike), id: Number(leg.security_id) };
      if (!Number.isSafeInteger(item.id) || item.id < 1 || !(leg.oi > 0 && leg.volume > 0) ||
          !Number.isSafeInteger(leg.paper_lot_size) || leg.paper_lot_size < 1 || !greekCheck(item)) continue;
      const targetDelta = Math.abs(Math.abs(leg.greeks.delta) - 0.55);
      const spread = bid > 0 && ask >= bid ? (ask - bid) / ask : 0.05;
      item.score = targetDelta + spread * 2 + Math.abs(leg.greeks.theta) / leg.last_price * 0.2;
      ranked[side].push(item);
    }
  }
  return Object.values(ranked).flatMap(items => items.sort((a, b) => a.score - b.score).slice(0, 2));
}

function entryBlock({ quote, previous, leg, chainAt, spot, setup, now, reversal }) {
  if (!fresh(spot, now) || !book(quote, now)) return 'Waiting for fresh spot and option quotes';
  if ((spot.price - setup.level) * (setup.side === 'CE' ? 1 : -1) <= 0) return 'Underlying lost the setup level';
  if (now - chainAt > 25000 || !greekCheck(leg)) return 'Chain Greeks unavailable or stale';
  if (quote.askQty < leg.paper_lot_size) return 'Best ask cannot fill one lot';
  if (quote.ask - quote.bid > Math.min(2, quote.ask * 0.015)) return 'Live spread too wide';
  if (!(quote.askDepth > 0 && quote.bidDepth >= (reversal ? 1.15 : 1) * quote.askDepth &&
    quote.sell > 0 && quote.buy >= quote.sell)) return 'Waiting for bid support versus displayed selling';
  if (!book(previous, now) || quote.trade * 1000 < setup.ready - 1000 ||
    quote.volume <= previous.volume || quote.price < previous.ask - 0.025) return 'Waiting for new option volume at the prior ask';
  return '';
}

function premiumPlan(history, quote, now, quantity) {
  const current = history.filter(x => sessionKey(x.t) === sessionKey(now / 1000));
  const recent = current.slice(-8);
  if (recent.length < 8 || now - recent.at(-1).t * 1000 > 125000 ||
      recent.at(-1).t - recent[0].t !== 420) return { block: 'Waiting for eight recent, complete premium candles' };
  const last = recent.at(-1), prior = recent.at(-2);
  if (!(last.c > prior.c && last.c > last.o && quote.price >= last.c)) return { block: 'Premium candles have not confirmed a bullish move' };
  const support = range(recent.slice(-4)).low;
  const stop = round(support - Math.max(0.05, (quote.ask - quote.bid) / 2));
  const risk = quote.ask - stop;
  if (!(stop > 0 && risk >= Math.max(0.5, quote.ask * 0.015) && risk <= quote.ask * 0.15)) {
    return { block: 'Premium support implies an unsuitable stop distance' };
  }
  const past = history.filter(x => sessionKey(x.t) < sessionKey(now / 1000));
  const priorDate = past.at(-1)?.t;
  const priorDay = priorDate ? range(past.filter(x => sessionKey(x.t) === sessionKey(priorDate))) : null;
  const localHigh = range(current.slice(-45)).high;
  const overhead = [localHigh, priorDay?.high].filter(value => value > quote.ask).sort((a, b) => a - b)[0];
  const feePerUnit = 40 / quantity;
  const target = overhead ? Math.floor((overhead - 0.05) * 100) / 100 :
    Math.ceil((quote.ask + 2 * risk + 3 * feePerUnit) * 100) / 100;
  const netRR = (target - quote.ask - feePerUnit) / (risk + feePerUnit);
  if (netRR < 1.5) return { block: 'Nearest premium resistance leaves less than 1.5× reward after brokerage' };
  return { support, overhead, stop, target, netRR,
    stopWhy: 'Below the low of the last four premium candles, with a spread buffer',
    targetWhy: overhead ? 'Just below the nearest overhead premium resistance' :
      'Two times premium risk after brokerage, with no higher reference level in the sample' };
}

function exitReason(position, bid, now, spot) {
  if (bid <= position.stop) return 'Premium stop';
  if (bid >= position.target) return 'Premium target';
  if (minuteIST(now / 1000) >= 925 || dayChanged(position, now)) return 'Session exit';
  if (position.setup && fresh(spot, now) && (spot.price - position.setup.level) *
    (position.side === 'CE' ? 1 : -1) < -3) return 'Underlying setup invalidated';
  return '';
}
const dayChanged = (p, now) => sessionKey(p.at / 1000) < sessionKey(now / 1000);

