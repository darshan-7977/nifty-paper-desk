# Intraday Momentum

Finds five-minute continuation through a high/low of the last three completed sessions or a 30-minute consolidation no wider than three five-minute ATRs. The breakout buffer is the greater of two points and 10% of ATR. A direct break needs at least two confirmations among EMA9/20 alignment, RSI14 at or beyond 55/45, and 15-minute structure. A confirmed retest can pass with one confirmation. The entry still requires directional follow-through past the signal candle and blocks an overextended move. Uses one verified lot, one concurrent position, two daily entries, ₹25,000 starting cash, ₹500 planned risk per trade and a ₹1,000 daily loss budget.

| Scenario | Example and outcome |
| --- | --- |
| Direct bullish break | Prior high 25,700 and ATR 20. The previous bar closes at 25,699. The signal candle opens at 25,696, trades 25,694–25,712 and closes at 25,710. EMA9 is above EMA20 and RSI is 60. A fresh break past the signal candle can proceed to option checks. |
| Bearish retest | Spot breaks 25,600, returns near it within 15 minutes, then prints a bearish continuation with RSI 43 and fresh follow-through. Look for a PE if the premium checks pass. |
| Overextended | With ATR 20, a new entry already more than 22 points beyond the setup level fails the entry extension gate. |
| Trailing stop | Entry at ₹100 and initial stop ₹94 gives a ₹6 initial premium risk. At a best executable bid of ₹108 the premium trail can move toward ₹102. The applicable fee-adjusted floor and underlying confirmed swings can tighten risk further. The desk has no fixed target. |

[Shared paper execution and replay](README.md) · [Strategy source](../../strategies/momentum.js)
