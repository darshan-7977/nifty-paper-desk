'use strict';

const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

function liveOrders({ enabled, client, token, marketDay, loadLots, recordRoot, json, origin, request = fetch }) {
  const previews = new Map();
  let sending = false;
  const activeStatus = new Set(['PENDING', 'TRANSIT', 'PART_TRADED', 'CONFIRMED']);
  async function broker(route, method = 'GET', payload) {
    const access = token();
    if (!client || !access) throw new Error('Dhan credentials are unavailable.');
    const response = await request('https://api.dhan.co/v2' + route, {
      method, headers: { 'access-token': access, 'client-id': client, 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.timeout(12000), redirect: 'error',
    });
    return { status: response.status, ok: response.ok, body: await response.json().catch(() => null) };
  }
  function blocked(message) { return { error: message }; }

  async function preview(input) {
    const indexTime = Date.now(), day = marketDay.format(indexTime);
    const side = input.side;
    if (!['BUY', 'SELL'].includes(side) || typeof input.id !== 'string' || !/^\d{1,10}$/.test(input.id)) {
      return blocked('Enter a valid NIFTY option security ID and side.');
    }
    const paise = Math.round(Number(input.price) * 100);
    if (typeof input.price !== 'number' || !Number.isSafeInteger(paise) || paise <= 0 ||
        paise % 5 || Math.abs(paise / 100 - input.price) > 0.000001) {
      return blocked('Enter a positive limit price in ₹0.05 increments.');
    }
    const lots = await loadLots();
    const matches = [...lots].filter(([key]) => key.startsWith(input.id + '|') && key.split('|')[1] >= day);
    if (matches.length !== 1) return blocked('No unique unexpired NIFTY option found in the instrument master.');
    const [[key, quantity]] = matches;
    const [, expiry, strike, optionSide] = key.split('|');
    for (const [id, saved] of previews) if (saved.until <= indexTime) previews.delete(id);
    if (previews.size >= 50) return blocked('Too many active previews. Wait for previews to expire.');
    const previewId = randomUUID();
    const order = { side, securityId: input.id, optionSide, expiry, strike: Number(strike),
      quantity, price: paise / 100, until: indexTime + 60000 };
    previews.set(previewId, order);
    return { previewId, ...order, grossPremium: paise * quantity / 100 };
  }

  async function checkSell(order) {
    const [positions, orders] = await Promise.all([broker('/positions'), broker('/orders')]);
    if (!positions.ok || !orders.ok || !Array.isArray(positions.body) || !Array.isArray(orders.body)) return false;
    const same = item => String(item.securityId) === order.securityId && item.exchangeSegment === 'NSE_FNO' &&
      item.productType === 'INTRADAY';
    const holding = positions.body.filter(same).reduce((sum, p) => sum + (Number(p.netQty) || 0), 0);
    const pending = orders.body.some(o => same(o) && o.transactionType === 'SELL' && activeStatus.has(o.orderStatus));
    return holding >= order.quantity && !pending;
  }

  async function submit(input) {
    if (input.confirm !== 'PLACE LIVE ORDER') return blocked('Type the exact confirmation phrase.');
    const order = previews.get(input.previewId);
    if (!order || order.until <= Date.now()) return blocked('Preview expired. Review a fresh ticket.');
    if (sending) return blocked('Another live order is being checked.');
    previews.delete(input.previewId);
    sending = true;
    let attempted = false;
    const correlationId = 'pd' + randomUUID().replace(/-/g, '').slice(0, 22);
    const folder = path.join(recordRoot, 'live-orders', marketDay.format(new Date()));
    const file = path.join(folder, correlationId + '.jsonl');
    const audit = async event => fs.appendFile(file, JSON.stringify({ at: Date.now(), ...event }) + '\n', 'utf8');
    try {
      if (order.side === 'SELL' && !(await checkSell(order))) return blocked('Sell requires a confirmed open intraday long lot and no pending sell for that contract.');
      if (order.until <= Date.now()) return blocked('Preview expired during validation.');
      await fs.mkdir(folder, { recursive: true });
      await audit({ state: 'submitting', correlationId, order });
      attempted = true;
      const result = await broker('/orders', 'POST', {
        dhanClientId: client, correlationId, transactionType: order.side, securityId: order.securityId,
        exchangeSegment: 'NSE_FNO', productType: 'INTRADAY', orderType: 'LIMIT', validity: 'DAY',
        quantity: order.quantity, price: order.price, afterMarketOrder: false,
      });
      if (!result.body || result.status >= 500) throw new Error('Result uncertain');
      const brokerOrderId = result.body.orderId ? String(result.body.orderId) : null;
      const orderStatus = result.body.orderStatus || (result.ok ? 'UNKNOWN' : 'REJECTED');
      await audit({ state: 'response', correlationId, brokerOrderId, orderStatus, httpStatus: result.status });
      return { correlationId, brokerOrderId, orderStatus,
        message: brokerOrderId ? 'Dhan returned an order ID. Check status before assuming a fill.' :
          'Dhan returned no order ID. Check status before trying again.' };
    } catch {
      if (attempted) {
        await audit({ state: 'unknown', correlationId }).catch(() => {});
        return { correlationId, message: 'Submission outcome is unknown. Check Dhan before placing another order.' };
      }
      return blocked('Could not validate or save the live order. Nothing was submitted.');
    } finally { sending = false; }
  }

  return async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/live/status') return json(res, 200, { enabled });
    if (!enabled) return json(res, 403, blocked('Live trading is locked on this server.'));
    if (req.method !== 'POST' || req.headers.origin !== origin ||
        !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
      return json(res, 403, blocked('Open the local live order screen.'));
    }
    let raw = '';
    try {
      req.setEncoding('utf8');
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 8192) return json(res, 413, blocked('Request too large.'));
      }
      const input = JSON.parse(raw);
      let result;
      if (req.url === '/api/live/preview') result = await preview(input);
      else if (req.url === '/api/live/submit') result = await submit(input);
      else if (req.url === '/api/live/lookup' && /^pd[a-f0-9]{22}$/.test(input.correlationId || '')) {
        const { body, ok } = await broker('/orders/external/' + input.correlationId);
        result = ok && body ? { orderStatus: body.orderStatus, brokerOrderId: body.orderId,
          message: 'Status reported by Dhan.' } : blocked('Dhan did not return an order for this reference. Check the broker order book.');
      } else return json(res, 404, blocked('Unknown live action.'));
      return json(res, result.error ? 400 : 200, result);
    } catch {
      return json(res, 400, blocked('Could not process the live ticket. Check instrument data and Dhan access.'));
    }
  };
}

module.exports = { liveOrders };
