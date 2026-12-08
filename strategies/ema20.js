'use strict';

function scanEma(state, now, ctx) {
  const bar = ctx.five;
  if (!bar || now - (bar.t + 300) * 1000 > 65000) return;
  if (sessionKey(bar.t) !== sessionKey(now / 1000)) return;
  const { ema, previousEma } = ctx;
  if (ema > previousEma && bar.low <= previousEma && bar.c > ema && bar.c > bar.o) {
    setCandidate(state.signals.ema, 'CE', round(ema), 'Bullish pullback reclaimed a rising 20 EMA', now, bar.t);
  } else if (ema < previousEma && bar.high >= previousEma && bar.c < ema && bar.c < bar.o) {
    setCandidate(state.signals.ema, 'PE', round(ema), 'Bearish pullback rejected a falling 20 EMA', now, bar.t);
  }
}
