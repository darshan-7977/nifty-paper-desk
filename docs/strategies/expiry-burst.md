# Expiry Burst

A paper prototype, disabled by default and limited to one entry per session. Trades only when the desk’s selected expiry matches the current market date. It uses a completed five-minute candle starting at or after 09:45 and before 15:00, against the preceding 30 minutes. Its range must be 1.45–2.5× the preceding ATR, its body at least 65% of the range, and the close within the outer 20% of the candle in the breakout direction and more than two points beyond the range. The shared premium plan applies.

| Scenario | Example and outcome |
| --- | --- |
| Bullish expansion | On the selected expiry date, prior range high 25,700 and ATR 20. A 10:00 candle trades 25,686–25,724, opens at 25,688 and closes at 25,721. Range 38 and body 33 meet the strength checks, so it can set up a CE. |
| Bearish expansion | Prior range low 25,600 and ATR 20. A candle opens at 25,608, trades 25,575–25,610 and closes 25,578. It can set up a PE. |
| Oversized or wick-heavy burst | A 55-point range at ATR 20 exceeds 2.5×. A 38-point range with only a 15-point body also fails. |
| Other session | The same candle on a non-expiry date does not qualify. Replay needs historical expiry dates to determine coverage. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/expiry-burst.js)
