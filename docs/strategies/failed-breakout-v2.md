# Failed Breakout V2

Uses the saved prior high/low, opening high/low, and pivot S1/R1. The sweep and recovery must each cover at least the greater of two points and 12% of five-minute ATR. After the sweep, the desk has 150 seconds to see a completed one-minute reclaim and a live tick still beyond the reclaim buffer. A subsequent completed close through the level can invalidate the position. See the [V2 guardrails](README.md#failed-breakout-and-ema-v2-guardrails) for fees, repeated setups, and simultaneous trades.

| Scenario | Example and outcome |
| --- | --- |
| Volatile support sweep | S1 is 25,500 and ATR is 30, so the buffer is 3.6. Spot crosses down to 25,496. A completed minute closes at 25,505 and the current tick is 25,504. A CE candidate can qualify. |
| Bearish reclaim | R1 is 25,700 and ATR is 20. Spot crosses 25,702.4 and a completed candle closes at 25,696 with spot still at 25,697. A PE candidate can qualify. |
| Wick without confirmation | Spot briefly recovers to 25,505 but the completed minute closes at 25,501. At ATR 30, there is no reclaim candidate. |
| Repeat entry | A similar level triggers four minutes after a closed trade. The ten-minute near-level cooldown can block a second fill even with a confirmed reclaim. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/failed-breakout-v2.js)
