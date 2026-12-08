'use strict';

const replayVersions = [
  ['sweep', 'failed-breakout', 'V1'], ['sweep-v2', 'failed-breakout', 'V2'],
  ['retest', 'breakout-retest', 'V1'], ['opening', 'opening-range', 'V1'], ['opening-v2', 'opening-range', 'V2'],
  ['ema', 'ema20', 'V1'], ['ema-v2', 'ema20', 'V2'],
  ['oi-seller', 'oi-seller', 'V1', 'oi'], ['momentum', 'momentum', 'V1'],
  ['expiry-burst', 'expiry-burst', 'Prototype 1', 'expiry'], ['oi-wall', 'oi-wall', 'Prototype 1', 'oi'],
].map(([id, family, version, input]) => ({ id, family, version, input, revision: '1' }));

if (typeof module !== 'undefined') module.exports = { replayVersions };
