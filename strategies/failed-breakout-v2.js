'use strict';

function scanSweepV2(state, tick, previous, now, ctx, levels) {
  const sweep = state.signals['sweep-v2'];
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
}
