# Breakout Retest

Watches the prior session’s high/low. A tick must cross more than four points past the level to start a five-minute retest window. Price must then return within three points of the level and resume at least four points in the breakout direction. A move more than three points through the wrong side cancels the pending setup. The shared premium plan applies after confirmation.

| Scenario | Example and outcome |
| --- | --- |
| Bullish retest | Prior high 25,700. Spot trades 25,706, returns to 25,702, then reaches 25,705 within five minutes. Look for a CE. |
| Bearish retest | Prior low 25,500. Spot trades 25,494, retests 25,498 and returns to 25,495. Look for a PE. |
| Failed retest | After breaking 25,700, spot drops to 25,696. The pending CE setup is cancelled. |
| Break runs away | Spot trades 25,706 and continues to 25,735 with no touch near 25,700. The retest remains unconfirmed. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/breakout-retest.js)
