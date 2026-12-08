'use strict';

function nextDeskExpiry(dates, now) {
  const today = calendar.format(now);
  const includeToday = minuteIST(now / 1000) < 930;
  return dates.find(date => date > today || (includeToday && date === today));
}

function readChainSnapshot(raw, expiry, at) {
  const spot = Number(raw?.last_price);
  const strikes = Object.entries(raw?.oc || {}).filter(([strike, pair]) => Number(strike) > 0 && pair && typeof pair === 'object')
    .map(([strike, pair]) => ({ strike: Number(strike), pair })).sort((a, b) => a.strike - b.strike);
  if (!(spot > 0) || !strikes.length) return null;
  const atm = strikes.reduce((best, row) => Math.abs(row.strike - spot) < Math.abs(best.strike - spot) ? row : best).strike;
  return { spot, strikes, atm, expiry, at };
}

function topOi(strikes, side, spot) {
  const candidates = strikes.flatMap(({ strike, pair }) => {
    const oi = Number(pair[side]?.oi);
    return Number.isFinite(oi) && oi > 0 ? [{ strike, oi }] : [];
  });
  candidates.sort((a, b) => b.oi - a.oi || Math.abs(a.strike - spot) - Math.abs(b.strike - spot) || a.strike - b.strike);
  return candidates[0];
}

function chainWindow(snapshot, count) {
  if (count === 'all') return snapshot.strikes;
  const span = Number(count);
  const index = snapshot.strikes.findIndex(x => x.strike === snapshot.atm);
  return snapshot.strikes.slice(Math.max(0, index - span), index + span + 1);
}

const chainView = { expiry: '', snapshot: null, abort: null, status: '', rendered: null };

function refreshChainExpiryChoices(state) {
  const control = el('chainExpiry');
  const signature = [state?.expiry, ...(state?.expiries || [])].join('|');
  if (control.dataset.signature === signature) return;
  control.dataset.signature = signature;
  const choices = state?.expiries || [];
  if (chainView.expiry && !choices.includes(chainView.expiry)) {
    chainView.expiry = '';
    chainView.snapshot = null;
    chainView.abort?.abort();
  }
  control.replaceChildren(new Option('Desk expiry' + (state?.expiry ? ' · ' + displayDay(state.expiry) : ''), ''),
    ...choices.map(expiry => new Option(displayDay(expiry), expiry)));
  control.value = chainView.expiry;
  control.disabled = !choices.length;
  el('chainRefresh').disabled = !chainView.expiry || !state;
}

async function loadResearchChain() {
  const state = run;
  const expiry = el('chainExpiry').value;
  chainView.abort?.abort();
  chainView.expiry = expiry;
  chainView.snapshot = null;
  chainView.status = '';
  el('chainRefresh').disabled = !expiry || !state;
  if (!state || !expiry || expiry === state.expiry) { renderChainExplorer(Date.now()); return; }
  const abort = new AbortController();
  chainView.abort = abort;
  chainView.status = 'Loading ' + displayDay(expiry) + '…';
  renderChainExplorer(Date.now());
  try {
    const data = await post({ abort }, 'chain', { 'x-expiry': expiry });
    if (run !== state || chainView.abort !== abort || abort.signal.aborted) return;
    chainView.snapshot = readChainSnapshot(data, expiry, Date.now());
    chainView.status = chainView.snapshot ? '' : 'Dhan returned no usable chain for this expiry.';
  } catch (error) {
    if (abort.signal.aborted || chainView.abort !== abort) return;
    chainView.status = error.message;
  }
  renderChainExplorer(Date.now());
}

function renderChainExplorer(now) {
  refreshChainExpiryChoices(run);
  const automatic = !chainView.expiry || chainView.expiry === run?.expiry;
  const snapshot = automatic ? run?.chainSnapshot : chainView.snapshot;
  const query = el('chainStrike').value.trim();
  const sideFilter = el('chainSide').value;
  const span = el('chainRange').value;
  const dayRange = run?.sessionRange;
  el('chainSessionInfo').textContent = dayRange ? 'Completed NIFTY session candles · Low ' +
    fmt(dayRange.low) + ' · High ' + fmt(dayRange.high) + ' · Last close ' + fmt(dayRange.close) : '';
  const expires = snapshot?.expiry;
  const stale = automatic && (run?.chainAt !== snapshot?.at || now - (snapshot?.at || 0) > 25000);
  const signature = [snapshot?.at, expires, span, query, sideFilter, automatic, stale, chainView.status].join('|');
  if (signature === chainView.rendered) return;
  chainView.rendered = signature;
  const body = el('chainRows');
  body.replaceChildren();
  const oiLabel = wall => wall ? fmt(wall.strike, 0) + ' (' + fmt(wall.oi, 0) + ' OI)' : '—';
  if (!snapshot) {
    el('chainSnapshotStatus').textContent = (automatic ? null : chainView.status) || 'Waiting for a usable option-chain snapshot.';
    el('walls').textContent = '—';
    el('allWalls').textContent = '—';
    return;
  }
  const constituents = chainWindow(snapshot, span);
  const localPut = topOi(constituents.filter(x => x.strike <= snapshot.spot), 'pe', snapshot.spot);
  const localCall = topOi(constituents.filter(x => x.strike >= snapshot.spot), 'ce', snapshot.spot);
  el('walls').textContent = oiLabel(localPut) + ' / ' + oiLabel(localCall);
  el('allWalls').textContent = oiLabel(topOi(snapshot.strikes, 'pe', snapshot.spot)) +
    ' / ' + oiLabel(topOi(snapshot.strikes, 'ce', snapshot.spot));
  const shown = query ? snapshot.strikes.filter(item => String(item.strike).includes(query)) : constituents;
  let count = 0;
  for (const { strike, pair } of shown) {
    for (const side of ['CE', 'PE']) {
      const leg = pair[side.toLowerCase()];
      if (!leg || (sideFilter && side !== sideFilter)) continue;
      count++;
      const id = Number(leg.security_id);
      const tracked = automatic && !stale && expires === run?.expiry &&
        monitoredLegs(run).some(item => item.id === id && item.side === side);
      const g = leg.greeks || {};
      const quote = leg.top_bid_price > 0 && leg.top_ask_price >= leg.top_bid_price
        ? fmt(leg.top_bid_price) + ' / ' + fmt(leg.top_ask_price) : '—';
      row(body, [fmt(strike, 0) + (strike === snapshot.atm ? ' · ATM' : ''), side, fmt(leg.paper_lot_size, 0),
        quote, fmt(g.delta, 4), fmt(leg.implied_volatility), fmt(leg.oi, 0), fmt(leg.volume, 0),
        tracked ? 'Tracked for paper' : 'Watch only']);
    }
  }
  el('chainSnapshotStatus').textContent = displayDay(expires) + ' expiry · Snapshot ' + stamp(snapshot.at) +
    ' · Chain reference ' + fmt(snapshot.spot) + ' · ATM ' + fmt(snapshot.atm, 0) + ' · ' + count +
    (count === 1 ? ' contract' : ' contracts') + (stale ? ' · Last received snapshot' : automatic ? '' : ' · Research snapshot');
}

function initChainExplorer() {
  el('chainExpiry').onchange = loadResearchChain;
  el('chainRefresh').onclick = loadResearchChain;
  for (const id of ['chainRange', 'chainSide', 'chainStrike']) el(id).oninput = () => renderChainExplorer(Date.now());
}
