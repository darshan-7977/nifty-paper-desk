'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { readRecords } = require('./lib/archive-reader');
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23' });
const strategies = new Set(['sweep', 'retest', 'opening', 'ema', 'oi-seller', 'sweep-v2', 'ema-v2', 'momentum', 'expiry-burst', 'oi-wall', 'opening-v2']);
const names = { sweep: 'failed-breakout-v1', ema: 'ema20-v1', 'sweep-v2': 'failed-breakout-v2',
  'ema-v2': 'ema20-v2', momentum: 'intraday-momentum', 'expiry-burst': 'expiry-burst', 'oi-wall': 'oi-wall-rejection', retest: 'breakout-retest', opening: 'opening-range', 'opening-v2': 'opening-range-v2', 'oi-seller': 'oi-seller-wall-break' };

function createArchive(root) {
  const status = { ticks: 0, orders: 0, droppedTicks: 0, tickError: null, orderError: null };
  let buffered = new Map();
  let count = 0;
  let closing = false;
  let writingTicks;
  let orderQueue = Promise.resolve();

  function tick(type, fields, now = Date.now()) {
    if (closing) return;
    if (count >= 20000) {
      status.droppedTicks++;
      return;
    }
    const file = path.join(root, 'ticks', date.format(now), hour.format(now) + '-' + type + '.jsonl');
    const rows = buffered.get(file) || [];
    rows.push(JSON.stringify({ receivedAt: now, ...fields }) + '\n');
    buffered.set(file, rows);
    count++;
  }

  async function flush() {
    if (writingTicks) await writingTicks;
    if (!count) return;
    const batch = buffered;
    buffered = new Map();
    count = 0;
    writingTicks = (async () => {
      for (const [file, rows] of batch) {
        try {
          await fs.mkdir(path.dirname(file), { recursive: true });
          await fs.appendFile(file, rows.join(''), 'utf8');
          status.ticks += rows.length;
        } catch {
          status.tickError = 'Tick write failed. Check the project folder and free disk space.';
          status.droppedTicks += rows.length;
        }
      }
    })();
    await writingTicks;
    writingTicks = null;
  }

  function putOrders(entries) {
    if (!Array.isArray(entries) || entries.length > 50 || entries.some(({ strategy, trade } = {}) =>
      !strategies.has(strategy) || !trade || !Number.isSafeInteger(trade.id) || trade.id <= 0 ||
      !Number.isSafeInteger(trade.at) || trade.at < 946684800000 || trade.at > Date.now() + 86400000 ||
      (trade.exitAt != null && (!Number.isSafeInteger(trade.exitAt) || trade.exitAt < trade.at)) ||
      !Number.isFinite(trade.entry) || trade.entry <= 0)) {
      throw new TypeError('Invalid paper order batch.');
    }
    const work = orderQueue.then(async () => {
      for (const { strategy, trade } of entries) {
        const folder = path.join(root, 'orders', date.format(trade.at), names[strategy]);
        const file = path.join(folder, trade.at + '-' + trade.id + '.json');
        await fs.mkdir(folder, { recursive: true });
        const record = JSON.stringify({ strategy, status: trade.exitAt != null ? 'closed' : 'open', trade }, null, 2) + '\n';
        try {
          const current = await fs.readFile(file, 'utf8');
          if (current === record || (trade.exitAt == null && JSON.parse(current).status === 'closed')) continue;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
        await fs.writeFile(file + '.tmp', record, 'utf8');
        await fs.rename(file + '.tmp', file);
        status.orders++;
      }
      status.orderError = null;
    });
    orderQueue = work.catch(() => { status.orderError = 'Paper order write failed. The browser journal will retry.'; });
    return work;
  }

  const interval = setInterval(flush, 1000);
  interval.unref();
  return { status, tick, putOrders, read: logDay => readRecords(root, names, logDay), async close() {
    closing = true;
    clearInterval(interval);
    await flush();
    await orderQueue;
  } };
}

module.exports = { createArchive };

