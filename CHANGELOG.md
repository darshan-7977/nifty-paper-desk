# Changelog

Record every change to this project here. Use **Unreleased** while preparing a change or add a dated entry when it is delivered. Record what changed, why, what files or behavior are affected, what happens to existing data, and which checks actually ran.

## Unreleased

No pending entries.

## 2026-12-10 · Windows PowerShell launcher startup fix

- Resolve the default private config path inside the script body so Windows PowerShell can find it when launched by the CMD files. Existing private configurations and VPS state are unchanged.
- Verified first-run config creation, the existing-config menu and clean menu cancellation with Windows PowerShell.

## 2026-12-10 · Windows VPS operations launchers

- Added a private fill-in SSH configuration and launchers for admin forwarding, monitoring, archive downloads, project updates, and stop/start. Added a separate confirmed removal launcher requiring a verified local backup before deletion.
- The launchers target the documented Paper Desk deployment paths and Compose project. They do not change the server runtime, strategy rules or archive formats, and credentials stay outside Git.
- Checked PowerShell and Bash syntax and ran mocked SSH/SCP fixtures for downloads, confirmation, backup verification and removal.

## 2026-12-10 · Unattended paper worker and read-only monitor

- Moved the shared execution engine into a Node worker thread for Compose and kept browser mode for direct Node launches. Persisted balances, positions and switches. Worker mode rejects browser journal writes and disables live order routes.
- Added a password-protected read-only monitor on a separate loopback port. Added configurable ports, resource limits, log rotation and a 500 MiB raw tick recording cap. Strategy rules, replay versions and order archive paths are preserved.
- Exercised a browserless paper exit with mocked Dhan data, verified archive deduplication and settings recovery across restart, and checked monitor authentication and route isolation.

## 2026-12-09 · Manual token replacement

- Added a loopback-only password form and replace endpoint for manually pasted Dhan Web tokens. The desk verifies the token against the expiry-list API, saves it to the private data folder and reconnects active feeds without restarting the process. Successful replacement selects manual scheduling.
- Preserved existing tokens when validation or the cache write fails. Automatic renewal remains available as a separate control. No paper rules, archive formats or trading routes changed.
- Checked JavaScript syntax and mocked token verification, credential rejection, rotation, failed persistence and restart recovery.

## 2026-12-09 · Wider premium stops and larger paper risk budgets

- Added Risk plan 3. Each ledger starts at ₹25,000 and can deploy up to ₹50,000 as profits accumulate. Planned risk is capped at ₹2,000 per trade and ₹3,000 per session, including existing open risk.
- Widened initial stops using eight completed premium candles, spread padding and volatility. The stop is at least 6% below entry. Preserved realistic target caps and the thresholds recorded on existing positions. Risk plan 2 P&L carries forward and remains filterable.
- Verified JavaScript syntax and ran fixtures for cash growth, wider stop acceptance, risk rejection and revision compatibility.

## 2026-12-09 · Independent paper accounts and managed EMA exits

- Introduced Risk plan 2 with ₹25,000 per ledger, ₹1,500 daily risk budget, buffered premium stops and near-term targets. Added confirmed EMA failure exits, premium swing trailing and a cooldown after certain repeat losses.
- Made saved paper orders authoritative for journals and comparisons and showed saved disk diagnostics. Added execution filters for legacy and new fills. Open legacy positions keep their original exit rules and replay labels are preserved.
- Backed off after HTTP 429 while retaining the last good candles. Expanded commentary with price action, range, key levels and saved paper activity.
- Checked script syntax and ran fixtures for cash and loss isolation, premium plans, EMA exits, disk precedence, journal filtering and commentary.

## 2026-12-09 · Show copied office records

- Added read-only archive loading so closed paper trades copied from another machine appear in the strategy journals and comparison. Browser records take precedence on duplicates. Archived open snapshots stay inactive.
- Added archive reload, tick file count/date range and date-selectable disk diagnostics to API usage. Direct Node and Docker Compose continue using their existing data roots and file formats.
- Checked JavaScript syntax and tested archive reading against the copied order, log and tick files. Browser fixtures covered duplicate keys, journal visibility and isolated execution state.

## 2026-12-09 · Strategy guides and light dashboard

- Added individual Markdown guides for all 11 paper strategy versions. Each covers its signal, guardrails, worked bullish and bearish examples, and common rejection cases. The shared guide explains fills, brokerage, capital and replay limits.
- Applied a light palette to the sidebar, market, journals, trade details, replay, diagnostics and live-order ticket. Used warm accents for live controls and signed green/red net P&L in the paper journal.
- Standardized dates rendered by the dashboard as DD-MM-YYYY and times as HH:mm in market time. Native date pickers use browser locale. API dates, underlying timestamps, ledgers and archive formats retain their existing representation.
- Displayed paper trades, open positions, replay exits and diagnostics newest first. API routes sort by name. Preserved deliberate ranking for option candidates and numeric strike order in the explorer.
- Checked all JavaScript syntax and ran browser-script fixtures for midnight date formatting, same-day filtering, journal ordering, position selection, expiry labels and diagnostics. Verified links and scenario tables in all 11 guides. No strategy or execution code changed.

## 2026-12-08 · 15-minute Opening Range V2 and paper entry switches

- Added Opening Range V2, using the completed 09:15–09:30 NIFTY candle to set its range and later completed 15-minute closes to confirm a break. The version has its own journal, replay selection, and comparison row. V1's existing five-minute confirmation remains available under its own version and is disabled for new entries by default.
- Added a persistent per-ledger paper entry switch. Disabling entries preserves the journal and leaves open positions eligible for exit. The global paper switch and the separate live ticket are unaffected.
- Verified incomplete and completed 15-minute confirmations, date/session boundaries, replay selection, default/persisted state, and the disabled-entry/open-exit paths with fixtures.

## 2026-12-08 · Flexible strike and OI explorer

- Added expiry, strike window, side, and whole-chain search controls. Watch-only contracts remain visible even when no strike qualifies for paper execution.
- Split chain snapshot quotes and OI from streamed execution quotes. Added the chain reference spot, completed-session price range, and separate nearby and full-expiry OI leaders.
- The desk rolls to the next available expiry after the expiry-day close. Research selection does not change strategy thresholds, subscriptions, ledgers or log formats.
- Verified rollover, empty research results, whole-chain search, OI groups and browser script loading with fixtures.

## 2026-12-08 · Sidebar, commentary timeline, versioned backtests and prototypes

- Added collapsible navigation and completed 5/10/15/30/60-minute, daily and weekly price-action commentary.
- Extended the spot-candle backtest to every strategy and existing version. Added five-year date validation, chunked requests, optional historical context for OI and expiry, cancellation and separate versioned run records.
- Added automatic/manual token scheduling and a confirmed manual-update action.
- Added disarmed-by-default Expiry Burst and OI Wall Rejection paper ledgers with a one-entry-per-day limit. Existing rules and log schemas are preserved. Docker uses its current data mount for the new preferences and run records.
- Verified all ten replay selections, missing-input coverage, commentary buckets, prototype signal and disarmed state, token mode persistence and simulated manual renewal, installed endpoints and separate backtest record writes.

## 2026-12-08 · EMA replay, dated journals, live ticket, and deployment

- Added an EMA20 V1/V2 spot-candle replay tab and independent per-ledger date filters for closed trades and realized P&L.
- Separated individual paper scanners into strategy files and isolated replay and live order UI modules. Existing paper ledger IDs, storage, and signals are preserved.
- Added a distinct manually confirmed one-lot limit ticket, locked by default, with broker lookup and a local audit. Paper entries never reach the live routes.
- Added Docker Compose with a read-only environment mount, loopback-only host port, and persistent host data folder.
- Verified browser script syntax, historical replay and date validation with fixtures, parity of existing scanners, locked and confirmed live paths using a fake broker, and Compose configuration. No real order was placed. Docker image execution requires the Linux container engine.

## 2026-12-07 · GitHub distribution

- Prepared the app and documentation for the shared GitHub repository. Added a placeholder environment example, ignored private credentials and generated session data, and documented installation and updates from another computer.
- Recorded the requirement to commit and push future changes together with changelog updates. Application runtime and existing local records are unchanged.


## 2026-12-06 · Automatic Dhan token updates

### Added

- Added server-side renewal roughly 30 minutes before token expiry and optional PIN/TOTP fresh generation. The existing environment lookup supplies the initial credentials.
- Added private local persistence, updated REST authentication and feed reconnection on rotation, and a dashboard header showing token state, last update, expiry and next attempt.
- Added sanitized authentication diagnostics and excluded the cache and local environment files from Git.

### Data and compatibility

- The existing parent environment file and all strategy ledgers retain their contents. Renewal can invalidate the previous token for other clients. A changed seed takes priority after a restart.
- Default renewal needs an active Dhan Web token. Optional generation requires local Dhan PIN and TOTP setup. A stopped server cannot renew.

### Verification

- Checked scheduling, de-duplicated renewal, expired and rejected tokens, cache recovery, seed changes, and PIN/TOTP generation against simulated Dhan responses. Checked status redaction and the rotation/reconnect path locally. Did not rotate the active account token during verification.

## 2026-12-06 · Intraday Momentum

### Added

- Added a separate Intraday Momentum ledger for direct breakouts and breakout retests of recent session levels or a tight 30-minute range. The setup combines five-minute price action with optional EMA9/20, RSI14 and 15-minute structure confirmations. It uses existing option chain, executable quotes and exact-premium candle inputs, with no new provider endpoint.
- Added a ₹25,000 starting paper balance, one verified lot, one open position, two daily entries, ₹500 planned trade risk and a ₹1,000 daily loss budget. Added monotonic premium and underlying trailing stops. There is no fixed take-profit for this strategy.
- Exposed the ledger in the strategy navigation, monitor and Commentary. Trade details show the trigger, momentum confirmations and initial/current stop. Its order files use the intraday-momentum archive folder.

### Data and compatibility

- Existing ledger IDs, file paths, strategy rules and saved values are preserved. The new ledger initializes when absent. Raised the validated option-stream ID limit by one to cover the extra open contract at full portfolio occupancy.

### Verification

- Exercised direct and retest signals, chase and one-lot risk rejection, a simulated fill, tightening stop, trailing exit, and preservation of an existing ledger. Checked syntax, local serving, and the momentum archive path. No live fill was tested.

## 2026-12-04 · Application documentation

### Added

- Added [README.md](README.md), covering setup, workflow, all dashboard views and ledgers, market data and API routes, the source layout including HTML and CSS, persistence, diagnostics, troubleshooting, and development checks.
- Added [AGENTS.md](AGENTS.md) so future changes update this changelog as part of delivery.
- Added the retrospective below to capture implemented features predating this file.

### Data and compatibility

- Documentation only. Application code and settings were left unchanged. No migration is required.

### Verification

- Cross-checked feature descriptions and defaults against the installed sources, checked README file links and ledger coverage, and verified the three installed documents.

## Earlier changes · Retrospective

Milestones are listed newest first. They summarize deliveries made before a formal changelog was introduced.

### Capital, diagnostics, and commentary

- Added cash at entry and current and peak cash committed by ledger.
- Added API, feed, server and UI logging with four levels and local JSON Lines records. Credentials and provider response bodies are excluded.
- Added Market Commentary with observed structure, candle pressure, sweeps, compression, approximate premium VWAP and prior-range Fibonacci levels. These outputs are informational.
- Verified capital, commentary fixtures and diagnostics with representative synthetic responses.

### Comparison and historical pivots

- Added date-filtered Failed Breakout and EMA20 V1/V2 comparisons for trade count, brokerage, net P&L and exit reasons.
- Added S1–S3 and R1–R3 in Market and exact-premium candle timestamps.
- Reconciled comparison totals and preserved legacy one-unit quantities from the browser journal.

### Interface and test recordings

- Consolidated V1/V2 under toggles, moved details into a dialog, and added copy actions.
- Removed the estimated-charge input and hid the column unless historical rows have a nonzero value.
- Added hourly spot and option tick JSON Lines and per-trade JSON archives. The browser syncs earlier trades and updates the same file at exit.
- Verified archive partitioning, update and deduplication, journal compatibility and the new view controls.

### V2 and API usage

- Added separate Failed Breakout V2 and EMA20 V2 ledgers with completed-bar checks, duplicate and cooldown controls, concurrent positions, daily limits, and cost-aware plans.
- Added cached historical levels and local endpoint, rate, throttle and WebSocket usage visibility.
- Verified simultaneous simulated V2 entries, the position selector and close path, saved levels and usage counters.

### OI Seller Wall Break

- Added OI zones, PCR context, higher-delta contract selection, a ₹1,00,000 paper balance, and 30/55-point NIFTY stop/target with projected premium thresholds.
- Verified support-break detection, shortlist selection, paper fills and exits without replacing the previous ledgers.

### Historical data and baseline strategies

- Removed the five-minute position exit and added exact-option history, prior-session and opening-range context, strike ranking and premium-level plans.
- Added independent Failed Breakout, Breakout Retest, Opening Range and 5-minute EMA20 ledgers, with ₹20 brokerage on each side.
- Verified live historical and chain responses and used synthetic data to exercise all four order paths.

### Initial Paper Desk and one-lot fills

- Created the local read-only Dhan dashboard and paper desk with live spot, options depth, Greeks and a browser journal.
- Added verified exchange lots and richer trade details, preserving original quantities on older one-unit rows.
- Verified live Dhan packets and lot lookup, and checked simulated entry and exit behavior.

## Future entry template

- **Changed:** What changed, why, and which views, files or settings it affects.
- **Data and compatibility:** Defaults, migration, or effect on old records.
- **Verification:** Checks actually run and what remains unverified.


