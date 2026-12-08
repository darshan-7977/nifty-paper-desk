'use strict';

const sellerId = 'oi-seller';
const sellerCapital = 100000;
const sellerDelta = 0.60;

strategies.push({
  id: sellerId, name: 'OI Seller Wall Break',
  rule: 'Watch strong put and call OI zones and prior-session pivots. A confirmed support break looks for a put. A confirmed resistance break looks for a call. PCR describes the chain bias, and the contract must have absolute delta of at least 0.60.',
});

function sellerChain(chain, expiry) {
  let callOi = 0, putOi = 0;
  const support = [], resistance = [], calls = [], puts = [];
  for (const [key, pair] of Object.entries(chain.oc || {})) {
    const strike = Number(key);
    if (!(strike > 0)) continue;
    for (const [side, option, walls, candidates] of [
      ['CE', pair?.ce, resistance, calls], ['PE', pair?.pe, support, puts],
    ]) {
      const oi = Number(option?.oi);
      if (!(oi >= 0)) continue;
      if (side === 'CE') callOi += oi;
      else putOi += oi;
      if (oi >= 500000 && Math.abs(strike - chain.last_price) <= 350) walls.push({ level: strike, oi });
      if (Math.abs(strike - chain.last_price) > 350) continue;
      const leg = { ...option, side, expiry, strike, id: Number(option?.security_id) };
      const delta = Math.abs(leg.greeks?.delta);
      if (!(delta >= sellerDelta && leg.last_price > 8 && oi > 0 && leg.volume > 0) || !greekCheck(leg) ||
          !Number.isSafeInteger(leg.id) || leg.id < 1 ||
          !Number.isSafeInteger(leg.paper_lot_size) || leg.paper_lot_size < 1) continue;
      const bid = leg.top_bid_price, ask = leg.top_ask_price;
      const spread = bid > 0 && ask >= bid ? (ask - bid) / ask : 0.05;
      leg.score = delta - sellerDelta + spread * 2;
      candidates.push(leg);
    }
  }
  const strongest = items => items.sort((a, b) => b.oi - a.oi).slice(0, 2);
  const pick = items => items.sort((a, b) => a.score - b.score).slice(0, 1);
  return { pcr: callOi > 0 ? putOi / callOi : null,
    support: strongest(support), resistance: strongest(resistance), legs: [...pick(calls), ...pick(puts)] };
}

function sellerLevels(chain, prior) {
  const levels = [];
  if (prior) {
    const { low, high, close } = prior;
    const pivot = (low + high + close) / 3;
    levels.push(
      { side: 'PE', level: low, name: 'prior-session low' },
      { side: 'PE', level: round(2 * pivot - high), name: 'pivot S1' },
      { side: 'PE', level: round(pivot - (high - low)), name: 'pivot S2' },
      { side: 'CE', level: high, name: 'prior-session high' },
      { side: 'CE', level: round(2 * pivot - low), name: 'pivot R1' },
      { side: 'CE', level: round(pivot + (high - low)), name: 'pivot R2' },
    );
  }
  return [
    ...chain.support.map(wall => ({ ...wall, side: 'PE', name: 'put OI support' })),
    ...chain.resistance.map(wall => ({ ...wall, side: 'CE', name: 'call OI resistance' })),
    ...levels,
  ];
}

function scanSeller(state, tick, previous, now) {
  const signal = state.signals[sellerId], chain = state.seller;
  if (!chain || now - state.chainAt > 25000 || previous == null) return;
  const bias = chain.pcr == null ? 'PCR unavailable' :
    'PCR ' + chain.pcr.toFixed(3) + (chain.pcr >= 1.15 ? ' · put OI bias' :
      chain.pcr <= 0.85 ? ' · call OI bias' : ' · neutral');
  const levels = sellerLevels(chain, state.context?.prior);
  const near = levels.filter(x => Math.abs(tick.price - x.level) <= 45);
  const crossed = near.find(x => {
    const direction = x.side === 'PE' ? -1 : 1;
    return (previous - x.level) * direction < 5 && (tick.price - x.level) * direction >= 5;
  });
  if (crossed) {
    const why = (crossed.side === 'PE' ? 'Support broke below ' : 'Resistance broke above ') +
      crossed.name + ' · ' + bias + (crossed.oi ? ' · Level OI ' + crossed.oi.toLocaleString('en-IN') : '');
    setCandidate(signal, crossed.side, crossed.level, why, now, now);
    signal.status = 'Checking the high-delta contract';
  } else if (!signal.candidate || now > signal.candidate.until) {
    const closest = near.sort((a, b) => Math.abs(a.level - tick.price) - Math.abs(b.level - tick.price))[0];
    signal.status = closest ? 'Watching ' + closest.name + ' ' + closest.level + ' · ' + bias : 'Waiting near a level · ' + bias;
  }
}

function sellerPlan(history, quote, leg, spot, now, equity) {
  const candles = history.filter(bar => sessionKey(bar.t) === sessionKey(now / 1000)).slice(-2);
  const [previous, last] = candles;
  if (!last || last.t - previous.t !== 60 || now - last.t * 1000 > 125000 ||
      last.c <= previous.c || last.c <= last.o || quote.price < last.c) {
    return { block: 'Waiting for two complete premium candles to confirm buying' };
  }
  const entry = round(quote.ask), quantity = leg.paper_lot_size;
  if (entry * quantity + 40 > equity) return { block: 'Insufficient paper capital for one lot and brokerage' };
  const step = Math.abs(leg.greeks.delta) * 0.9;
  const direction = leg.side === 'PE' ? -1 : 1;
  const stop = round(Math.max(1, entry - 30 * step)), target = round(entry + 55 * step);
  if (!(stop < quote.bid && target > entry)) return { block: 'Premium is already at the projected stop' };
  const unitFees = 40 / quantity;
  return { stop, target, niftyStop: round(spot - 30 * direction), niftyTarget: round(spot + 55 * direction),
    netRR: (target - entry - unitFees) / (entry - stop + unitFees),
    stopWhy: '30 adverse NIFTY points projected using |delta| × 0.9',
    targetWhy: '55 favourable NIFTY points projected using |delta| × 0.9' };
}

function sellerExit(position, bid, now, spot) {
  const reason = exitReason({ ...position, setup: null }, bid, now, spot);
  if (reason || !fresh(spot, now) || position.plan?.niftyStop == null) return reason;
  const direction = position.side === 'PE' ? -1 : 1;
  if ((spot.price - position.plan.niftyStop) * direction <= 0) return 'NIFTY 30-point stop';
  if ((spot.price - position.plan.niftyTarget) * direction >= 0) return 'NIFTY 55-point target';
  return '';
}
