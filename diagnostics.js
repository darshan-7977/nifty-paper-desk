'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

function diagnostics(root) {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });
  const recent = [];
  let pending = Promise.resolve();
  let unavailable = false;
  let queued = 0;
  function log(level, source, event, fields = {}) {
    const at = Date.now();
    const entry = { at, level, source, event, ...fields };
    recent.push(entry);
    if (recent.length > 250) recent.shift();
    if (queued >= 1000) { unavailable = true; return; }
    queued++;
    pending = pending.then(async () => {
      const folder = path.join(root, 'logs', day.format(at));
      await fs.mkdir(folder, { recursive: true });
      await fs.appendFile(path.join(folder, 'events.jsonl'), JSON.stringify(entry) + '\n', 'utf8');
      unavailable = false;
    }).catch(() => { unavailable = true; }).finally(() => { queued--; });
  }
  return { log, snapshot: () => ({ recent: recent.slice().reverse(), unavailable }), flush: () => pending };
}
module.exports = { diagnostics };
