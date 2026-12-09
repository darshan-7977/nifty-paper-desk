'use strict';

const { Worker } = require('node:worker_threads');
const { randomUUID, createHash, timingSafeEqual } = require('node:crypto');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

function paperService({ root, origin, bind, monitorPort, password, auth, json, log, tickStatus }) {
  const key = randomUUID();
  const pending = new Map();
  let worker, restart, stopped = false, state;
  let monitor;
  const assets = new Map([
    ['/', ['monitor.html', 'text/html']], ['/monitor.js', ['monitor.js', 'text/javascript']],
    ['/style.css', ['style.css', 'text/css']],
  ]);

  function startWorker() {
    if (stopped) return;
    state = null;
    worker = new Worker(path.join(__dirname, '../paper-worker.js'), { workerData: { root, origin, key } });
    worker.on('message', message => {
      if (message.state) state = message.state;
      else pending.get(message.id)?.(message);
    });
    worker.on('error', () => log('ERROR', 'Worker', 'Paper worker failed'));
    worker.on('exit', () => {
      worker = null;
      state = null;
      for (const done of pending.values()) done({ error: 'Paper worker stopped' });
      if (!stopped) {
        log('WARN', 'Worker', 'Paper worker stopped · retrying');
        restart = setTimeout(startWorker, 15000);
      }
    });
  }

  function configure(settings) {
    if (!worker || !state) return Promise.resolve({ error: 'Paper worker unavailable' });
    return new Promise(resolve => {
      const id = randomUUID();
      const time = setTimeout(() => pending.get(id)?.({ error: 'Paper worker did not confirm the change' }), 5000);
      pending.set(id, reply => {
        clearTimeout(time);
        pending.delete(id);
        resolve(reply);
      });
      worker.postMessage({ id, settings });
    });
  }

  function status() {
    const credential = auth.status();
    const workerState = state && Date.now() - state.at < 20000 ? state : { mode: 'Worker unavailable', at: null };
    return { ...workerState, monitorPort: monitor?.listening ? monitorPort : null, token: { state: credential.state, expiresAt: credential.expiresAt },
      recording: tickStatus() };
  }

  function startMonitor() {
    if (typeof password !== 'string' || password.length < 16) {
      log('INFO', 'Monitor', 'Remote monitor disabled · configure a password of at least 16 characters');
      return;
    }
    const hash = value => createHash('sha256').update(value).digest();
    const expected = hash('Basic ' + Buffer.from('desk:' + password, 'utf8').toString('base64'));
    monitor = http.createServer((req, res) => {
      if (!timingSafeEqual(hash(req.headers.authorization || ''), expected)) {
        res.setHeader('WWW-Authenticate', 'Basic realm="Paper Desk monitor", charset="UTF-8"');
        return json(res, 401, { message: 'Sign in to view the desk.' });
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'");
      if (req.method !== 'GET') return json(res, 405, { message: 'Monitor is read-only.' });
      if (req.url === '/api/status') return json(res, 200, status());
      const asset = assets.get(req.url);
      if (!asset) return json(res, 404, { message: 'Unknown monitor route.' });
      const [file, type] = asset;
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
      fs.createReadStream(path.join(__dirname, '..', file)).pipe(res);
    });
    monitor.on('error', () => log('ERROR', 'Monitor', 'Could not start read-only monitor'));
    monitor.listen(monitorPort, bind);
  }

  return { status, configure, isWorker: req => req.headers['x-desk-worker'] === key,
    start() { startWorker(); startMonitor(); },
    async close() {
      stopped = true;
      clearTimeout(restart);
      if (monitor) { monitor.close(); monitor.closeAllConnections(); }
      await worker?.terminate();
    } };
}

module.exports = { paperService };
