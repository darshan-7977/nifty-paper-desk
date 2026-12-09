# Strategy guides

The examples use invented NIFTY prices and option quotes to illustrate the implemented rules. A CE is a call option and a PE is a put option. Index levels and option premiums are different units. All example times are India market time.

- [Failed Breakout V1](failed-breakout-v1.md)
- [Failed Breakout V2](failed-breakout-v2.md)
- [Breakout Retest](breakout-retest.md)
- [Opening Range V1](opening-range-v1.md)
- [Opening Range V2](opening-range-v2.md)
- [5-minute 20 EMA V1](ema20-v1.md)
- [5-minute 20 EMA V2](ema20-v2.md)
- [OI Seller Wall Break](oi-seller-wall-break.md)
- [Intraday Momentum](intraday-momentum.md)
- [Expiry Burst](expiry-burst.md)
- [OI Wall Rejection](oi-wall-rejection.md)

## Current execution

New fills use [Risk plan 3](../../README.md#current-paper-execution-revision). Examples of older plans in these guides explain earlier archived fills. The strategy signals still apply.

## From signal to paper fill

1. The scanner produces a direction and an underlying trigger. The desk then checks the exact option contract’s Greeks, verified lot, implied volatility, OI and volume. Dhan’s instrument metadata supplies the one-lot quantity.
2. Quotes and chain data must be fresh. The ask must cover the lot and the spread cannot exceed the lower of ₹2 and 1.5% of ask. The desk checks bid support and option volume with a print near or above the prior ask.
3. The baseline plan checks eight contiguous completed one-minute premium candles, including a bullish last candle closing above its predecessor. It uses a buffered recent low for the stop and overhead premium levels or a two-risk-unit fallback for the target. Planned reward/risk after fees must be at least 1.5×. The V2 and Momentum guides explain where their plans differ.
4. The global and per-ledger switches must allow entries. An entry is simulated at the ask and an exit at the bid, with enough displayed quantity. A stale or thin bid can delay execution. The session exit is triggered at 15:25 and manual close also uses a usable bid.

### Worked fill and net P&L

With an illustrative lot of 65 and an entry ask of ₹100, cash used is ₹6,520 including ₹20 entry brokerage. An exit at ₹112 produces ₹780 gross and ₹740 net after ₹40 round-trip brokerage. With a stop trigger at ₹94, a gap to an executable bid of ₹91 would yield a ₹625 net loss. The stop is a trigger and the bid determines the simulated fill. New trades model zero taxes. Check each trade’s recorded quantity and costs when reading older journals.

## Failed Breakout and EMA V2 guardrails

These two ledgers allow up to two distinct simultaneous positions and four entries per session, block equivalent setups, enforce a ten-minute cooldown on similar levels after an exit and stop taking new entries before 15:00. The option book must show persistent bid support. The premium plan starts with three completed premium candles and caps upside using chart levels, a volatility/delta/time estimate and two risk units. Planned one-lot loss after costs must be ₹1,000 or less, planned net upside at least ₹400 and planned net reward/risk at least 1.5×.

At an assumed quantity of 65, entry ₹100, stop ₹92 and target ₹116 translate to planned net risk ₹560 and upside ₹1,000, about 1.79×, before execution slippage. If the nearest credible target gives only ₹350 net upside, there is no eligible trade. Opening Range V2 uses the baseline premium plan.

## Reading a backtest

Select the specific ledger and revision. Historical replay uses completed underlying spot candles and reports index points. Live paper results incorporate contract premiums, Greeks, the order book, one-lot quantity and brokerage. Expiry and OI strategies require their corresponding historical reference inputs. Check covered sessions before interpreting the result.

[Back to project README](../../README.md)
