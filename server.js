const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createArchive } = require('./archive');
const recordRoot = path.resolve(process.env.PAPER_DESK_DATA_DIR || __dirname);
const { diagnostics } = require('./diagnostics');
const diag = diagnostics(recordRoot);
const uiEvents = new Map([
  ['connect', 'INFO'], ['disconnect', 'INFO'], ['history-unavailable', 'WARN'],
  ['option-chain-unavailable', 'WARN'], ['premium-history-unavailable', 'WARN'],
  ['feed-unavailable', 'WARN'], ['browser-storage-unavailable', 'ERROR'],
  ['order-sync-unavailable', 'WARN'], ['client-error', 'ERROR'],
]);
let lastUi = new Map();

const env = path.join(__dirname, '.env');
const sharedEnv = path.join(__dirname, '..', '.env');
if (fs.existsSync(env)) process.loadEnvFile(env);
else if (fs.existsSync(sharedEnv)) process.loadEnvFile(sharedEnv);
const client = process.env.DHAN_CLIENT_ID;
const workerEnabled = process.env.PAPER_DESK_WORKER_ENABLED === '1';
const archive = createArchive(recordRoot, workerEnabled ? 500 * 1024 * 1024 : Infinity);
const { tokenManager } = require('./token-manager');
const liveStreams = new Set();
const auth = tokenManager({
  root: recordRoot, client, seed: process.env.DHAN_ACCESS_TOKEN, manualDefault: workerEnabled,
  pin: process.env.DHAN_PIN, totpSecret: process.env.DHAN_TOTP_SECRET, log: diag.log,
  onRotate: () => { for (const reconnect of [...liveStreams]) reconnect(); },
});

const host = '127.0.0.1';
const bind = process.env.PAPER_DESK_CONTAINER === '1' ? '0.0.0.0' : host;
const port = Number(process.env.PAPER_DESK_ADMIN_PORT || 8766);
const monitorPort = Number(process.env.PAPER_DESK_MONITOR_PORT || 8767);
if ([port, monitorPort].some(value => !Number.isInteger(value) || value < 1024 || value > 65535) ||
    (workerEnabled && port === monitorPort)) throw new Error('Invalid Paper Desk ports');
const origin = 'http://' + host + ':' + port;
const assets = {
  '/': ['index.html', 'text/html'],
  '/style.css': ['style.css', 'text/css'],
  '/strategies/shared.js': ['strategies/shared.js', 'text/javascript'],
  '/strategies/failed-breakout.js': ['strategies/failed-breakout.js', 'text/javascript'],
  '/strategies/breakout-retest.js': ['strategies/breakout-retest.js', 'text/javascript'],
  '/strategies/opening-range-v2.js': ['strategies/opening-range-v2.js', 'text/javascript'],
  '/strategies/opening-range.js': ['strategies/opening-range.js', 'text/javascript'],
  '/strategies/ema20.js': ['strategies/ema20.js', 'text/javascript'],
  '/strategies/oi-seller.js': ['strategies/oi-seller.js', 'text/javascript'],
  '/strategies/v2-shared.js': ['strategies/v2-shared.js', 'text/javascript'],
  '/strategies/failed-breakout-v2.js': ['strategies/failed-breakout-v2.js', 'text/javascript'],
  '/strategies/ema20-v2.js': ['strategies/ema20-v2.js', 'text/javascript'],
  '/strategies/momentum.js': ['strategies/momentum.js', 'text/javascript'],
  '/market-notes.js': ['market-notes.js', 'text/javascript'],
  '/lib/dates.js': ['lib/dates.js', 'text/javascript'],
  '/strategies/expiry-burst.js': ['strategies/expiry-burst.js', 'text/javascript'],
  '/strategies/oi-wall.js': ['strategies/oi-wall.js', 'text/javascript'],
  '/features/replay-catalog.js': ['features/replay-catalog.js', 'text/javascript'],
  '/features/commentary-timeline.js': ['features/commentary-timeline.js', 'text/javascript'],
  '/features/chain-explorer.js': ['features/chain-explorer.js', 'text/javascript'],
  '/features/replay.js': ['features/replay.js', 'text/javascript'],
  '/features/live.js': ['features/live.js', 'text/javascript'],
  '/strategies/paper-risk.js': ['strategies/paper-risk.js', 'text/javascript'],
  '/worker-admin.js': ['worker-admin.js', 'text/javascript'],
  '/paper-engine.js': ['paper-engine.js', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'],
};
const routes = {
  '/api/backtest': 'charts/intraday',
  '/api/history': 'charts/intraday',
  '/api/expiries': 'optionchain/expirylist',
  '/api/chain': 'optionchain',
};

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

const masterUrl = 'https://images.dhan.co/api-data/api-scrip-master-detailed.csv';
let lotCache;
let pendingLots;
const marketDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

const { parseDay, checkDates } = require('./lib/dates');
const writeReplayRecord = require('./lib/replay-log').replayLog({ root: recordRoot, json, marketDay });
const handleLive = require('./lib/live-orders').liveOrders({
  enabled: process.env.DHAN_LIVE_TRADING === 'true', client, token: auth.current,
  marketDay, loadLots, recordRoot, origin, json,
});

const started = Date.now();
let usageDay;
let routeStats;
let throttled;
let recentCalls = [];
let sockets = 0;
let packets = 0;
let disconnect;
let nextData = 0;
let nextChain = 0;

function rollUsage() {
  const day = marketDay.format(new Date());
  if (usageDay !== day) {
    usageDay = day;
    routeStats = Object.fromEntries(['Historical candles', 'Expiry list', 'Option chain', 'Instrument master']
      .map(name => [name, { calls: 0, status: null }]));
    throttled = 0;
  }
  recentCalls = recentCalls.filter(at => Date.now() - at < 1000);
}

async function countedFetch(name, url, options, isData = true) {
  if (isData) {
    const chain = name === 'Option chain';
    for (;;) {
      const now = Date.now();
      const at = Math.max(nextData, chain ? nextChain : 0);
      if (at <= now) {
        nextData = now + 210;
        if (chain) nextChain = now + 3100;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, at - now));
    }
  }
  rollUsage();
  routeStats[name].calls++;
  const sent = Date.now();
  if (isData) recentCalls.push(Date.now());
  try {
    const response = await fetch(url, options);
    rollUsage();
    routeStats[name].status = response.status;
    if (response.status === 429) throttled++;
    diag.log(response.ok ? 'DEBUG' : response.status >= 500 ? 'ERROR' : 'WARN', 'API', name,
      { status: response.status, ms: Date.now() - sent });
    return response;
  } catch (error) {
    rollUsage();
    routeStats[name].status = 'Network error';
    diag.log('ERROR', 'API', name + ' unavailable', { ms: Date.now() - sent });
    throw error;
  }
}

async function loadLots() {
  const date = marketDay.format(new Date());
  if (lotCache?.date === date) return lotCache.rows;
  if (!pendingLots) {
    pendingLots = (async () => {
      const r = await countedFetch('Instrument master', masterUrl, { redirect: 'error', signal: AbortSignal.timeout(12000) }, false);
      if (!r.ok) throw new Error('Instrument master unavailable');
      const [header, ...lines] = (await r.text()).trim().split(/\r?\n/);
      const fields = header.replace(/^\uFEFF/, '').split(',');
      const keys = ['EXCH_ID', 'SEGMENT', 'INSTRUMENT', 'UNDERLYING_SYMBOL',
        'SECURITY_ID', 'SM_EXPIRY_DATE', 'STRIKE_PRICE', 'OPTION_TYPE', 'LOT_SIZE'];
      const columns = keys.map(key => fields.indexOf(key));
      if (columns.includes(-1)) throw new Error('Instrument master schema changed');
      const rows = new Map();
      for (const line of lines) {
        if (!line.startsWith('NSE,D,') || !line.includes(',OPTIDX,') || !line.includes(',NIFTY,')) continue;
        const fields = line.match(/(?:^|,)(?:"(?:[^"]|"")*"|[^",]*)/g)
          .map(field => field.replace(/^,/, '').replace(/^"|"$/g, '').replace(/""/g, '"'));
        const [exchange, segment, instrument, symbol, id, expiry, strike, side, size] =
          columns.map(index => fields[index]);
        const quantity = Number(size);
        if (exchange === 'NSE' && segment === 'D' && instrument === 'OPTIDX' && symbol === 'NIFTY' &&
            Number.isSafeInteger(quantity) && quantity > 0) {
          rows.set([id, expiry, Number(strike), side].join('|'), quantity);
        }
      }
      if (!rows.size) throw new Error('NIFTY contracts unavailable in instrument master');
      lotCache = { date, rows };
      return rows;
    })().finally(() => { pendingLots = undefined; });
  }
  return pendingLots;
}

function stream(req, res, rawIds) {
  if (!paper?.isWorker(req) && req.headers['sec-fetch-site'] !== 'same-origin') return json(res, 403, { message: 'Open the local dashboard first.' });
  if (rawIds != null && !/^\d{1,10}(,\d{1,10}){0,18}$/.test(rawIds)) {
    return json(res, 400, { message: 'Invalid option IDs.' });
  }
  const ids = rawIds ? rawIds.split(',').map(Number) : [13];
  const segment = rawIds ? 'NSE_FNO' : 'IDX_I';
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
  const send = data => {
    if (res.writableEnded || res.destroyed) return;
    if (data.price != null) archive.tick(rawIds == null ? 'spot' : 'options', data);
    res.write('data: ' + JSON.stringify(data) + '\n\n');
  };
  send({ status: 'Connecting…' });
  const token = auth.current();
  if (!client || !token) {
    send({ status: 'Set DHAN_CLIENT_ID and DHAN_ACCESS_TOKEN in .env', ended: true });
    return res.end();
  }
  const query = new URLSearchParams({ version: '2', token, clientId: client, authType: '2' });
  const socket = new WebSocket('wss://api-feed.dhan.co?' + query);
  socket.binaryType = 'arraybuffer';
  sockets++;
  let counted = true;
  const released = () => { if (counted) { sockets--; counted = false; } };
  let reason;
  socket.onopen = () => {
    diag.log('INFO', 'Feed', segment + ' connected', { instruments: ids.length });
    send({ status: 'Connected · waiting for ticks' });
    socket.send(JSON.stringify({
      RequestCode: rawIds ? 21 : 15, InstrumentCount: ids.length,
      InstrumentList: ids.map(id => ({ ExchangeSegment: segment, SecurityId: String(id) })),
    }));
  };
  socket.onmessage = event => {
    if (!(event.data instanceof ArrayBuffer) || event.data.byteLength < 8) return;
    const view = new DataView(event.data);
    const code = view.getUint8(0);
    if (code === 50 && view.byteLength >= 10) {
      reason = 'Dhan disconnected · code ' + view.getUint16(8, true);
      disconnect = reason;
      diag.log('WARN', 'Feed', 'Dhan disconnect', { status: view.getUint16(8, true) });
      send({ status: reason });
    }
    const id = view.getUint32(4, true);
    const isOption = rawIds != null;
    if (!ids.includes(id) || view.getUint8(3) !== (isOption ? 2 : 0) ||
        code !== (isOption ? 8 : 2) || view.byteLength < (isOption ? 162 : 16)) return;
    const price = view.getFloat32(8, true);
    if (!(price > 0) || !Number.isFinite(price)) return;
    packets++;
    if (!isOption) return send({ id, price, trade: view.getUint32(12, true) });
    const depth = Array.from({ length: 5 }, (_, n) => {
      const offset = 62 + n * 20;
      return {
        bidQty: view.getUint32(offset, true), askQty: view.getUint32(offset + 4, true),
        bid: view.getFloat32(offset + 12, true), ask: view.getFloat32(offset + 16, true),
      };
    });
    const largest = (priceKey, quantityKey) => depth.reduce((best, level) =>
      level[priceKey] > 0 && level[quantityKey] > (best?.[quantityKey] || 0) ? level : best, null);
    const bidWall = largest('bid', 'bidQty');
    const askWall = largest('ask', 'askQty');
    send({ id, price, trade: view.getUint32(14, true), volume: view.getUint32(22, true),
      sell: view.getUint32(26, true), buy: view.getUint32(30, true), ...depth[0],
      bidWall: bidWall && [bidWall.bid, bidWall.bidQty], askWall: askWall && [askWall.ask, askWall.askQty],
      bidDepth: depth.reduce((sum, level) => sum + (level.bid > 0 ? level.bidQty : 0), 0),
      askDepth: depth.reduce((sum, level) => sum + (level.ask > 0 ? level.askQty : 0), 0),
    });
  };
  socket.onerror = () => { reason ||= 'WebSocket failed · check token and Data API access'; };
  socket.onclose = event => {
    released();
    disconnect = reason || 'Socket closed · code ' + event.code;
    diag.log(event.code === 1000 ? 'INFO' : 'WARN', 'Feed', segment + ' socket closed', { status: event.code });
    send({ status: reason || 'Socket closed · code ' + event.code, ended: true });
    res.end();
  };
  const reconnect = () => {
    send({ status: 'Token updated · reconnecting feed', reconnect: true });
    res.end();
  };
  liveStreams.add(reconnect);
  res.on('close', () => {
    liveStreams.delete(reconnect);
    released();
    socket.onopen = socket.onmessage = socket.onclose = null;
    socket.close();
  });
}

const paper = workerEnabled ? require('./lib/paper-service').paperService({
  root: recordRoot, origin, bind, monitorPort, password: process.env.PAPER_DESK_MONITOR_PASSWORD, auth,
  json, log: diag.log, tickStatus: () => archive.status,
}) : null;

const server = http.createServer(async (req, res) => {
  if (req.headers.host !== host + ':' + port) return json(res, 403, { message: 'Use the loopback address.' });

  if (req.url.startsWith('/api/live/')) {
    if (paper) return json(res, 403, { message: 'Live orders are disabled in worker mode.' });
    return handleLive(req, res);
  }
  if (req.method === 'GET' && req.url === '/desk-mode.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end('globalThis.deskWorkerMode = ' + workerEnabled + ';');
  }
  if (req.url === '/api/worker-admin' && paper) {
    if (req.method === 'GET') return json(res, 200, paper.status());
    if (req.method !== 'POST' || req.headers.origin !== origin ||
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      return json(res, 403, { message: 'Use the loopback admin dashboard.' });
    }
    let body = '';
    let settings;
    try {
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 2048) return json(res, 413, { message: 'Worker request too large.' });
      }
      settings = JSON.parse(body);
    } catch { return json(res, 400, { message: 'Invalid worker settings.' }); }
    const result = await paper.configure(settings);
    return json(res, result.error ? 409 : 200, result);
  }
  if (req.method === 'POST' && ['/api/backtest-runs', '/api/auth/auto', '/api/auth/manual', '/api/auth/update'].includes(req.url)) {
    if (req.headers.origin !== origin) return json(res, 403, { message: 'Open the local dashboard first.' });
    if (req.url === '/api/backtest-runs') return writeReplayRecord(req, res);
    try {
      if (req.url === '/api/auth/update') await auth.check(true);
      else await auth.setAutomatic(req.url === '/api/auth/auto');
      return json(res, 200, auth.status());
    } catch { return json(res, 500, { message: 'Could not update token scheduling.' }); }
  }
  if (req.method === 'POST' && req.url === '/api/auth/replace') {
    if (req.headers.origin !== origin) return json(res, 403, { message: 'Open the loopback dashboard first.' });
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      return json(res, 415, { message: 'Send JSON.' });
    }
    let body = '';
    let value;
    try {
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 8192) return json(res, 413, { message: 'Token request is too large.' });
      }
      value = JSON.parse(body);
    } catch { return json(res, 400, { message: 'Invalid token request.' }); }
    const { status, ...result } = await auth.replaceManual(value?.token);
    return json(res, status, result);
  }
  if (req.method === 'GET' && req.url === '/api/auth') return json(res, 200, auth.status());
  if (req.method === 'GET' && req.url === '/api/diagnostics') return json(res, 200, diag.snapshot());
  if (req.method === 'POST' && req.url === '/api/ui-event') {
    if (req.headers.origin !== origin) return json(res, 403, { message: 'Open the local dashboard first.' });
    const event = req.headers['x-ui-event'];
    if (!uiEvents.has(event)) return json(res, 400, { message: 'Unknown diagnostic event.' });
    if (Date.now() - (lastUi.get(event) || 0) >= 10000) {
      lastUi.set(event, Date.now());
      diag.log(uiEvents.get(event), 'UI', event);
    }
    return json(res, 200, { saved: true });
  }
  if (req.method === 'GET' && (req.url === '/api/archives' || req.url.startsWith('/api/archives?'))) {
    const logDay = new URL(req.url, origin).searchParams.get('logDay');
    if (logDay !== null && parseDay(logDay) == null) return json(res, 400, { message: 'Invalid archive log date.' });
    try { return json(res, 200, await archive.read(logDay)); }
    catch {
      diag.log('WARN', 'Archive', 'Local archive read failed');
      return json(res, 500, { message: 'Could not read local archives. Check data folder permissions.' });
    }
  }
  if (req.method === 'GET' && req.url === '/api/usage') {
    rollUsage();
    return json(res, 200, { day: usageDay, started, routes: routeStats, throttled,
      lastSecond: recentCalls.length, sockets, packets, disconnect, archive: archive.status });
  }
  if (req.method === 'GET' && Object.hasOwn(assets, req.url)) {
    const [file, type] = assets[req.url];
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
    return fs.createReadStream(path.join(__dirname, file)).pipe(res);
  }

  if (req.method === 'GET' && (req.url === '/api/feed' || req.url.startsWith('/api/feed?'))) {
    if (paper && !paper.isWorker(req)) return json(res, 403, { message: 'The paper worker owns the feed.' });
    return stream(req, res, new URL(req.url, origin).searchParams.get('ids'));
  }

  if (req.method === 'POST' && req.url === '/api/paper-orders') {
    if (paper && !paper.isWorker(req)) return json(res, 403, { message: 'The paper worker owns the journal.' });
    if (req.headers.origin !== origin) return json(res, 403, { message: 'Open the local dashboard first.' });
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      return json(res, 415, { message: 'Send JSON.' });
    }
    let body = '';
    try {
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 500000) {
          json(res, 413, { message: 'Paper order batch too large.' });
          return;
        }
      }
      await archive.putOrders(JSON.parse(body));
      return json(res, 200, { saved: true });
    } catch (error) {
      const invalid = error instanceof SyntaxError || error instanceof TypeError;
      return json(res, invalid ? 400 : 500, { message: invalid ? 'Invalid paper order records.' : 'Recording unavailable.' });
    }
  }

  if (req.method !== 'POST' || !Object.hasOwn(routes, req.url)) return json(res, 404, { message: 'Unknown route.' });
  if (req.headers.origin !== origin) return json(res, 403, { message: 'Open the local dashboard first.' });
  if (!client || !auth.current()) return json(res, 400, { message: 'Set DHAN_CLIENT_ID and DHAN_ACCESS_TOKEN in .env and restart.' });

  let payload = { UnderlyingScrip: 13, UnderlyingSeg: 'IDX_I' };
  if (req.url === '/api/history') {
    const id = req.headers['x-security-id'] || '13';
    if (!/^\d{1,10}$/.test(id)) return json(res, 400, { message: 'Invalid security ID.' });
    const now = Date.now();
    payload = {
      securityId: id, exchangeSegment: id === '13' ? 'IDX_I' : 'NSE_FNO',
      instrument: id === '13' ? 'INDEX' : 'OPTIDX', interval: 1, oi: false,
      fromDate: marketDay.format(new Date(now - 7 * 86400000)) + ' 09:15:00',
      toDate: marketDay.format(new Date(now)) + ' 15:30:00',
    };
  }
  if (req.url === '/api/backtest') {
    const from = req.headers['x-from'], through = req.headers['x-through'];
    const error = checkDates(from, through, marketDay.format(new Date()), 31);
    if (error) return json(res, 400, { message: error });
    const today = marketDay.format(new Date());
    const minimumYear = Number(today.slice(0, 4)) - 5;
    const sameDate = minimumYear + today.slice(4);
    const minDay = parseDay(sameDate) ?? parseDay(minimumYear + '-02-28');
    if (parseDay(from) < minDay) return json(res, 400, { message: 'Historical replay is limited to five calendar years.' });
    const warmup = new Date(Math.max(minDay, parseDay(from) - 7 * 86400000)).toISOString().slice(0, 10);
    payload = { securityId: '13', exchangeSegment: 'IDX_I', instrument: 'INDEX', interval: 1, oi: false,
      fromDate: warmup + ' 09:15:00', toDate: through + ' 15:30:00' };
  }
  if (req.url === '/api/chain') {
    const expiry = req.headers['x-expiry'];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry || '')) return json(res, 400, { message: 'Choose an expiry.' });
    payload.Expiry = expiry;
  }

  try {
    const name = { '/api/backtest': 'Historical candles', '/api/history': 'Historical candles', '/api/expiries': 'Expiry list', '/api/chain': 'Option chain' }[req.url];
    const upstream = await countedFetch(name, 'https://api.dhan.co/v2/' + routes[req.url], {
      method: 'POST', redirect: 'error',
      headers: { 'client-id': client, 'access-token': auth.current(), 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(12000),
    });
    const body = await upstream.json().catch(() => null);
    if (upstream.ok && ['/api/history', '/api/backtest'].includes(req.url) && Array.isArray((body?.data || body)?.timestamp)) {
      return json(res, 200, body.data || body);
    }
    if (!upstream.ok || body?.status !== 'success') {
      const code = JSON.stringify(body).match(/DH-\d{3}/)?.[0];
      if (upstream.ok) diag.log('WARN', 'API', name + ' application error', code ? { code } : {});
      return json(res, upstream.ok ? 502 : upstream.status, {
        message: 'Dhan request failed (HTTP ' + upstream.status + (code ? ', ' + code : '') + ').',
      });
    }
    if (req.url === '/api/chain' && body.data?.oc) {
      const lots = await loadLots().catch(() => null);
      for (const [strike, pair] of Object.entries(body.data.oc)) {
        for (const side of ['ce', 'pe']) {
          const leg = pair?.[side];
          if (leg) leg.paper_lot_size = lots?.get([leg.security_id, payload.Expiry, Number(strike), side.toUpperCase()].join('|')) || null;
        }
      }
    }
    json(res, 200, body.data);
  } catch {
    json(res, 502, { message: 'Dhan API unreachable or timed out.' });
  }
});

Promise.all([auth.load(), archive.measureTicks()]).then(() => server.listen(port, bind, () => {
  auth.start();
  paper?.start();
  console.log('Open ' + origin);
  diag.log('INFO', 'Server', 'Paper desk started', { port });
  if (!client || !auth.current()) diag.log('WARN', 'Server', 'Dhan credentials unavailable');
  if (process.argv.includes('--open')) require('node:child_process').execFile('explorer.exe', [origin], () => {});
}));


for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    diag.log('INFO', 'Server', 'Paper desk stopping');
    await paper?.close();
    await Promise.all([archive.close(), auth.close()]);
    await diag.flush();
    process.exit(0);
  });
}
