'use strict';

const fmt = (n, digits = 2) => n == null || !Number.isFinite(Number(n)) ? '—' :
  Number(n).toLocaleString('en-IN', { maximumFractionDigits: digits });
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
});
const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const displayDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split('-').reverse().join('-') : '—';
const stamp = ms => Number.isFinite(ms) ? displayDay(calendar.format(ms)) + ' ' + clock.format(ms) : '—';
const money = value => '₹' + fmt(value);
const label = leg => displayDay(leg.expiry) + ' · ' + leg.strike + ' ' + leg.side;
const band = value => value ? fmt(value.low) + ' / ' + fmt(value.high) : '—';

const isPrototype = id => ['expiry-burst', 'oi-wall'].includes(id);

const monitoredLegs = state => [...state.legs, ...(state.seller?.legs || [])];
const positionsFor = id => isV2(id) ? ledgers[id].positions || [] : [ledgers[id].position].filter(Boolean);

const openPositions = () => strategies.flatMap(({ id }) => positionsFor(id));


function subscribe(state) {
  const ids = [...new Set([...monitoredLegs(state), ...openPositions()].map(leg => leg.id))].sort();
  const signature = ids.join(',');
  if (signature === state.signature) return;
  state.signature = signature;
  state.optionFeed?.close();
  state.quotes.clear();
  state.v2Flow.clear();
  if (!signature) return;
  state.optionStatus = 'Connecting option depth';
  state.optionFeed = stream('/api/feed?ids=' + signature, q => onQuote(state, q),
    status => { state.optionStatus = status; });
}

function closeTrade(id, q, reason, p = ledgers[id].position) {
  const ledger = ledgers[id];
  ledger.journal.unshift({ ...p, exit: round(q.bid), exitAt: Date.now(), exitBidQty: q.bidQty, reason });
  if (isV2(id)) ledger.positions = positionsFor(id).filter(position => position !== p);
  else ledger.position = null;
  if (run && !isV2(id)) {
    const signal = run.signals[id];
    signal.candidate = null;
    signal.cooldown = Date.now() + 60000;
    signal.status = 'Closed · ' + reason;
  }
  save();
  syncOrders();
}

function onQuote(state, quote) {
  if (run !== state) return;
  const now = Date.now();
  const previous = state.quotes.get(quote.id);
  state.quotes.set(quote.id, quote);
  const flow = state.v2Flow.get(quote.id);
  const supports = book(quote, now) && quote.askDepth > 0 && quote.bidDepth >= quote.askDepth * 1.10 &&
    quote.sell > 0 && quote.buy >= quote.sell;
  if (supports) state.v2Flow.set(quote.id, { at: now, count: flow && now - flow.at <= 2500 ? flow.count + 1 : 1 });
  else state.v2Flow.delete(quote.id);
  for (const strategy of strategies) {
    const id = strategy.id, ledger = ledgers[id], signal = state.signals[id];
    const isSeller = id === sellerId;
    const isMomentum = id === momentumId;
    const isEma = id === 'ema' || id === 'ema-v2';
    const candidates = isSeller ? state.seller?.legs || [] : state.legs;
    const leg = candidates.find(item => item.id === quote.id);
    const v2 = isV2(id);
    const positions = positionsFor(id);
    for (const p of positions) {
      if (p.id !== quote.id || !canExit(p, quote, now)) continue;
      const revised = usesManagedPaperPlan(p);
      if (v2 || (revised && !isMomentum)) {
        p.bestBid = Math.max(p.bestBid, quote.bid);
        p.worstBid = Math.min(p.worstBid, quote.bid);
      }
      const stop = p.stop, structureStop = p.structureStop;
      const reason = revised && isEma ? managedEmaExit(p, quote, now, state) :
        revised && isSeller ? exitReason({ ...p, setup: null }, quote.bid, now, state.spot) :
        isMomentum ? momentumExit(p, quote, now, state) :
        v2 ? v2Exit(id, p, quote.bid, now, state) :
        (isSeller ? sellerExit : exitReason)(p, quote.bid, now, state.spot);
      if (reason) closeTrade(id, quote, reason, p);
      else if (p.stop !== stop || p.structureStop !== structureStop) save();
    }
    if (!strategyEnabled[id] || (!v2 && positions.length)) continue;
    const setup = signal.candidate;
    if (!setup || now > setup.until || leg?.side !== setup.side) continue;
    const minute = minuteIST(now / 1000);
    if (minute < 556 || minute >= 915 || now < (signal.cooldown || 0)) {
      signal.status = 'Candidate · entry window or cooldown';
      continue;
    }
    if (!state.context?.last || now - state.context.last.t * 1000 > 125000) {
      signal.status = 'Candidate · waiting for fresh index candles';
      continue;
    }
    if (isMomentum) {
      const block = momentumGuard(ledger, setup, state.spot, now);
      if (block) { signal.status = block; continue; }
    }
    if (v2) {
      const block = v2EntryBlock(id, ledger, setup, state, quote, now);
      if (block) { signal.status = label(leg) + ' · ' + block; continue; }
    }
    const guard = entryBlock({ quote, previous, leg, chainAt: state.chainAt, spot: state.spot,
      setup, now, reversal: id === 'sweep' || id === 'sweep-v2' || id === 'oi-wall' });
    if (guard) { signal.status = label(leg) + ' · ' + guard; continue; }
    const candlesForLeg = state.histories.get(leg.id) || [];
    const plan = realisticPaperPlan(candlesForLeg, quote, now, leg.paper_lot_size, isMomentum);
    if (plan.block) { signal.status = label(leg) + ' · ' + plan.block; continue; }
    if (isMomentum) {
      const buffer = Math.max(2, 0.1 * setup.atr);
      Object.assign(plan, { momentum: true, target: null, targetWhy: 'Trailing stop, no fixed target',
        niftyStop: setup.side === 'CE' ? Math.min(setup.level, setup.bar.low) - buffer :
          Math.max(setup.level, setup.bar.high) + buffer });
    }
    const account = paperAccount(ledger.journal, positionsFor(id), now);
    const riskBlock = paperEntryBlock(account, plan, quote, leg.paper_lot_size);
    if (riskBlock) { signal.status = label(leg) + ' · ' + riskBlock; continue; }
    if ((id === 'sweep' || isSeller) && ledger.journal.some(t => t.side === setup.side &&
        now - t.exitAt < 600000 && tradeNet(t) < 0 && Math.abs(t.setup?.level - setup.level) <= 5)) {
      signal.status = 'Similar losing setup is cooling down for ten minutes';
      continue;
    }
    if (isPrototype(id) && ledger.journal.some(t => sessionKey(t.at / 1000) === sessionKey(now / 1000))) {
      signal.status = 'Prototype has already traded today';
      continue;
    }
    if (!engineEntriesAllowed()) { signal.status = 'Passed · ' + label(leg) + ' · auto entries off'; continue; }
    const position = {
      id: leg.id, expiry: leg.expiry, strike: leg.strike, side: leg.side, at: now,
      quantity: leg.paper_lot_size, brokerage: 40, entry: round(quote.ask), paperRevision,
      bestBid: quote.bid, worstBid: quote.bid,
      stop: plan.stop, target: plan.target, setup, plan,
      evidence: { spot: state.spot.price, bid: quote.bid, askQty: quote.askQty, bidDepth: quote.bidDepth,
        askDepth: quote.askDepth, buy: quote.buy, sell: quote.sell, lastTrade: quote.price,
        priorAsk: previous.ask, volumeChange: quote.volume - previous.volume, iv: leg.implied_volatility,
        Greeks: leg.greeks, oi: leg.oi, score: leg.score, rank: candidates.filter(x => x.side === leg.side).indexOf(leg) + 1,
        premiumClose: candlesForLeg.at(-1)?.c, premiumPrevious: candlesForLeg.at(-2)?.c },
    };
    if (isMomentum) Object.assign(position, { bestBid: quote.bid, worstBid: quote.bid,
      structureStop: plan.niftyStop });
    if (v2) {
      ledger.positions = [...positionsFor(id), position];
    } else ledger.position = position;
    signal.candidate = null;
    signal.pending = null;
    signal.status = 'Filled · ' + label(leg);
    save();
    syncOrders();
  }
}

async function post(state, name, headers = {}) {
  const response = await fetch('/api/' + name, { method: 'POST', headers, signal: state.abort.signal });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.message), { status: response.status });
  return data;
}

async function chainLoop(state) {
  try {
    const now = Date.now(), today = calendar.format(now);
    if (state.expiryListDay !== today || now - (state.expiryListAt || 0) >= 900000 ||
        !nextDeskExpiry(state.expiries || [], now)) {
      const dates = await post(state, 'expiries');
      if (run !== state) return;
      state.expiries = [...new Set(dates.filter(date => parseDay(date) != null && date >= today))].sort();
      state.expiryListDay = today;
      state.expiryListAt = now;
    }
    state.expiry = nextDeskExpiry(state.expiries, Date.now());
    if (!state.expiry) throw new Error('No unexpired NIFTY option series returned by Dhan');
    const data = await post(state, 'chain', { 'x-expiry': state.expiry });
    if (run !== state) return;
    state.chainAt = Date.now();
    state.legs = rankLegs(data, state.expiry);
    state.seller = sellerChain(data, state.expiry);
    state.chainStatus = displayDay(state.expiry) + ' · ' + clock.format(state.chainAt);
    if (!monitoredLegs(state).length && !openPositions().length) state.optionStatus = 'No strikes met the shortlist checks';
    const snapshot = readChainSnapshot(data, state.expiry, state.chainAt);
    if (snapshot) state.chainSnapshot = snapshot;
    subscribe(state);
    if (!state.premiumTimer && !state.premiumBusy) premiumLoop(state);
  } catch (error) {
    if (run === state) { uiLog('option-chain-unavailable'); state.chainAt = 0; state.chainStatus = error.message; }
  } finally {
    if (run === state) state.chainTimer = setTimeout(() => chainLoop(state), 10000);
  }
}

async function indexLoop(state) {
  try {
    if (Date.now() < (state.historyRetryAt || 0)) return;
    const raw = await post(state, 'history');
    if (run !== state) return;
    const bars = candles(raw, Date.now());
    const now = Date.now();
    state.context = indexContext(bars, now);
    const five = fiveMinute(bars);
    state.burstContext = burstContext(five);
    state.openingV2 = opening15Context(five, now);
    state.timelineBars = bars;
    const session = bars.filter(bar => sessionKey(bar.t) === sessionKey(now / 1000));
    state.sessionRange = session.length ? { ...range(session), close: session.at(-1).c } : null;
    state.v2 = v2Context(bars, state.context);
    state.momentum = momentumContext(bars, now);
    state.commentaryBars = fiveMinute(bars.filter(bar => sessionKey(bar.t) === sessionKey(now / 1000)));
    const old = JSON.stringify(sessionCache);
    sessionCache = state.sessionLevels = sessionLevels(state.context, now, sessionCache);
    if (JSON.stringify(sessionCache) !== old) save();
    state.historyStatus = bars.length + ' completed one-minute candles · ' + clock.format(Date.now());
  } catch (error) {
    if (run === state) {
      if (error.status === 429) state.historyRetryAt = Date.now() + 60000;
      uiLog('history-unavailable');
      state.historyStatus = error.status === 429 ? 'Dhan throttled history · keeping last candles · retrying in one minute' : error.message;
    }
  } finally {
    if (run === state) state.indexTimer = setTimeout(() => indexLoop(state), Math.max(14000, (state.historyRetryAt || 0) - Date.now()));
  }
}

async function premiumLoop(state) {
  state.premiumTimer = null;
  state.premiumBusy = true;
  try {
    const ids = new Set(monitoredLegs(state).map(leg => leg.id));
    for (const id of state.histories.keys()) if (!ids.has(id)) state.histories.delete(id);
    for (const id of ids) {
      if (run !== state || Date.now() < (state.historyRetryAt || 0)) return;
      try {
        const raw = await post(state, 'history', { 'x-security-id': String(id) });
        if (run !== state) return;
        const volumeAt = new Map((raw.timestamp || []).map((time, index) => [time, raw.volume?.[index]]));
        state.histories.set(id, candles(raw, Date.now()).map(bar => ({ ...bar,
          volume: volumeAt.get(bar.t) })));
      } catch (error) {
        if (run !== state) return;
        uiLog('premium-history-unavailable');
        if (error.status === 429) {
          state.historyRetryAt = Date.now() + 60000;
          state.historyStatus = 'Dhan throttled history · keeping last candles · retrying in one minute';
          return;
        }
      }
    }
  } finally {
    state.premiumBusy = false;
    if (run === state) state.premiumTimer = setTimeout(() => premiumLoop(state), Math.max(14000, (state.historyRetryAt || 0) - Date.now()));
  }
}


function startIndexFeed(state) {
  state.indexFeed = stream('/api/feed', tick => {
    if (run !== state || !fresh(tick, Date.now()) || tick.trade < (state.spot?.trade || 0)) return;
    state.spot = tick;
    const ticks = state.commentaryTicks;
    if (!ticks.length || tick.at - ticks.at(-1).at >= 1000) {
      ticks.push(tick);
      while (ticks.length > 1 && tick.at - ticks[0].at > 30000) ticks.shift();
    }
    const previous = state.previousSpot;
    const now = Date.now();
    scan(state, tick, now);
    scanOpeningV2(state, now);
    scanSeller(state, tick, previous, now);
    scanV2(state, tick, previous, now);
    scanMomentum(state, tick, now);
    scanExpiryBurst(state, now);
    scanOiWall(state, now);
  }, status => { state.indexStatus = status; });
}


const strategyFamily = id => id === 'sweep-v2' ? 'sweep' : id === 'ema-v2' ? 'ema' : id === 'opening-v2' ? 'opening' : id;
const strategyDisplay = id => id === 'sweep' ? 'Failed Breakout V1' :
  id === 'ema' ? 'EMA20 V1' : id === 'opening' ? 'Opening Range V1' : strategies.find(x => x.id === id)?.name;

function startPaperRun() {
  if (run) return;
  const state = run = {
    abort: new AbortController(), quotes: new Map(), v2Flow: new Map(), histories: new Map(), legs: [],
    commentaryTicks: [], signals: Object.fromEntries(strategies.map(x => [x.id, {}])),
    chainStatus: 'Loading chain', indexStatus: 'Connecting index feed',
    historyStatus: 'Loading NIFTY candles', optionStatus: 'Waiting for eligible strikes',
  };
  startIndexFeed(state);
  subscribe(state);
  indexLoop(state);
  chainLoop(state);
}

function stopPaperRun() {
  if (!run) return;
  const state = run;
  run = null;
  state.abort.abort();
  for (const timer of [state.indexTimer, state.chainTimer, state.premiumTimer]) clearTimeout(timer);
  state.indexFeed.close();
  state.optionFeed?.close();
}
