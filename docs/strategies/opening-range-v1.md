# Opening Range V1

Uses the high and low of the first 15 completed minutes, 09:15–09:30. Confirmation is a completed five-minute close more than two points outside the range. The preceding five-minute close must have been on the other side of that threshold. V1 is disabled for new entries by default. The [V2 guide](opening-range-v2.md) shows the slower alternative.

| Scenario | Example and outcome |
| --- | --- |
| Early bullish close | Opening high 25,650. The 09:25–09:30 bar closes at 25,642 and the 09:30–09:35 bar closes at 25,655. A CE candidate is possible at 09:35 if enabled. |
| Bearish close | Opening low 25,550. The preceding close is 25,556 and the next five-minute close is 25,545. A PE candidate can qualify. |
| Wick or equality | A bar trades up to 25,658 and closes at 25,652. The close is exactly at the buffer, so there is no candidate. |
| Already outside | After the close at 25,655, the next close at 25,660 is a continuation and gives no fresh threshold crossing. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/opening-range.js)
