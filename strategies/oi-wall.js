'use strict';

strategies.push({ id: 'oi-wall', name: 'OI Wall Rejection', rule:
  'Paper prototype. Watches a completed five-minute sweep and reclaim at a high-OI put or call wall, with the usual premium and liquidity checks.' });

function scanOiWall(state, now) {
  const bar = state.context?.five, snapshot = state.seller;
  if (!bar || !snapshot || state.chainAt > now || now - state.chainAt > 25000 ||
      now - (bar.t + 300) * 1000 > 65000) return;
  const span = bar.high - bar.low;
  if (!(span > 0)) return;
  const wallValid = wall => wall.oi >= 500000;
  const support = snapshot.support.find(w => wallValid(w) && bar.low < w.level - 2 &&
    bar.c >= w.level + 2 && bar.c > bar.o && bar.high - bar.c <= span * 0.35);
  const resistance = snapshot.resistance.find(w => wallValid(w) && bar.high > w.level + 2 &&
    bar.c <= w.level - 2 && bar.c < bar.o && bar.c - bar.low <= span * 0.35);
  if (support || resistance) {
    const wall = support || resistance;
    setCandidate(state.signals['oi-wall'], support ? 'CE' : 'PE', wall.level,
      (support ? 'Put OI support reclaimed' : 'Call OI resistance rejected') + ' · Wall OI ' + wall.oi, now, bar.t);
  }
}
