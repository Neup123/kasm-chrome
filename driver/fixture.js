'use strict';
(() => {
  const slot = new URLSearchParams(location.search).get('slot');
  if (slot === 'A' || slot === 'B') localStorage.setItem('kasm_probe', slot);
  document.getElementById('storage').textContent = `Local storage: ${localStorage.getItem('kasm_probe') || 'unset'}`;
  const shutdown = document.getElementById('shutdown');
  const renderShutdown = () => { const count=Number(localStorage.getItem('kasm_shutdown_probe')||0); shutdown.textContent = 'Shutdown marker: ' + (count ? 'set' : 'unset') + '; writes: ' + count; };
  renderShutdown();
  document.addEventListener('keydown',event=>{ document.getElementById('events').textContent='Key event: '+event.key; });
  let inputEvents = 0;
  document.addEventListener('input', () => {
    document.getElementById('events').textContent = `Input events: ${++inputEvents}`;
  });
  document.getElementById('send').addEventListener('click', () => {
    const textarea = document.getElementById('composer').value;
    const richText = document.getElementById('rich-composer').innerText;
    document.getElementById('sent').textContent = `Sent placeholder: ${textarea || richText || ''}`;
    if (textarea === 'ESR planned shutdown fixture') { localStorage.setItem('kasm_shutdown_probe',String(Number(localStorage.getItem('kasm_shutdown_probe')||0)+1)); renderShutdown(); }
  });
})();
