'use strict';

let brokerEnabled = false, livePreview, liveBusy = false;

function resetTicket() {
  livePreview = null;
  el('liveConfirm').value = '';
  el('liveSubmit').disabled = true;
  el('liveReview').textContent = '';
}

function updateTicket() {
  const unlocked = brokerEnabled && el('liveArm').checked;
  el('liveFields').disabled = !unlocked || liveBusy;
  el('liveSubmit').disabled = !(unlocked && !liveBusy && livePreview && el('liveConfirm').value === 'PLACE LIVE ORDER');
  el('liveState').textContent = !brokerEnabled ? 'Server locked' : unlocked ? 'Live order ticket armed' : 'Server enabled · ticket disarmed';
}

async function openLive() {
  resetTicket();
  el('liveArm').checked = false;
  brokerEnabled = false;
  updateTicket();
  try {
    const response = await fetch('/api/live/status');
    brokerEnabled = response.ok && (await response.json()).enabled === true;
  } catch { brokerEnabled = false; }
  updateTicket();
}

async function liveRequest(action, payload) {
  const response = await fetch('/api/live/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Live request failed.');
  return result;
}

el('liveArm').onchange = () => { resetTicket(); updateTicket(); };
for (const id of ['liveSide', 'liveSecurity', 'livePrice']) {
  el(id).oninput = () => { resetTicket(); updateTicket(); };
}
el('liveConfirm').oninput = updateTicket;
el('liveForm').onsubmit = async event => {
  event.preventDefault();
  if (!brokerEnabled || !el('liveArm').checked || liveBusy) return;
  resetTicket();
  liveBusy = true;
  updateTicket();
  try {
    const result = await liveRequest('preview', { side: el('liveSide').value,
      id: el('liveSecurity').value.trim(), price: Number(el('livePrice').value) });
    if (active !== 'live' || !el('liveArm').checked) return;
    livePreview = result;
    el('liveReview').textContent = result.side + ' ' + result.quantity + ' × NIFTY ' + displayDay(result.expiry) + ' ' +
      result.strike + ' ' + result.optionSide + ' · LIMIT ' + money(result.price) +
      ' · Premium value ' + money(result.grossPremium) + ' before costs · Review expires in 60 seconds';
    el('liveResult').textContent = '';
  } catch (error) { el('liveResult').textContent = error.message; }
  finally { liveBusy = false; updateTicket(); }
};

el('liveSubmit').onclick = async () => {
  if (el('liveSubmit').disabled || !livePreview) return;
  const previewId = livePreview.previewId, confirm = el('liveConfirm').value;
  liveBusy = true; resetTicket(); updateTicket();
  try {
    const result = await liveRequest('submit', { previewId, confirm });
    if (result.correlationId) el('liveReference').value = result.correlationId;
    el('liveResult').textContent = [result.message, result.orderStatus, result.brokerOrderId ? 'Order ' + result.brokerOrderId : ''].filter(Boolean).join(' · ');
  } catch (error) { el('liveResult').textContent = error.message + ' Check the Dhan order book before resubmitting.'; }
  finally { liveBusy = false; el('liveArm').checked = false; updateTicket(); }
};

el('liveLookup').onclick = async () => {
  try {
    const result = await liveRequest('lookup', { correlationId: el('liveReference').value.trim() });
    el('liveResult').textContent = [result.message, result.orderStatus, result.brokerOrderId].filter(Boolean).join(' · ');
  } catch (error) { el('liveResult').textContent = error.message; }
};
