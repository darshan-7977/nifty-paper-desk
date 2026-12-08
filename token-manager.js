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

function tokenManager({ root, client, seed, pin, totpSecret, log, onRotate, clock = Date.now, request = globalThis.fetch }) {
  const key = base32(totpSecret);
  const generate = Boolean(key && /^\d{4,8}$/.test(pin || ''));
  const malformedSetup = Boolean(pin || totpSecret) && !generate;
  const mode = generate ? 'Automatic generation' : 'Automatic renewal';
  const file = path.join(root, '.dhan-token.json');
  const modeFile = path.join(root, '.dhan-auth-mode');
  let automatic = true;
  const signature = createHash('sha256').update(JSON.stringify([client, seed])).digest('hex');
  let token = seed, meta = claims(seed), lastUpdatedAt = meta.issued, lastAttemptAt, retryAt;
  let error, blocked = false, writePending = false, inFlight, interval, stopping = false;

  async function load() {
    try { automatic = (await fs.readFile(modeFile, 'utf8')).trim() === 'auto'; }
    catch (err) { if (err.code !== 'ENOENT') { automatic = false; log('WARN', 'Auth', 'Token scheduling preference unavailable'); } }
    try {
      const saved = JSON.parse(await fs.readFile(file, 'utf8'));
      if (saved.signature !== signature || typeof saved.token !== 'string') return;
      const stored = claims(saved.token);
      if (stored.expiry > (meta.expiry || 0) && (!stored.dhanClientId || String(stored.dhanClientId) === client)) {
        token = saved.token;
        meta = stored;
        lastUpdatedAt = Number.isFinite(saved.updatedAt) ? saved.updatedAt : stored.issued;
      }
    } catch (err) {
      if (err.code !== 'ENOENT') log('WARN', 'Auth', 'Saved token cache unavailable');
    }
  }

  async function persist() {
    if (!writePending) return;
    try {
      await fs.writeFile(file + '.tmp', JSON.stringify({ signature, token, updatedAt: lastUpdatedAt }) + '\n', { mode: 0o600 });
      await fs.rename(file + '.tmp', file);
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
    return { mode, state, automatic, canUpdate: nextAt != null, lastUpdatedAt, expiresAt: meta.expiry ?? null,
      nextAt: automatic ? nextAt : null, lastAttemptAt,
      message: error || (malformedSetup ? 'PIN/TOTP settings incomplete or invalid. Using renewal mode.' :
        nextAt == null && state !== 'Active' ? 'Add a fresh Dhan Web token to .env and restart.' : null),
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
        error = blocked ? 'Dhan refused renewal. Replace the seed with an active Dhan Web token and restart.' :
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

  return { current: () => token, status, check, load, setAutomatic,
    start() { check(); interval = setInterval(check, 60000); interval.unref(); },
    async close() { stopping = true; clearInterval(interval); await inFlight; } };
}

module.exports = { tokenManager };

