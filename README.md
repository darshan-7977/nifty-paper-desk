# NIFTY Paper Desk

NIFTY Paper Desk is a local Windows application that reads DhanHQ market data and simulates buying NIFTY calls and puts. It shows why strategies are waiting, entering, or exiting, and records paper trades for comparison. Paper fills, positions and capital are local simulations. The separate Live orders screen is locked by default and submits only manually confirmed tickets.

- [Setup and workflow](#setup-and-workflow)
- [Dashboard views](#dashboard-views)
- [Strategy rules](#strategy-rules)
- [Fills, exits and capital](#fills-exits-and-capital)
- [Architecture and API](#architecture-and-api)
- [Source files](#source-files)
- [Storage and diagnostics](#storage-and-diagnostics)
- [Troubleshooting and development](#troubleshooting-and-development)
- [Changelog](CHANGELOG.md)

## Setup and workflow

**Requirements:** Windows, Node.js 22, a modern browser, DhanHQ market-data access, and write access to the project directory. The desk uses HTML, CSS, plain JavaScript and Node built-ins. It needs no package installation, Python runtime, database, or build step.

1. Add `DHAN_CLIENT_ID` and `DHAN_ACCESS_TOKEN` to a local `.env`. The server looks next to `server.js` first and falls back to the parent testing folder's `.env` if a local file is absent.
2. Double-click [Open Paper Desk.cmd](<Open Paper Desk.cmd>). It starts `node server.js --open` and opens [the local dashboard](http://127.0.0.1:8766). To start it from PowerShell, run `node server.js` from the paper desk directory and open the same address.
3. Click **Connect data**. Market data can be monitored with paper entries disarmed. Turn on **Auto paper entries** when you want the simulator to open positions. The switch applies to all ledgers; changing tabs or versions changes only the view.
4. To exit manually, select the open position if there is more than one and click **Close at live bid**. Disarming new entries still allows existing positions to exit while data is connected.
5. **Disconnect** stops the feed and disarms entries. Open positions stay in the browser ledger and resume monitoring when data reconnects. Ctrl+C lets Node attempt to flush pending tick and log writes before stopping.

```dotenv
DHAN_CLIENT_ID=your_client_id
DHAN_ACCESS_TOKEN=your_access_token
```

The desk checks the token once a minute while the server is running, beginning about **30 minutes before expiry**. In default **Automatic renewal** mode, start with an active Dhan Web token in `.env`. Dhan's renewal call replaces that token, so other applications still holding the old token can lose access. If the server misses the window and the seed expires, supply a fresh Dhan Web token and restart.

Optional **Automatic generation** uses Dhan's documented PIN/TOTP endpoint. Locally configure both `DHAN_PIN` and `DHAN_TOTP_SECRET` (the Base32 TOTP setup secret, not a six-digit code) through the private runtime environment or its private `.env`. The server keeps this mode separate from Web-token renewal and can obtain a fresh token after expiry. Keep private setup values outside shared files and messages. PIN/TOTP is unnecessary in default renewal mode. [Dhan authentication SDK](https://github.com/dhan-oss/DhanHQ-py/blob/main/src/dhanhq/auth.py)

The browser shows the last update, expiry and next attempt in India time. The initial update time is taken from the existing token's issued-at claim. New tokens are used automatically for REST calls and the desk reconnects its active live streams. A rotated token is saved server-side in `.dhan-token.json` to survive a restart. The parent environment file is left as configured. Replacing the seed and restarting makes the old cache ineligible. The server exposes timestamps and state only. No token, PIN, TOTP secret or authentication URL is included in status responses or logs.

## Dashboard views

| View | Purpose |
| --- | --- |
| **Market** | Live index price and connection status; prior-session, opening and recent ranges; five-minute EMA; strategy status; options shortlist with bid/ask, visible depth, Greeks, IV, OI, exact-premium candle range and timestamp; historical S1–S3 and R1–R3. |
| **Failed Breakout** | Toggle between V1 and V2. Each version has its own position state, capital figures, journal and reasons for passing or blocking a setup. |
| **Breakout retest** | Prior-session breakout and retest signals, with an independent ledger. |
| **Opening range** | V1 and V2 have separate journals. V2 is selected initially and uses completed 15-minute break confirmation. |
| **5-minute 20 EMA** | Toggle between V1 and V2. Each version has an independent ledger. |
| **Intraday Momentum** | Separate all-session breakout/retest ledger, available paper cash, and live premium and underlying trailing stops. |
| **OI Seller Wall Break** | OI support/resistance candidates, put-call ratio (PCR), high-delta options, available paper cash, and journal. |
| **Comparison** | Rows for Failed Breakout, EMA20 and Opening Range, with V1 and V2 for each. Shows trade count, brokerage, net P&L, and exit-reason counts for closed trades by exit date. The default window covers seven calendar days. Earlier one-unit trades retain their original quantity. |
| **API usage** | Endpoint counters, recent rate, latest status, HTTP 429 responses, WebSocket activity, archive state, and filterable diagnostics. |
| **Expiry Burst / OI Wall Rejection** | Independent paper-only prototypes. Each requires separate opt-in and supports one entry per day. |
| **Commentary** | Candle-based descriptions of structure, price bursts, compression, sweeps and strategy status; approximate option VWAP, prior-range Fibonacci levels, EMA and ATR. |

**Trade details** opens a dialog without expanding the journal row. It includes times, quantity, entry cash, setup evidence, ranking and Greeks, premium and book snapshots, stop and target rationale, and exit reason. V2 records the signal candle, planned net risk/reward and observed best/worst executable bid while active. Older trades can have fewer fields. Copy buttons use the local browser clipboard. The app displays India time throughout.

## Strategy rules

The [strategy guides](docs/strategies/README.md) cover each available ledger version with worked long, short and blocked-entry examples. They also explain how the underlying signal becomes a paper fill and how to interpret a spot replay.

### Current paper execution revision

New fills use **Risk plan 3**. V1 and V2 still identify the underlying signal rules. Use the paper execution filter in a journal or Comparison to distinguish new fills from legacy orders. Plan figures below this section describe legacy execution. Spot-only replay continues to use its existing revisions.

- **Independent accounts.** Each strategy or version starts with ₹25,000. Realized losses reduce available cash and realized profits can grow it toward the ₹50,000 deployment ceiling. Risk plan 2 fills carry forward into the account. New entries must fit within the ₹3,000 session risk budget after same-day net losses and the initial planned loss on every open trade. Every strategy has a ₹2,000 per-trade risk limit. The budget includes ₹40 round-trip brokerage. Gaps can exceed planned loss.
- **Stops and targets.** The stop sits below the eight-bar premium low with spread and volatility padding. Its distance from entry is also at least the greater of 6% of premium and 1.75 times the average recent one-minute true range. Fixed targets use the lowest of a nearby confirmed premium swing, a volatility estimate for up to 15 minutes, and twice planned net risk. The fill needs ₹400 potential net reward and 1.5× reward/risk after fees. Momentum keeps its trailing exit. OI Seller Wall Break uses the shared premium exit plan for new fills.
- **EMA management.** A wrong-side five-minute EMA close plus a completed break of post-entry premium support can exit at an executable bid. After one risk unit of favorable bid movement, a confirmed premium swing can tighten the stop. Failed Breakout V1 and OI Seller Wall Break cool down for ten minutes after a similar losing setup.
- **Archives and market data.** Journals, Comparison and diagnostic events read saved files. New closes appear after saving. The first closed copy on disk is authoritative. Open positions and account controls use the active browser ledger. HTTP 429 on history pauses both live candle loops for one minute, retains last good data and keeps freshness gates in effect.
- **Commentary.** Each interval shows the price pattern, range and close, levels to watch and saved paper activity where available. The commentary tab separately displays current option indicators and strategy status.

### Shared entry pipeline

Completed one-minute NIFTY candles provide historical ranges. Five contiguous minutes form a completed five-minute candle. The 20 EMA is seeded with the average of 20 closes; the V2 volatility measure averages 14 five-minute true ranges. The app selects the nearest available expiry and fetches candles for each exact shortlisted option.

The general shortlist ranks up to two calls and two puts within 350 NIFTY points of spot. It favors absolute delta near 0.55, a narrow chain spread and a lower theta cost relative to premium. Candidates require positive OI and volume, a verified lot, directional absolute delta 0.35–0.70, IV 5–65, positive gamma and vega, negative theta, and absolute theta no greater than 25% of the last premium. The OI strategy ranks its own shortlist.

A candidate normally has 45 seconds to qualify. The desk checks that the latest index candle is current, spot and option quotes are fresh, chain Greeks are no more than 25 seconds old, and the displayed ask can fill the lot. Maximum spread is the lower of ₹2 and 1.5% of the ask. The entry check also requires displayed bid support and new option volume with a print near or above the prior ask. Failed Breakout requires five-level bid depth at least 1.15× ask depth. V2 also checks that bid support persists across consecutive updates. These are observable book and trade proxies.

### Signals by ledger

| Ledger | Setup |
| --- | --- |
| **Failed Breakout V1** | Watches prior-session high/low and the last three contiguous completed one-minute bars. A two-point sweep followed by a two-point reclaim within 45 seconds creates a call candidate at support or a put candidate at resistance. |
| **Breakout retest** | NIFTY moves more than four points through the prior-session high/low, returns within three points and then continues at least four points beyond it. The five-minute retest window belongs to setup formation. |
| **Opening Range V1** | Legacy scanner, disabled for new entries by default. After the first 15 completed minutes, a completed five-minute close crosses more than two points outside the range relative to the preceding five-minute close. |
| **Opening Range V2** | The completed 09:15–09:30 candle provides the range. A subsequent completed 15-minute candle must cross and close more than two NIFTY points outside it. The previous 15-minute close must be on the other side of that threshold. |
| **EMA20 V1** | A completed five-minute candle touches the preceding EMA and closes on the proper side of a rising/falling current EMA with matching candle direction. |
| **OI Seller Wall Break** | Watches the strongest qualifying put and call OI zones (at least 5,00,000 OI, within 350 points) alongside prior-session and pivot levels. It watches within 45 points and requires a five-point break. PCR provides context. Options need absolute delta of at least 0.60 plus the shared Greek checks and premium confirmation. Starting paper capital is ₹1,00,000. A 30-point NIFTY stop and 55-point target are also projected into premium using absolute delta × 0.9. |
| **Failed Breakout V2** | Added to reduce fee-heavy repeat entries. Requires a completed one-minute reclaim after sweeping a saved prior-session, opening-range, or S1/R1 level. The required distance is at least two points or 12% of five-minute volatility, whichever is larger. |
| **Intraday Momentum** | Direct break or confirmed retest at the previous three completed sessions’ highs/lows or a tight 30-minute consolidation. Entry requires follow-through beyond the signal candle. One position, two daily entries, and no fixed profit target. |
| **EMA20 V2** | Added to test tighter entries, reachable targets and completed-bar invalidation. Requires a three-bar EMA slope of at least 12% of five-minute volatility, a directional touch and reclaim/rejection, and proximity to the trigger. |

The baseline ledgers and Opening Range V2 use the shared premium plan. It requires eight contiguous completed one-minute premium bars and a bullish last bar relative to its open and prior close. The stop sits below the four-bar premium low with a spread buffer. The target references the recent premium range or prior-session high, with a two-times-risk fallback when there is no overhead reference. Entry requires at least 1.5× planned reward/risk after brokerage.

V2 allows up to two distinct open positions and four entries per session date in each ledger. It blocks equivalent setups, imposes a 10-minute cooldown on similar levels after exit, and stops opening positions before 15:00. V2 checks three completed premium candles and caps its target by a confirmed premium swing, a volatility/delta/time estimate, and a two-times-risk target. A plan needs no more than ₹1,000 estimated one-lot loss, at least ₹400 net potential reward, and at least 1.5× net reward/risk. Failed Breakout V2 invalidates at a completed one-minute close through the level. EMA20 V2 uses a completed five-minute close through the current EMA. Hard premium stops and targets still apply.

### Intraday Momentum

The scanner uses completed five-minute NIFTY candles. Its anchors are highs and lows from the most recent three available prior sessions and a 30-minute consolidation no wider than three five-minute ATRs. It has no opening-range dependency and can qualify in the normal entry window, including in the afternoon. The settled opening range remains available in Market for context.

A breakout or retest needs a directional candle closing near its extreme, with an ATR extension filter. EMA9/20 alignment, RSI14 above or below the appropriate 55/45 boundary, and 15-minute structure are confirmation inputs. A direct break needs two of those confirmations and a stronger candle. A retest can pass with one confirmation and a fresh directional continuation. Entries still need an eligible exact-option premium, fresh liquidity, option volume and rising completed option candles. Futures volume and index VWAP are outside the current inputs. Pure reversal and EMA pullback entries remain covered by the existing ledgers.

The ledger starts with ₹25,000 paper cash. It allows one verified lot and one open position, a maximum of two entries per session, a ₹500 planned loss per trade including brokerage, and a ₹1,000 daily net-loss budget including the next trade’s planned risk. A fill can exceed its planned loss if a bid gaps. No averaging down. A recent premium low supplies the initial premium stop. A completed NIFTY close violating the buffered setup swing can also exit. After the best executable bid rises by one initial premium-risk unit, confirmed NIFTY swings can tighten the underlying stop and the premium stop follows the best bid at a one-risk-unit distance, with a fee-adjusted breakeven floor when the current bid permits it. Both stops can only tighten. Session exit and manual close still apply. The plan uses no fixed profit target.

### Historical levels and indicators

The browser caches the prior session's high, low, close, pivot, S1 and R1 for the India market date, and adds the opening range once all 15 bars are available. Market calculates the remaining displayed pivots from the saved prices. With `P = (H + L + C) / 3`, S1/R1 are `2P − H` and `2P − L`, S2/R2 subtract/add the prior range, and S3/R3 use `L − 2(H − P)` and `H + 2(P − L)`.

Commentary uses completed index bars and recent sampled ticks to describe moves. It displays Fibonacci retracements from the prior range and a premium VWAP approximation using each completed minute's `(high + low + close) / 3` weighted by its traded volume. Commentary does not claim to identify news causality, profit booking or intentional stop hunting. The extra commentary indicators do not drive entries. India VIX and futures are research ideas, with no active feed in this application.

## Fills, exits and capital

- **New positions:** One verified instrument-master lot. A buy fills at the live ask when the displayed quantity can cover it. A sell fills at the live bid when it can cover the position. Exact contract metadata determines lot size; an unavailable size blocks entry.
- **Timing:** Regular entries start at 09:16 and stop before 15:15. V2 has the earlier cutoff above. Exits can trigger on a premium stop or target, strategy-specific invalidation, the 15:25 session cutoff, or manual close. There is no five-minute position exit in current rules. A stale or insufficient bid delays the fill, and a stop can fill worse than its threshold.
- **P&L:** Gross is `(exit bid − entry ask) × recorded quantity`. Net deducts recorded brokerage and any saved legacy charges. New trades model ₹20 entry and ₹20 exit brokerage and zero taxes. Legacy entries retain their original quantities and costs.
- **Capital:** Cash at entry is premium × quantity plus recorded entry brokerage. Current cash committed sums open positions; peak cash committed accounts for overlapping positions within that ledger's recorded history. OI Seller Wall Break and Intraday Momentum enforce starting paper cash balances.
- **Simulation limits:** Independent ledgers can use the same displayed liquidity. Queue priority, partial fills, market impact, exchange settlement and extra slippage are outside the fill model. A contract without a usable bid can leave a position unresolved.

## Architecture and API

Node binds to `127.0.0.1:8766` and serves only listed frontend assets. The browser uses REST for snapshots and Server-Sent Events (SSE) for streamed updates. Node handles credentials and upstream calls to Dhan. The two SSE connections typically relay spot and option quotes separately.

| Local route | Behavior |
| --- | --- |
| `GET /` and listed frontend assets | Serves the dashboard and its public scripts/styles from a fixed allowlist. |
| `GET /api/feed` | Relays the Dhan spot ticker for NIFTY, ID `13`, segment `IDX_I`. |
| `GET /api/feed?ids=...` | Relays full market-feed packets for up to 19 validated numeric option IDs in `NSE_FNO`. Includes shortlisted options and open contracts. |
| `POST /api/expiries` | Calls Dhan `/v2/optionchain/expirylist` to obtain available expiries. |
| `POST /api/chain` | Calls Dhan `/v2/optionchain` for `x-expiry` and adds verified lot sizes using the public instrument master. |
| `POST /api/history` | Calls Dhan `/v2/charts/intraday` for one-minute candles from seven calendar days ago through the current session. The optional `x-security-id` selects an exact premium; the default is NIFTY. |
| `GET /api/auth` | Supplies token lifecycle state and timestamps to the header. It is a local status query and sends no broker request. |
| `GET /api/usage` | Returns local request counts, last-second data calls, rate-limit responses, socket counts, decoded packets and archive counters. |
| `GET /api/diagnostics` | Returns recent structured diagnostic events from memory. |
| `GET /api/archives` | Reads local closed paper orders, recent disk diagnostics and tick-file inventory. |
| `POST /api/ui-event` | Records an allowlisted browser event supplied as `x-ui-event`; duplicate events are rate-limited. |
| `POST /api/paper-orders` | Validates and archives paper-trade snapshots locally. No broker call is made. |

A chain loop waits 10 seconds after its last cycle; the index and premium history loops wait 14 seconds after their own cycles. The security master is cached per market date. Upstream data request starts are spaced at least 210 ms apart, and option-chain starts at least 3.1 seconds apart. Counters describe this server only and cannot see other apps or browser sessions outside it. Extra tabs connected to this server can still create more upstream sockets.

The server checks packet type, segment, security ID and length before decoding fixed little-endian layouts. Index packets carry price and last-trade time. Full option packets add volume and five bid/ask levels with prices and quantities. Provider disconnect codes are relayed to the UI. The server checks the local host and appropriate origin/fetch metadata on write/feed routes.

## Source files

| File | Responsibility |
| --- | --- |
| [Open Paper Desk.cmd](<Open Paper Desk.cmd>) | Windows launcher. Sets the working directory and starts Node with browser opening enabled. |
| [index.html](index.html) | Page shell, named view regions, connection controls, quote and journal tables, form labels, live status regions and native trade dialog. |
| [style.css](style.css) | Typography, light palette, reusable panels and grids, controls and V1/V2 toggles, responsive breakpoints, table overflow, diagnostics and modal layout. |
| [token-manager.js](token-manager.js) | Reads token timestamps, schedules expiry-based renewal or optional PIN/TOTP generation, updates in-memory credentials and saves the private token cache. |
| [server.js](server.js) | HTTP/SSE entry point, configuration loading, loopback and static allowlist, upstream authentication, pacing, security-master caching, WebSocket decoding, file and diagnostics endpoints and shutdown. |
| [strategies/shared.js](strategies/shared.js) | Candle normalization and aggregation, EMA and range context, baseline strategy registry and signals, common Greek and order-book checks, premium planning, exit conditions and P&L helpers. |
| [strategies/oi-seller.js](strategies/oi-seller.js) | OI Seller Wall Break extension. Builds its PCR/OI context and high-delta shortlist, detects breaks, plans targets and stops, and evaluates exits. |
| [strategies/v2-shared.js](strategies/v2-shared.js) | Registers both V2 ledgers. Calculates cached levels and volatility context, scans candidates, applies repeat-entry and position limits, plans cost-aware trades and validates completed-bar exits. |
| [strategies/momentum.js](strategies/momentum.js) | Independent momentum signals, daily risk/cash limits, exact-premium planning and trailing exits. |
| [market-notes.js](market-notes.js) | Market-commentary rules, premium VWAP approximation and capital calculations. |
| [app.js](app.js) | Browser controller. Restores ledgers, manages feeds and polling, evaluates signals and fills on quotes, syncs order records, and renders views, dialogs, comparisons, diagnostics and clipboard actions. |
| [archive.js](archive.js) | Node writer for hourly JSON Lines ticks and per-order JSON. Closed records cannot be overwritten by a stale open update. |
| [diagnostics.js](diagnostics.js) | Bounded recent-event buffer and sequential daily JSON Lines writes. |
| [CHANGELOG.md](CHANGELOG.md) | Detailed change record. |
| [AGENTS.md](AGENTS.md) | Project guidance for future changes and the required changelog workflow. |

Individual paper scanners live in [strategies/](strategies/). The V1 baseline has separate Failed Breakout, Breakout Retest, Opening Range and EMA20 scanners. V2 has separate Failed Breakout and EMA20 scanners. Registry, market context and execution helpers are shared. Backtest rendering and live ticket controls are isolated in [features/](features/); server-side ticket validation is in [lib/live-orders.js](lib/live-orders.js).

**Browser load order:** The shared strategy helpers load before the individual scanner scripts, including seller and momentum. The browser controller loads before feature-specific view scripts. Navigation selects a view. The paper ledger and engine remain independent from the live ticket.

**HTML and CSS conventions:** Views use section IDs and the `hidden` attribute. Wide tables scroll in their own container. The native dialog keeps long trade evidence separate from the journal. Shared panel and control styles carry across views, with smaller-screen rules wrapping navigation and resizing card grids.

## Storage and diagnostics

| Location | Content and lifecycle |
| --- | --- |
| Browser local storage `nifty-paper-desk-v1` | Ledgers, open positions, closed journals and cached session levels. Storage belongs to the local origin and browser profile. Missing ledgers are initialized and legacy records retain their saved values. |
| `ticks/YYYY-MM-DD/HH-spot.jsonl`, `HH-options.jsonl` | One JSON object per decoded tick. Partitioning uses receipt date/hour in India. `receivedAt` is epoch milliseconds, while the upstream `trade` field is epoch seconds. Node batches writes. |
| `orders/YYYY-MM-DD/<strategy>/<entry-epoch-ms>-<security-id>.json` | One JSON object per paper trade, organized by entry date and strategy. Contains strategy ID, open/closed status and the saved trade payload. Exit updates the original file. Existing browser records sync when the page opens; failed writes retry. |
| `logs/YYYY-MM-DD/events.jsonl` | Daily logs with timestamp, level, source, event and selected metadata such as HTTP status or latency. Provider response bodies and credentials are excluded. |
| Local or parent `.env` | Private Dhan credentials and optional PIN/TOTP settings. This file is outside the static allowlist. |
| `.dhan-token.json` | Private server-only cache for the updated token and its timestamp, tied to the configured client and original seed. It is excluded from static serving and Git. |

Levels are **DEBUG** for successful API request metadata, **INFO** for normal lifecycle activity, **WARN** for recoverable failures or throttling, and **ERROR** for server/network or browser failure events. The UI filter changes display only. On-disk logging includes all emitted levels.

The trade journals and comparison read closed order files from disk. The first closed record at each strategy, timestamp and contract ID is authoritative. The archive view is read-only. Browser positions, simulated cash, auto-entry limits and exits still use the local browser ledger. Clearing browser storage leaves archived closed trades visible when the server can read the files.

Copy the dated folders into the running server data directory, preserving the orders, logs and ticks subfolders. For a direct Node launch the default is the project folder. For Docker Compose it is host **desk-data**. An explicit **PAPER_DESK_DATA_DIR** in the launch environment takes precedence. Open **API usage → Reload archives** to refresh after copying files. Diagnostics reads saved disk events and can show older recorded dates via the diagnostics date selector. The tick inventory shows file counts and dates. Market charts and backtests continue to fetch candles from Dhan. Generated folders have no automatic retention policy. A forced process stop or disk issue can lose buffered ticks. Check recording counters during the test.

## Troubleshooting and development

| Symptom | What to check |
| --- | --- |
| Server does not open | Verify `node --version`. Port 8766 may already be used by an open desk server. |
| Authentication fails | Check the token banner and Auth diagnostics. If the Web token has expired, add a fresh one and restart, or complete the optional PIN/TOTP setup. |
| No live ticks | Check market hours, quote age and diagnostics. Snapshots can work while the live feed is idle. |
| No eligible option or paper entries | Check chain freshness, verified lot size, spread, Greeks, premiums, strategy status and whether auto entries are armed. A setup can pass the NIFTY test and fail the option or cost checks. |
| Position cannot close | Check the selected contract, the feed, and whether the fresh best bid covers the full quantity. |
| HTTP 429 or disconnects | Check **API usage**, Dhan status, and other connected tabs or apps that share the account. |
| Archive pending or logs unavailable | Check folder permissions and free disk space. Browser paper records remain local and order sync retries. |
| Journal seems empty | Reopen the same browser profile and origin. Check comparison dates and the active strategy version. Inspect the archived JSON manually if browser storage was cleared. |

For future edits, read [AGENTS.md](AGENTS.md) and [CHANGELOG.md](CHANGELOG.md). Update the changelog in the same change, and update this README wherever behavior, setup, routes or storage changes. To check JavaScript syntax from PowerShell:

```powershell
Get-ChildItem -File -Filter *.js | ForEach-Object {
    node --check $_.FullName
    if ($LASTEXITCODE -ne 0) { throw "Syntax check failed for $($_.Name)" }
}
```

Check the affected views at available desktop and narrow widths after UI changes. For strategy changes, exercise the setup, fill, exit and P&L on controlled data. For state changes, verify migration and the written records. For the one-week test, keep the rules fixed while collecting the journals and feed recordings. Historical candles are useful for setup research but cannot reconstruct past full depth, executable bids or recorded Greeks by themselves.


## Run from another computer

Clone this repository, install Node.js 22, and copy `.env.example` to `.env` beside `server.js`. Add the Dhan credentials locally and launch **Open Paper Desk.cmd**. For later updates, run `git pull --ff-only` from your clone and restart the desk.

Credentials, token renewal caches, browser storage, ticks, orders and diagnostics are separate on each computer. Avoid running automatic renewal against the same token on both computers simultaneously. Dhan may invalidate the prior token when a desk renews it.


## EMA replay and journal filters

- Each strategy tab has independent **From / Through** filters, inclusive by local exit date. Both dates are required when filtering, must be real calendar dates, and cannot be in the future. **All dates** resets the filter. It changes the journal and realized P&L for the selected dates. Open positions, available cash and historical peak cash still reflect the full ledger.
- **Backtest** lets you choose a strategy, version and date range. It uses completed one-minute NIFTY candles with a next-contiguous-minute open proxy and spot exits at level invalidation, a gap, or the cutoff. It reports directional NIFTY points. It excludes premium P&L, Greeks, bid/ask detail and broker fills, so tick-sensitive triggers can differ from the desk.
- The underlying study is useful for testing whether the entry signal moves in its intended direction. Compare the corresponding paper journal over the same dates before drawing conclusions about option P&L.

## Live orders

Live order placement defaults to off. To enable it later, locally set `DHAN_LIVE_TRADING=true` and restart. Use only the local loopback URL. Dhan's trading account access and source-IP requirements still apply. Opening the live screen disarms its ticket, and the server requires a fresh preview and the exact confirmation phrase before submitting. The ticket sends a single one-lot NIFTY intraday limit order. Sell checks require a matching broker long position and no pending sell. Check status through its correlation reference or the Dhan order book. The app does not automatically retry submissions or manage live stops or cancellations. Use Dhan to manage live positions and orders. A preview or returned order ID does not establish a fill.

Submission attempts and sanitized outcomes are written below `live-orders/YYYY-MM-DD/`. A timeout can leave the outcome unknown. Check the broker order book before trying again. The real broker order path was tested with a fake broker only. [Official Dhan order SDK](https://github.com/dhan-oss/DhanHQ-py/blob/main/src/dhanhq/_order.py)

## Manual token replacement without restarting

Open the loopback dashboard, select **Replace token**, paste a fresh Dhan Web access token and choose **Verify and save**. The desk verifies the token with a read-only Dhan expiry-list request, saves it privately in the data folder, switches token scheduling to Manual, and reconnects active feeds. The existing credential stays selected if Dhan rejects the replacement or the replacement cannot be saved. Set `DHAN_CLIENT_ID` in `.env` during setup. The submitted token updates the private server cache. It does not edit `.env` or enter browser storage.

For VPS administration, use an SSH local port forward to `127.0.0.1:8766` and open that exact address in the browser. Keep the replacement endpoint off monitoring tunnels. The container must have write access to the bind-mounted `desk-data` directory so the saved credential survives recreation. Browser mode and unattended worker mode both support manual replacement.

## Windows VPS launchers

The [ops folder](ops/README.md) contains Windows launchers for the SSH admin tunnel, downloads, updates, stop/start, and separate backup-first removal.

## Unattended Docker worker

Compose runs one paper worker in the Node container. Direct Node launches still default to browser mode. Use a dedicated project directory and the Compose project name **nifty-paper-desk**.

1. Check that loopback ports 8766 and 8767 are free. If either is already in use, set `PAPER_DESK_ADMIN_PORT` and `PAPER_DESK_MONITOR_PORT` to unused ports in the project-local `.env`. Keep the bindings on loopback.
2. Configure the client ID, a fresh Dhan Web token and a private `PAPER_DESK_MONITOR_PASSWORD` of at least 16 characters. The monitor username is **desk**. The container runs as UID 1000 and needs read access to `.env` and write access to `desk-data`.
3. Run `docker compose -p nifty-paper-desk up -d --build`. Forward the admin port over SSH. Open that exact loopback URL and select **Resume auto paper entries** when ready. The master and per-strategy switches persist. Pausing entries leaves position exit management active.
4. Point your own ngrok agent only at the **monitor port**, using HTTPS and the same assigned domain. The password-protected monitor shows worker health, token expiry, account summaries, open positions, commentary and recent closed worker trades. Keep admin access and **Replace token** on the SSH tunnel.

### Worker persistence and updates

The worker schedules weekdays from 09:14 through 15:34 India time. Strategy entry and exit windows still apply. This schedule does not account for exchange holidays. The worker waits for usable market quotes before fills.

The worker saves positions, cash history and switches in `desk-data/paper-worker-state.json` before publishing fills. The dated order archive remains separate. After a restart the worker restores its state and reconciles the archive. Existing browser positions are not imported into the worker account. Close browser-mode positions before switching and use the dated archives to view the old trades.

Worker mode defaults to manual renewal unless the data folder already contains an automatic preference. The SSH admin token form validates and loads the token without restarting the container.

Compose limits the desk to 0.75 CPU and 512 MB memory and rotates container logs. Raw tick capture pauses at 500 MiB without deleting files. Orders and paper execution continue. Download and verify older ticks before removing them, then restart this project to recalculate usage. Diagnostic and order files are retained separately.

For app updates, run `git pull --ff-only origin main` then `docker compose -p nifty-paper-desk up -d --build` after market close. Check the worker heartbeat on the monitor. Keep deployment commands scoped to this Compose project.

## Docker Compose

Install and start Docker Desktop or Docker Engine with Compose. In a clone, create your real `.env` beside `compose.yaml` from `.env.example`, and create a writable `desk-data` directory. Stop any native Paper Desk using port 8766, then run:

```powershell
New-Item -ItemType Directory -Force desk-data
docker compose -p nifty-paper-desk up --build -d
```

Open the loopback admin dashboard through SSH when using Compose. Browser-mode journals stay tied to their existing profiles. Compose publishes the port only on host loopback. The environment file is mounted read-only, and the image contains only app sources. Host `desk-data` stores diagnostics, tick files, paper and live order records, and the private token cache across container replacement. Run `docker compose -p nifty-paper-desk logs -f` for process output. On Linux, ensure the bind-mounted directory is writable by the container's `node` user (UID 1000). Compose uses the unattended worker.


## Sidebar, timed commentary and research runs

- **Menu** collapses the sidebar. Market, paper strategies, research and account controls have expandable groups. On narrow screens the menu starts collapsed.
- **Commentary** adds a scrollable chronological price-action timeline for 5, 10, 15, 30 and 60 minutes, daily and weekly. It describes completed bars using candle strength, sweeps, highs/lows, and compression. Statements reflect observations, not claims about participant intent. Intraday buckets start at the market open; partial or incomplete intervals are excluded.
- **Backtest** accepts up to five calendar years, subject to Dhan's available history. Requests are batched by 30 calendar days with up to seven extra warm-up days per batch. The monitor reports data coverage and supports cancellation. Each valid run and outcome is written to a dedicated `backtests/YYYY-MM-DD/` record with strategy, named version, rule revision, source model, dates and results. Original diagnostic logs, tick archives and paper-order file formats are preserved.
- For **Expiry Burst**, upload historical expiry dates as `{"expiryDays":["2025-01-02"]}` using exchange-verified dates. For **OI Seller Wall Break** and **OI Wall Rejection**, upload timestamped point-in-time data as `{"oiSnapshots":[{"t":1735800000,"support":[{"level":23500,"oi":600000}],"resistance":[{"level":23700,"oi":800000}],"pcr":1.1}]}` with epoch seconds and the original strikes and OI. The values shown are example data only. The replay uses only available as-of snapshots within 25 seconds and reports the covered sessions. The ordinary candle API cannot supply a historical full-chain OI wall. No uploaded context data is added to the existing log files.
- **Token renewal** can be set to Automatic or Manual in the header. The preference is persisted privately in `.dhan-auth-mode`. **Update token now** requests an update after confirmation, subject to the configured Dhan renewal or generation flow. The broker may invalidate the old token. A Dhan Web token that expired still needs a replacement or configured PIN/TOTP generation.
- **Expiry Burst** requires the selected expiry to match today, then a five-minute expansion candle with a directional close beyond the previous 30-minute range. **OI Wall Rejection** seeks a completed sweep and reclaim around qualifying put/call OI walls. It differs from existing OI Seller Wall Break, which seeks continuation through a zone. Both use the shared paper fill, premium, and exit checks. Each prototype is disarmed by default and requires its own checkbox plus the global paper switch. Existing strategy behavior and the live ticket remain unchanged. A separate checkbox only controls new prototype entries.

In Docker, the new backtest records and token preference are written under the existing mounted `desk-data` folder.


## Strike shortlist and OI snapshots

Market shows two distinct views. The **Strike shortlist** explorer can browse the desk expiry or any listed research expiry, show five, ten or twenty listed strikes each side of ATM or the entire chain, filter calls or puts, and search an exact strike across the displayed expiry. Use **Refresh research expiry** to refresh a separately selected expiry. Snapshot bid/ask fields come from the chain response rather than streamed option packets. A watch-only row is not eligible just because it is visible.

The expandable **Paper execution shortlist** continues to show the strategy-ranked contracts, live bids/asks, Greeks and premium candles. The active desk expiry rolls to the next listed expiry after 15:30 on expiry day. Research selection does not change orders, strategy thresholds or market subscriptions.

The explorer displays the chain's reference spot and the high/low/last close from today's completed NIFTY candles separately. Nearby put and call OI concentrations are the largest positive OI on each respective side of the snapshot's spot within the selected strike window. Whole-expiry concentrations use every strike. OI is a contract count for that expiry and timestamp, not a record of where NIFTY traded earlier. Missing OI, quotes and lot sizes display as unavailable.


## Per-strategy paper entry switch

Every paper strategy or version has an **Enable new paper entries for this version** switch. The preference is saved in the current browser profile and requires the global **Auto paper entries** switch as well. Disabling a version blocks new fills and clears its pending setup. It keeps its journal, permits manual exits, and continues monitoring any open paper positions while connected. Existing ORB trades stay in the V1 ledger. V1 starts disabled and the new V2 starts enabled for new paper signals, subject to the global switch. Prototype ledgers keep their default-off behavior and daily entry caps.
