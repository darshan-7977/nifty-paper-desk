# 5-minute 20 EMA V1

Uses completed five-minute index candles. For CE, the candle low must touch or cross the preceding EMA, the current EMA must rise, and a bullish candle must close above the current EMA. For PE, reverse those conditions. The baseline premium plan sets the stop and target. Read [EMA20 V2](ema20-v2.md) for the stricter slope, risk, and invalidation rules.

| Scenario | Example and outcome |
| --- | --- |
| Bullish pullback | Previous EMA 25,600, current EMA 25,603. A candle opens at 25,602, touches 25,598 and closes at 25,609. Look for a CE. |
| Bearish rejection | Previous EMA 25,600, current EMA 25,597. A candle opens 25,598, trades to 25,602 and closes 25,591. Look for a PE. |
| Trend without a touch | With the previous EMA at 25,600, the candle low is 25,605. A strong close alone is insufficient. |
| Expensive stop | If the baseline premium plan has ₹1,500 net potential upside and ₹1,200 planned risk, the 1.25× ratio fails the 1.5× minimum. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/ema20.js)
