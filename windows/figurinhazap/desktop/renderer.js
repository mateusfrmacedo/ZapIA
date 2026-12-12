const $ = id => document.getElementById(id);
const statuses = { stopped: 'Offline', starting: 'Conectando…', connecting: 'Conectando…', qr: 'Escaneie o QR Code', connected: 'Online', stopping: 'Desconectando…', error: 'Falha ao conectar' };
let currentState;
function render(state) {
  currentState = state;
  $('status').textContent = statuses[state.status] || 'Offline';
  $('status').dataset.state = state.status;
  $('status').title = state.detail;
  const qrVisible = state.status === 'qr' && state.qr;
  $('qr').hidden = !qrVisible;
  if (qrVisible) $('qr').src = state.qr;
  else $('qr').removeAttribute('src');
  $('placeholder').hidden = Boolean(qrVisible);
  $('new-qr').disabled = state.status === 'stopping' || Boolean(state.resetting);
}
$('new-qr').addEventListener('click', async () => {
  $('new-qr').disabled = true;
  try { render(await window.figurinha.newQR()); }
  catch (error) { $('status').textContent = 'Falha ao gerar QR'; $('status').title = error.message; $('new-qr').disabled = false; }
});
window.figurinha.onUpdate(render);
window.figurinha.state().then(render);
