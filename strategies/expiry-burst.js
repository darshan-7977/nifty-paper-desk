'use strict';

strategies.push({ id: 'expiry-burst', name: 'Expiry Burst', rule:
  'Paper prototype. Only on the selected NIFTY expiry date, a strong five-minute candle must break the previous 30-minute range. The option still needs fresh quotes and a valid premium plan.' });

function scanExpiryBurst(state, now) {
  const ctx = state.burstContext, bar = ctx?.bar;
  if (!bar || state.expiry !== new Date(now + 19800000).toISOString().slice(0, 10) ||
      now - (bar.t + 300) * 1000 > 65000 || minuteIST(bar.t) < 585 || minuteIST(bar.t) >= 900) return;
  const span = bar.high - bar.low, body = Math.abs(bar.c - bar.o);
  if (!(span >= ctx.atr * 1.45 && span <= ctx.atr * 2.5 && body >= span * 0.65)) return;
  const up = bar.c > bar.o && bar.c > ctx.high + 2 && bar.high - bar.c <= 0.2 * span;
  const down = bar.c < bar.o && bar.c < ctx.low - 2 && bar.c - bar.low <= 0.2 * span;
  if (up || down) setCandidate(state.signals['expiry-burst'], up ? 'CE' : 'PE',
    up ? ctx.high : ctx.low, 'Expiry-day range expansion on a completed five-minute candle', now, bar.t);
}

function burstContext(five) {
  const bar = five.at(-1), previous = five.slice(-7, -1), volatility = five.slice(-15, -1);
  if (volatility.length < 14 || previous.length < 6 || bar.t - previous[0].t !== 1800) return null;
  const atr = volatility.reduce((sum, candle, i) => {
    const prior = five[five.length - 16 + i]?.c ?? candle.o;
    return sum + Math.max(candle.high - candle.low, Math.abs(candle.high - prior), Math.abs(candle.low - prior));
  }, 0) / 14;
  return { bar, atr, high: Math.max(...previous.map(c => c.high)), low: Math.min(...previous.map(c => c.low)) };
}
