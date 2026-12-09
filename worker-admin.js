'use strict';

if (globalThis.deskWorkerMode) {
  const byId = id => document.getElementById(id);
  const chooser = byId('workerStrategy');
  const arm = byId('workerArm');
  const toggle = byId('workerStrategyToggle');
  const status = byId('workerState');
  const positions = byId('workerPosition');
  const close = byId('workerClose');
  let current, busy = false;

  byId('workerAdmin').hidden = false;
  byId('connect').disabled = true;
  byId('feed').textContent = 'Data feed managed by the VPS worker';
  byId('recording').textContent = 'Server paper archive';

  function controls() {
    const strategy = current?.strategies?.find(row => row.id === chooser.value);
    arm.disabled = busy || !current?.at;
    const rows = strategy?.positions || [];
    const signature = rows.map(p => p.at + ':' + p.id).join('|');
    if (positions.dataset.signature !== signature) {
      positions.replaceChildren(...rows.map((p, i) => new Option(p.expiry + ' · ' + p.strike + ' ' + p.side, i)));
      positions.dataset.signature = signature;
      if (rows.length) positions.value = '0';
    }
    positions.disabled = busy || !rows.length;
    close.disabled = positions.disabled;
    toggle.disabled = busy || !strategy;
    arm.textContent = current?.armed ? 'Pause auto paper entries' : 'Resume auto paper entries';
    toggle.textContent = strategy?.enabled ? 'Disable strategy entries' : 'Enable strategy entries';
  }

  async function refresh() {
    if (busy) return;
    try {
      const response = await fetch('/api/worker-admin', { signal: AbortSignal.timeout(5000) });
      if (!response.ok) throw new Error('Worker unavailable');
      current = await response.json();
      status.textContent = current.mode + (current.monitorPort ? ' · Monitor on port ' + current.monitorPort : ' · Monitor off');
      const strategies = current.strategies || [];
      const signature = strategies.map(row => row.id + ':' + row.enabled).join('|');
      if (chooser.dataset.signature !== signature) {
        const selected = chooser.value;
        chooser.replaceChildren(...strategies.map(row => new Option(row.name + (row.enabled ? ' · enabled' : ' · disabled'), row.id)));
        if (strategies.some(row => row.id === selected)) chooser.value = selected;
        chooser.dataset.signature = signature;
      }
    } catch {
      current = null;
      status.textContent = 'Worker status unavailable';
    }
    controls();
  }

  async function update(settings) {
    busy = true;
    controls();
    try {
      const response = await fetch('/api/worker-admin', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings), signal: AbortSignal.timeout(7000) });
      if (!response.ok) throw new Error((await response.json()).error || 'Setting was not confirmed');
    } catch (error) {
      status.textContent = error.message;
      return;
    } finally { busy = false; controls(); }
    await refresh();
  }

  chooser.onchange = controls;
  arm.onclick = () => { if (current?.at && !busy) update({ armed: !current.armed }); };
  toggle.onclick = () => {
    const row = current?.strategies?.find(x => x.id === chooser.value);
    if (row && !busy) update({ strategy: row.id, enabled: !row.enabled });
  };
  close.onclick = () => {
    const row = current?.strategies?.find(x => x.id === chooser.value);
    const position = row?.positions[Number(positions.value)];
    if (position && !busy && window.confirm('Close this paper position at the live bid?')) {
      update({ strategy: row.id, close: { at: position.at, id: position.id } });
    }
  };
  refresh();
  setInterval(refresh, 5000);
}
