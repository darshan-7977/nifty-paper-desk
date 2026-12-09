'use strict';

const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { origin, key, root } = workerData;
const stateFile = path.join(root, 'paper-worker-state.json');
function readState() {
  try {
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    if (state.version !== 1 || typeof state.armed !== 'boolean' ||
        !state.ledgers || typeof state.ledgers !== 'object') throw new Error('Unsupported worker state');
    return state;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function persistState(state) {
  const temp = stateFile + '.tmp';
  fs.writeFileSync(temp, JSON.stringify({ version: 1, ...state }) + '\n', { mode: 0o600, flush: true });
  fs.renameSync(temp, stateFile);
}

function localFetch(url, options = {}) {
  const target = new URL(url, origin);
  if (target.origin !== origin || !target.pathname.startsWith('/api/')) throw new Error('Invalid worker API');
  return fetch(target, {
    ...options,
    headers: { ...options.headers, origin, 'x-desk-worker': key },
  });
}

function stream(url, onData, onStatus) {
  const controller = new AbortController();
  let retry;
  async function consume() {
    try {
      const response = await localFetch(url, { signal: controller.signal });
      if (!response.ok || !response.body) throw new Error('Feed unavailable');
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = '';
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done) break;
        pending += value;
        let boundary;
        while ((boundary = pending.indexOf('\n\n')) !== -1) {
          const event = pending.slice(0, boundary);
          pending = pending.slice(boundary + 2);
          if (!event.startsWith('data: ')) continue;
          const data = JSON.parse(event.slice(6));
          if (data.status) onStatus(data.status);
          if (data.price && !controller.signal.aborted) onData({ ...data, at: Date.now() });
        }
      }
    } catch (error) {
      if (error.code === 'PAPER_STATE_WRITE') throw error;
      if (!controller.signal.aborted) onStatus('Feed disconnected · retrying');
    } finally {
      if (!controller.signal.aborted) retry = setTimeout(consume, 15000);
    }
  }
  consume();
  return { close() { controller.abort(); clearTimeout(retry); } };
}

const sources = [
  'strategies/shared.js', 'strategies/failed-breakout.js', 'strategies/breakout-retest.js',
  'strategies/opening-range.js', 'strategies/opening-range-v2.js', 'strategies/ema20.js',
  'strategies/oi-seller.js', 'strategies/v2-shared.js', 'strategies/failed-breakout-v2.js',
  'strategies/ema20-v2.js', 'strategies/momentum.js', 'strategies/expiry-burst.js', 'strategies/oi-wall.js',
  'strategies/paper-risk.js', 'features/chain-explorer.js', 'market-notes.js', 'paper-engine.js', 'lib/worker-runtime.js',
];
const context = vm.createContext({
  saved: readState(), persistState, stream, fetch: localFetch, AbortController, AbortSignal, Date,
  setInterval, setTimeout, clearTimeout, publish: data => parentPort.postMessage(data),
});
for (const source of sources) {
  new vm.Script(fs.readFileSync(path.join(__dirname, source), 'utf8'), { filename: source }).runInContext(context);
}
const configure = vm.runInContext('configureWorker', context);
parentPort.on('message', ({ id, settings }) => {
  try { parentPort.postMessage({ id, settings: configure(settings) }); }
  catch (error) {
    if (error.code === 'PAPER_STATE_WRITE') throw error;
    parentPort.postMessage({ id, error: error.message });
  }
});
