'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { replayVersions } = require('../features/replay-catalog');
const { checkDates } = require('./dates');

function replayLog({ root, json, marketDay }) {
  return async (req, res) => {
    let raw = '';
    try {
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8192) return json(res, 413, { message: 'Backtest record too large.' });
      }
      const { id, from, through, outcome, sessions, signals, trades, points, covered, started } = JSON.parse(raw);
      const version = replayVersions.find(item => item.id === id);
      const today = marketDay.format(new Date());
      if (!version || checkDates(from, through, today, 1827) || !['started', 'completed', 'failed', 'cancelled'].includes(outcome) ||
          ![sessions, signals, trades, covered].every(n => n == null || (Number.isSafeInteger(n) && n >= 0)) ||
          !(points == null || Number.isFinite(points)) ||
          (outcome !== 'started' && (typeof started !== 'string' || !/^[a-f0-9-]{36}$/.test(started)))) {
        return json(res, 400, { message: 'Invalid backtest record.' });
      }
      const folder = path.join(root, 'backtests', today);
      await fs.mkdir(folder, { recursive: true });
      const runId = randomUUID();
      await fs.writeFile(path.join(folder, runId + '.json'), JSON.stringify({
        runId, parentRunId: started || null, at: new Date().toISOString(), strategy: id, version: version.version, ruleRevision: version.revision,
        replayModel: 'spot-close-proxy-v2', from, through, outcome, sessions, signals, trades, points, covered,
      }, null, 2) + '\n', { flag: 'wx' });
      return json(res, 200, { runId });
    } catch { return json(res, 500, { message: 'Could not save the separate backtest record.' }); }
  };
}

module.exports = { replayLog };
