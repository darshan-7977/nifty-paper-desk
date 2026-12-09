'use strict';

const el = id => document.getElementById(id);
const number = n => n == null ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const money = n => '₹' + number(n);
const day = value => value ? value.split('-').reverse().join('-') : '—';
const calendar = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hourCycle: 'h23', hour: '2-digit', minute: '2-digit',
});
const stamp = ms => ms ? day(calendar.format(ms)) + ' ' + clock.format(ms) : '—';
const contract = p => day(p.expiry) + ' · ' + number(p.strike) + ' ' + p.side;

function card(title, lines) {
  const item = document.createElement('article');
  const header = document.createElement('h3');
  header.textContent = title;
  item.append(header);
  for (const line of lines.filter(Boolean)) {
    const p = document.createElement('p');
    p.textContent = line;
    item.append(p);
  }
  return item;
}

async function refresh() {
  try {
    const response = await fetch('/api/status', { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('Monitor unavailable');
    const state = await response.json();
    el('monitorStatus').textContent = state.mode + ' · Auto entries ' + (state.armed ? 'on' : 'off') +
      ' · Worker heartbeat ' + stamp(state.at) + ' · Token ' + state.token.state + ' · Expires ' + stamp(state.token.expiresAt);
    const market = state.market;
    el('monitorFeed').textContent = (market ? 'Last NIFTY ' + number(market.spot) + ' at ' + stamp(market.at) : 'Waiting for NIFTY') +
      (state.feeds?.length ? ' · ' + state.feeds.join(' · ') : '') +
      (state.recording?.tickError ? ' · ' + state.recording.tickError : '');
    el('monitorNotes').replaceChildren(...(market?.commentary || []).map(([heading, text]) => card(heading, [text])));
    el('monitorAccounts').replaceChildren(...(state.strategies || []).map(s =>
      card(s.name, [
        (s.enabled ? 'Entries enabled' : 'Entries disabled') + (s.status ? ' · ' + s.status : ''),
        money(s.account.available) + ' cash available · ' + money(s.account.remainingRisk) + ' daily risk available',
        s.count + ' closed · ' + money(s.net) + ' net',
        ...s.positions.map(p => contract(p) + ' · ' + p.qty + ' units · ' + money(p.entry) + ' entry · ' +
          money(p.stop) + ' stop' + (p.target == null ? '' : ' · ' + money(p.target) + ' target') +
          (p.setup ? ' · ' + p.setup : '')),
      ])));
    const table = el('monitorTrades');
    table.replaceChildren();
    el('monitorTradesStatus').textContent = state.trades?.length ? 'Latest ' + state.trades.length + ' worker trades' : 'No worker trades to show';
    for (const trade of state.trades || []) {
      const row = table.insertRow();
      for (const value of [stamp(trade.exitAt), trade.strategy, contract(trade), trade.qty,
        money(trade.entry), money(trade.exit), money(trade.net), trade.reason]) row.insertCell().textContent = value;
    }
  } catch {
    el('monitorStatus').textContent = 'Monitor unavailable · retrying. Previously displayed data may be stale.';
  } finally { setTimeout(refresh, document.hidden ? 60000 : 15000); }
}
refresh();
