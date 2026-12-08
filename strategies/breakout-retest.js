'use strict';

function scanRetest(state, tick, now, ctx, previous) {
  const retest = state.signals.retest;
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
}
