'use strict';

function scanSweep(state, tick, now, ctx, previous) {
  const sweep = state.signals.sweep;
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
}
