'use strict';

function scanOpening(state, now, ctx) {
  const bar = ctx.five;
  if (!bar || now - (bar.t + 300) * 1000 > 65000) return;
  if (ctx.opening && ctx.previousFive && minuteIST(bar.t) >= 570) {
    const { high, low } = ctx.opening;
    if (bar.c > high + 2 && ctx.previousFive.c <= high + 2) {
      setCandidate(state.signals.opening, 'CE', high, 'Five-minute close above the opening range', now, bar.t);
    } else if (bar.c < low - 2 && ctx.previousFive.c >= low - 2) {
      setCandidate(state.signals.opening, 'PE', low, 'Five-minute close below the opening range', now, bar.t);
    }
  }
}
