'use strict';
(() => {
  const slot = new URLSearchParams(location.search).get('slot');
  if (slot === 'A' || slot === 'B') localStorage.setItem('kasm_probe', slot);
  document.getElementById('storage').textContent = `Local storage: ${localStorage.getItem('kasm_probe') || 'unset'}`;
  const shutdown = document.getElementById('shutdown');
  const renderShutdown = () => { shutdown.textContent = 'Shutdown marker: ' + (localStorage.getItem('kasm_shutdown_probe') === '1' ? 'set' : 'unset'); };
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
    if (textarea === 'ESR planned shutdown fixture') { localStorage.setItem('kasm_shutdown_probe','1'); renderShutdown(); }
  });
})();
