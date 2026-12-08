# 5-minute 20 EMA V2

Requires a directional five-minute touch and reclaim or rejection. The price difference between the current EMA and the EMA three bars earlier must reach 12% of five-minute ATR in the intended direction. Entry also checks spot proximity and the [V2 guardrails](README.md#failed-breakout-and-ema-v2-guardrails). A completed five-minute close through the current EMA can invalidate the position, while the premium stop can trigger between candle closes.

| Scenario | Example and outcome |
| --- | --- |
| Bullish trend | ATR 25 requires a slope of +3 points. If the EMA rose from 25,600 three bars ago to 25,605 and the signal candle touched the preceding EMA and closed bullish above 25,605, a CE can qualify. |
| Bearish trend | ATR 25 requires a slope of −3 points or lower. A drop from 25,610 to 25,605 with a bearish touch and close below 25,605 can qualify for PE. |
| Flat EMA | ATR 25 and EMA slope +1.5. A bullish touch might qualify in V1. V2 rejects the slope. |
| Temporary dip | A held CE sees spot fall below the EMA mid-candle, then recover to close above it. This does not trigger the completed-candle invalidation. The premium stop is still evaluated independently. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/ema20-v2.js)
