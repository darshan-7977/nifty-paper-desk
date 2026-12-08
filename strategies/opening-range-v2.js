'use strict';

strategies.push({
  id: 'opening-v2', name: 'Opening Range V2',
  rule: 'The 09:15–09:30 candle sets the range. Only a later completed 15-minute candle closing more than two NIFTY points outside it can confirm a breakout.',
});

function opening15Context(five, now) {
  const day = sessionKey(now / 1000);
  const today = five.filter(bar => sessionKey(bar.t) === day);
  const candles = [];
  for (let i = 2; i < today.length; i++) {
    const first = today[i - 2], middle = today[i - 1], last = today[i];
    if (first.t % 900 !== 0 || middle.t !== first.t + 300 || last.t !== first.t + 600 ||
        (first.t + 900) * 1000 > now) continue;
    candles.push({ t: first.t, c: last.c, high: Math.max(first.high, middle.high, last.high),
      low: Math.min(first.low, middle.low, last.low) });
  }
  const opening = candles.find(bar => minuteIST(bar.t) === 555);
  return { opening, bar: candles.at(-1), previous: candles.at(-2) };
}

function scanOpeningV2(state, now) {
  const { opening, bar, previous } = state.openingV2 || {};
  if (!opening || !bar || !previous || bar.t !== previous.t + 900 || bar.t <= opening.t ||
      sessionKey(bar.t) !== sessionKey(now / 1000) || now - (bar.t + 900) * 1000 > 65000) return;
  const up = bar.c > opening.high + 2 && previous.c <= opening.high + 2;
  const down = bar.c < opening.low - 2 && previous.c >= opening.low - 2;
  if (up || down) {
    setCandidate(state.signals['opening-v2'], up ? 'CE' : 'PE', up ? opening.high : opening.low,
      'Completed 15-minute close ' + (up ? 'above' : 'below') + ' the 09:15 opening range', now, bar.t);
  }
}
