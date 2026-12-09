'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, createHmac } = require('node:crypto');

const lead = 30 * 60000;
const retryDelay = 5 * 60000;

function claims(token) {
  if (!token) return {};
  try {
    const { exp, iat, dhanClientId } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
    return { expiry: Number.isFinite(exp) ? exp * 1000 : null,
      issued: Number.isFinite(iat) ? iat * 1000 : null, dhanClientId };
  } catch { return {}; }
}

function base32(secret) {
  const input = secret?.replace(/[\s=]/g, '').toUpperCase();
  if (!input || !/^[A-Z2-7]+$/.test(input)) return null;
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, buffer = 0;
  const bytes = [];
  for (const char of input) {
    buffer = (buffer << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >>> bits) & 255);
    }
  }
  return bytes.length >= 10 ? Buffer.from(bytes) : null;
}

function totp(secret, now) {
  const input = Buffer.alloc(8);
  input.writeBigUInt64BE(BigInt(Math.floor(now / 30000)));
  const digest = createHmac('sha1', secret).update(input).digest();
  const offset = digest.at(-1) & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

function tokenManager({ root, client, seed, pin, totpSecret, log, onRotate, manualDefault = false, clock = Date.now, request = globalThis.fetch }) {
  const key = base32(totpSecret);
  const generate = Boolean(key && /^\d{4,8}$/.test(pin || ''));
  const malformedSetup = Boolean(pin || totpSecret) && !generate;
  const mode = generate ? 'Automatic generation' : 'Automatic renewal';
  const file = path.join(root, '.dhan-token.json');
  const modeFile = path.join(root, '.dhan-auth-mode');
  let automatic = !manualDefault;
  const signature = createHash('sha256').update(JSON.stringify([client, seed])).digest('hex');
  let token = seed, meta = claims(seed), lastUpdatedAt = meta.issued, lastAttemptAt, retryAt;
  let error, blocked = false, writePending = false, inFlight, interval, stopping = false;
  let manualToken = false;

  async function load() {
    try { automatic = (await fs.readFile(modeFile, 'utf8')).trim() === 'auto'; }
    catch (err) { if (err.code !== 'ENOENT') { automatic = false; log('WARN', 'Auth', 'Token scheduling preference unavailable'); } }
    try {
      const saved = JSON.parse(await fs.readFile(file, 'utf8'));
      if (saved.signature !== signature || typeof saved.token !== 'string') return;
      const stored = claims(saved.token);
      const preferredManual = saved.manual === true && stored.expiry > clock();
      if ((preferredManual || stored.expiry > (meta.expiry || 0)) &&
          (!stored.dhanClientId || String(stored.dhanClientId) === client)) {
        manualToken = saved.manual === true;
        token = saved.token;
        meta = stored;
        lastUpdatedAt = Number.isFinite(saved.updatedAt) ? saved.updatedAt : stored.issued;
      }
    } catch (err) {
      if (err.code !== 'ENOENT') log('WARN', 'Auth', 'Saved token cache unavailable');
    }
  }

  async function writeToken(value, updatedAt, manual) {
    const temp = file + '.tmp';
    await fs.writeFile(temp, JSON.stringify({ signature, token: value, updatedAt, manual }) + '\n', { mode: 0o600 });
    await fs.rename(temp, file);
  }

  async function persist() {
    if (!writePending) return;
    try {
      await writeToken(token, lastUpdatedAt, manualToken);
      writePending = false;
    } catch {
      log('WARN', 'Auth', 'Updated token is in memory; cache write failed');
    }
  }

  function next(now) {
    if (blocked || !client) return null;
    if (!generate && !(token && meta.expiry > now)) return null;
    return Math.max(retryAt || 0, meta.expiry ? meta.expiry - lead : now);
  }

  async function setAutomatic(value) {
    const desired = value === true;
    const temp = modeFile + '.tmp';
    await fs.writeFile(temp, desired ? 'auto\n' : 'manual\n', { mode: 0o600 });
    await fs.rename(temp, modeFile);
    automatic = desired;
    return status();
  }

  function status() {
    const now = clock();
    const nextAt = next(now);
    const state = error ? 'Attention' : !token ? 'Missing' : meta.expiry == null ? 'Expiry unknown' :
      meta.expiry <= now ? 'Expired' : 'Active';
    return { mode: automatic ? mode : 'Manual', state, automatic, canReplace: Boolean(client), canUpdate: nextAt != null, lastUpdatedAt, expiresAt: meta.expiry ?? null,
      nextAt: automatic ? nextAt : null, lastAttemptAt,
      message: error || (malformedSetup ? 'PIN/TOTP settings incomplete or invalid. Using renewal mode.' :
        nextAt == null && state !== 'Active' ? 'Paste a fresh Dhan Web token using Replace token.' : null),
      persisted: !writePending };
  }

  async function refresh(force) {
    if (stopping) return;
    await persist();
    const now = clock();
    const due = next(now);
    if (due == null || (force ? now - (lastAttemptAt || 0) < 30000 : !automatic || due > now)) return;
    lastAttemptAt = now;
    try {
      const url = new URL(generate ? 'https://auth.dhan.co/app/generateAccessToken' : 'https://api.dhan.co/v2/RenewToken');
      if (generate) {
        url.searchParams.set('dhanClientId', client);
        url.searchParams.set('pin', pin);
        url.searchParams.set('totp', totp(key, now));
      }
      const response = await request(url, {
        method: generate ? 'POST' : 'GET',
        headers: generate ? undefined : { 'access-token': token, dhanClientId: client },
        signal: AbortSignal.timeout(12000), redirect: 'error',
      });
      if (!response.ok) {
        blocked = !generate && [400, 401, 403].includes(response.status);
        retryAt = clock() + retryDelay;
        error = blocked ? 'Dhan refused renewal. Paste a fresh Dhan Web token using Replace token.' :
          'Dhan token update failed (HTTP ' + response.status + ').';
        log('WARN', 'Auth', 'Token update rejected', { status: response.status });
        return;
      }
      const result = await response.json();
      const replacement = result?.accessToken ?? result?.data?.accessToken;
      const replacementMeta = claims(replacement);
      if (typeof replacement !== 'string' || replacement === token ||
          !(replacementMeta.expiry > Math.max(clock(), meta.expiry || 0)) ||
          (replacementMeta.dhanClientId != null && String(replacementMeta.dhanClientId) !== client)) {
        error = 'Dhan returned no usable replacement token.';
        retryAt = clock() + retryDelay;
        log('WARN', 'Auth', 'Token response missing a usable replacement');
        return;
      }
      token = replacement;
      meta = replacementMeta;
      manualToken = false;
      lastUpdatedAt = clock();
      retryAt = null;
      error = null;
      writePending = true;
      await persist();
      log('INFO', 'Auth', generate ? 'Token generated' : 'Token renewed');
      onRotate();
    } catch {
      retryAt = clock() + retryDelay;
      error = 'Token update unavailable.';
      log('WARN', 'Auth', 'Token update unavailable');
    }
  }

  function check(force = false) {
    if (!inFlight) inFlight = refresh(force).finally(() => { inFlight = null; });
    return inFlight;
  }

  async function installManual(value) {
    if (!client) return { status: 409, message: 'Configure DHAN_CLIENT_ID before replacing the token.' };
    const replacement = typeof value === 'string' ? value.trim() : '';
    const details = claims(replacement);
    if (replacement.length > 4096 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(replacement) ||
        !(details.expiry > clock())) {
      return { status: 400, message: 'Paste a valid, unexpired Dhan Web access token.' };
    }
    if (details.dhanClientId != null && String(details.dhanClientId) !== client) {
      return { status: 400, message: 'This token belongs to a different Dhan client ID.' };
    }

    let response, data;
    try {
      response = await request('https://api.dhan.co/v2/optionchain/expirylist', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { 'client-id': client, 'access-token': replacement, 'Content-Type': 'application/json' },
        body: JSON.stringify({ UnderlyingScrip: 13, UnderlyingSeg: 'IDX_I' }),
      });
      if (response.ok) data = await response.json();
    } catch {
      return { status: 502, message: 'Could not verify the token with Dhan. The current token is still selected.' };
    }
    if (!response.ok || data?.status !== 'success' || !Array.isArray(data.data)) {
      log('WARN', 'Auth', 'Manual token verification rejected', { status: response.status });
      return { status: 422, message: 'Dhan did not accept the token for the expiry-list check (HTTP ' +
        response.status + '). The current token is still selected.' };
    }

    const updatedAt = clock();
    try {
      await setAutomatic(false);
      await writeToken(replacement, updatedAt, true);
    } catch {
      log('WARN', 'Auth', 'Manual token save failed');
      return { status: 500, message: 'Could not save the replacement. Check permissions on the data folder.' };
    }
    token = replacement;
    meta = details;
    manualToken = true;
    lastUpdatedAt = updatedAt;
    lastAttemptAt = retryAt = error = null;
    writePending = blocked = false;
    log('INFO', 'Auth', 'Manual token replaced');
    onRotate();
    return { status: 200, ...status() };
  }

  async function replaceManual(value) {
    if (inFlight || stopping) return { status: 409, message: 'A token operation is in progress. Try again shortly.' };
    inFlight = installManual(value);
    try { return await inFlight; } finally { inFlight = null; }
  }

  return { current: () => token, status, check, load, setAutomatic, replaceManual,
    start() { check(); interval = setInterval(check, 60000); interval.unref(); },
    async close() { stopping = true; clearInterval(interval); await inFlight; } };
}

module.exports = { tokenManager };

