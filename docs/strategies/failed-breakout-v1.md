# Failed Breakout V1

Watches the prior session’s high and low and the extremes of the last three contiguous completed one-minute candles. A move at least two points through support or resistance starts a sweep. A move at least two points back across that level within 45 seconds sets up a call or put respectively. This version reacts to ticks. The option still needs the shared premium plan and five-level bid depth of at least 1.15× ask depth.

| Scenario | Example and outcome |
| --- | --- |
| Support sweep | At 25,500 support, spot moves from 25,501 to 25,497 and back to 25,503 within 30 seconds. The desk can look for a CE. |
| Resistance sweep | At 25,700 resistance, spot trades 25,704 and falls back to 25,697 in 20 seconds. The desk can look for a PE. |
| Late reclaim | The same reclaim arrives after 50 seconds. The sweep window expired. |
| Thin option book | The put has total five-level bid depth of 1,000 and ask depth of 1,100. The reversal may qualify at spot, but the option fails the depth gate. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/failed-breakout.js)
