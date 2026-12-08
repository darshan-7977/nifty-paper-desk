# OI Wall Rejection

A paper prototype, disabled by default and limited to one entry per session. Uses a fresh chain, a wall with OI of at least 5,00,000, and a completed five-minute candle. The candle must wick more than two points through the wall, close at least two points back on the intended side, have matching direction, and finish within 35% of its favorable extreme. The shared premium plan applies. [OI Seller Wall Break](oi-seller-wall-break.md) covers continuation through a wall.

| Scenario | Example and outcome |
| --- | --- |
| Put wall reclaimed | Put wall at 25,500 with 8,00,000 OI. A candle opens 25,501, dips to 25,495, reaches 25,511 and closes at 25,508. It can qualify for a CE. |
| Call wall rejected | Call wall at 25,750 with 9,00,000 OI. The candle opens 25,749, trades up to 25,755, falls to 25,739 and closes at 25,742. It can qualify for a PE. |
| Weak finish | After sweeping the put wall, the candle closes only one point above it. No candidate. |
| Missing chain | A stale chain blocks the scanner even if the price pattern qualifies. Replay needs historical OI snapshots. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/oi-wall.js)
