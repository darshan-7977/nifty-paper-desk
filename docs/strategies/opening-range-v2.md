# Opening Range V2

Uses the complete 09:15–09:30 candle to define the range. A later completed 15-minute close must cross more than two points beyond the high or low, with the immediately preceding 15-minute close on the other side of the threshold. The earliest confirmation is 09:45. Missing constituent candles prevent a complete bar. This ledger has its own journal and uses the baseline premium plan and exposure rules.

| Scenario | Example and outcome |
| --- | --- |
| Bullish confirmation | Opening high 25,650. The opening candle closes at 25,642 and the 09:30–09:45 candle closes at 25,657. A CE candidate can begin at 09:45. |
| Bearish confirmation | Opening low 25,550. A completed 15-minute close goes from 25,553 to 25,545. A PE candidate can qualify. |
| Early push fades | Spot closes at 25,657 at 09:35 but at 25,648 at 09:45. V1 could see a cross while V2 sees no qualifying 15-minute close. |
| Gap in history | The 09:35–09:40 constituent is missing. The desk cannot use the 09:30–09:45 candle as a complete confirmation. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/opening-range-v2.js)
