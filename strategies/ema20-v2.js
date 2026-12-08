'use strict';

function scanEmaV2(state, now, ctx, levels) {
  const ema = state.signals['ema-v2'];
  const b = ctx.five;
  if (!b || sessionKey(b.t) !== levels.day || now - (b.t + 300) * 1000 > 65000) return;
  const side = ctx.slope >= ctx.atr * 0.12 && b.low <= ctx.previousEma && b.c > ctx.ema && b.c > b.o ? 'CE' :
    ctx.slope <= -ctx.atr * 0.12 && b.high >= ctx.previousEma && b.c < ctx.ema && b.c < b.o ? 'PE' : null;
  if (side && ema.used !== b.t) {
    setCandidate(ema, side, round(ctx.ema), 'Five-minute reclaim/rejection with sustained 20 EMA slope', now, b.t);
    Object.assign(ema.candidate, { atr: ctx.atr, emaSlope: ctx.slope, bar: { ...b } });
  }
}
