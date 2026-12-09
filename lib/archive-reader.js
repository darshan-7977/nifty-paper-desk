'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const dayName = /^\d{4}-\d{2}-\d{2}$/;
const logLimit = 250;
const tailBytes = 128 * 1024;

async function readRecords(root, strategyNames, logDay) {
  const result = { orders: [], open: 0, invalid: 0, logs: [], tickFiles: 0, tickDays: [] };

  async function entries(...pieces) {
    try { return await fs.readdir(path.join(root, ...pieces), { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }

  async function days(folder) {
    return (await entries(folder)).filter(item => item.isDirectory() && dayName.test(item.name))
      .map(item => item.name).sort().reverse();
  }

  for (const day of await days('orders')) {
    for (const [strategy, name] of Object.entries(strategyNames)) {
      for (const item of await entries('orders', day, name)) {
        if (!item.isFile() || !/^\d+-\d+\.json$/.test(item.name)) continue;
        try {
          const file = path.join(root, 'orders', day, name, item.name);
          const { strategy: saved, status, trade } = JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
          if (saved !== strategy || !Number.isSafeInteger(trade?.at) || !Number.isSafeInteger(trade.id) ||
              !Number.isFinite(trade.entry) || trade.entry <= 0) {
            result.invalid++;
          } else if (status === 'closed' && Number.isSafeInteger(trade.exitAt) &&
              trade.exitAt >= trade.at && Number.isFinite(trade.exit)) {
            result.orders.push({ strategy, trade });
          } else if (status === 'open' && trade.exitAt == null) {
            result.open++;
          } else result.invalid++;
        } catch (error) {
          if (!(error instanceof SyntaxError) && error.code !== 'ENOENT') throw error;
          result.invalid++;
        }
      }
    }
  }

  result.logDays = await days('logs');
  for (const day of result.logDays.filter(day => !logDay || logDay === day)) {
    if (result.logs.length >= logLimit) break;
    let file;
    try {
      const logPath = path.join(root, 'logs', day, 'events.jsonl');
      if (!(await fs.lstat(logPath)).isFile()) continue;
      file = await fs.open(logPath, 'r');
      const { size } = await file.stat();
      const buffer = Buffer.alloc(Math.min(size, tailBytes));
      const position = size - buffer.length;
      const { bytesRead } = await file.read(buffer, 0, buffer.length, position);
      const lines = buffer.toString('utf8', 0, bytesRead).split('\n');
      if (position) lines.shift();
      for (const line of lines.reverse()) {
        if (result.logs.length === logLimit) break;
        if (!line.trim()) continue;
        try {
          const event = JSON.parse(line.replace(/^\uFEFF/, ''));
          if (Number.isSafeInteger(event?.at) && typeof event.event === 'string') result.logs.push(event);
        } catch { /* A partial or malformed line should not hide other events. */ }
      }
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    finally { await file?.close(); }
  }

  for (const day of await days('ticks')) {
    const count = (await entries('ticks', day)).filter(item => item.isFile() && /^\d{2}-(spot|options)\.jsonl$/.test(item.name)).length;
    if (count) result.tickDays.push(day);
    result.tickFiles += count;
  }
  return result;
}

module.exports = { readRecords };
