'use strict';

const paperRevision = 'Risk plan 3';
const paperStartingCash = 25000;
const paperCapitalCeiling = 50000;
const paperDailyLoss = 3000;
const paperPerTradeLoss = 2000;
const usesManagedPaperPlan = trade => trade.paperRevision === paperRevision || trade.paperRevision === 'Risk plan 2';
const matchesPaperRevision = (trade, revision) => !revision || (trade.paperRevision || 'legacy') === revision;
const tradeNet = trade => gross(trade, trade.exit) - fees(trade);

function paperAccount(journal, positions, now) {
  const revised = journal.filter(usesManagedPaperPlan);
  const realized = revised.reduce((sum, trade) => sum + tradeNet(trade), 0);
  const today = sessionKey(now / 1000);
  const dailyNet = revised.filter(t => sessionKey(t.exitAt / 1000) === today)
    .reduce((sum, trade) => sum + tradeNet(trade), 0);
  const used = positions.reduce((sum, trade) => sum + trade.entry * lotQuantity(trade) + 20, 0);
  const reserved = positions.reduce((sum, trade) =>
    sum + Math.max(0, (trade.entry - (trade.plan?.stop ?? trade.stop)) * lotQuantity(trade) + fees(trade)), 0);
  return { used, available: Math.max(0, Math.min(paperCapitalCeiling, paperStartingCash + realized) - used),
    remainingRisk: Math.max(0, paperDailyLoss - Math.max(0, -dailyNet) - reserved), dailyNet };
}

function paperEntryBlock(account, plan, quote, quantity) {
  if (round(quote.ask) * quantity + 20 > account.available) return 'One lot exceeds available paper cash';
  if (plan.rupeeRisk > account.remainingRisk) return 'One lot exceeds remaining daily loss budget';
  return '';
}

function realisticPaperPlan(history, quote, now, quantity, momentum) {
  const today = sessionKey(now / 1000);
  const bars = history.filter(b => sessionKey(b.t) === today).slice(-21);
  const lookback = 8;
  const recent = bars.slice(-lookback);
  const last = recent.at(-1), prior = recent.at(-2);
  if (recent.length < lookback || now - last.t * 1000 > 125000 ||
      recent.some((b, i) => i && b.t - recent[i - 1].t !== 60) ||
      last.c <= prior.c || last.c <= last.o || quote.price < last.c) {
    return { block: 'Waiting for recent contiguous premium candles and a bullish close' };
  }
  const ranges = recent.slice(1).map((b, i) => Math.max(b.h - b.l,
    Math.abs(b.h - recent[i].c), Math.abs(b.l - recent[i].c)));
  const volatility = ranges.reduce((sum, points) => sum + points, 0) / ranges.length;
  const spread = quote.ask - quote.bid, entry = round(quote.ask);
  const support = range(recent).low;
  const padding = Math.max(0.1, spread * 1.5, volatility * 0.5);
  const minimumDistance = Math.max(1.75 * volatility, entry * 0.06);
  const stop = Math.floor(Math.min(support - padding, entry - minimumDistance) * 20) / 20;
  const risk = entry - stop, rupeeRisk = round(risk * quantity + 40);
  if (!(stop > 0 && stop < quote.bid && risk > spread)) return { block: 'No usable buffered premium stop' };
  if (rupeeRisk > paperPerTradeLoss) return { block: 'Buffered one-lot stop exceeds per-trade risk limit' };
  const stopWhy = 'Below the eight-bar premium low with spread and volatility padding and a minimum distance';
  if (momentum) return { support, stop, risk, rupeeRisk, volatility, stopWhy };
  const ceiling = bars.reduce((high, b, i) =>
    i > 0 && i < bars.length - 1 && b.h > bars[i - 1].h && b.h >= bars[i + 1].h && b.h > entry
      ? Math.min(high, b.h) : high, Infinity);
  const minutesLeft = Math.max(0, 925 - minuteIST(now / 1000));
  const estimatedMove = volatility * Math.sqrt(Math.min(15, minutesLeft));
  const cap = entry + (2 * rupeeRisk + 40) / quantity;
  const target = Math.floor(Math.min(ceiling - 0.05, entry + estimatedMove, cap) * 20) / 20;
  const netReward = round((target - entry) * quantity - 40), netRR = netReward / rupeeRisk;
  if (netRR < 1.5 || netReward < 400) return { block: 'Nearby premium target fails ₹400 net reward or 1.5× after fees' };
  return { support, stop, target, volatility, risk, rupeeRisk, netReward, netRR, stopWhy,
    targetWhy: 'Capped by nearby premium resistance, a 15-minute volatility estimate and twice planned net risk' };
}

function managedEmaExit(position, quote, now, state) {
  const hard = exitReason({ ...position, setup: null }, quote.bid, now, state.spot);
  if (hard) return hard === 'Premium stop' && position.stop > position.plan.stop ? 'EMA premium swing trail' : hard;
  const index = state.context?.five;
  const bars = state.histories.get(position.id) || [];
  const last = bars.at(-1), prior = bars.slice(-4, -1);
  if (!last || prior.length !== 3 || last.t - prior[0].t !== 180 ||
      (last.t + 60) * 1000 <= position.at || now - (last.t + 60) * 1000 > 90000) return '';
  const direction = position.side === 'CE' ? 1 : -1;
  const ema = state.context?.ema;
  const support = range(prior).low;
  if (index && Number.isFinite(ema) && (index.t + 300) * 1000 > position.at &&
      now - (index.t + 300) * 1000 <= 120000 && (index.c - ema) * direction < 0 &&
      prior[0].t * 1000 >= position.at && last.c < support && quote.bid < support) {
    return 'EMA follow-through failed and premium support broke';
  }
  const [left, pivot, right] = prior;
  if (position.bestBid >= position.entry + position.plan.risk && pivot.t * 1000 >= position.at &&
      pivot.l < left.l && pivot.l <= right.l) {
    const trail = Math.floor((pivot.l - Math.max(0.1, quote.ask - quote.bid, position.plan.volatility * 0.25)) * 20) / 20;
    if (trail > position.stop && trail < quote.bid) position.stop = trail;
  }
  return '';
}
