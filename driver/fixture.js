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
  const item = document.getElementById('fixture-item');
  if (item) {
    let pinned = false, archived = false;
    const render = () => { item.querySelector('.state').textContent = (pinned ? 'Pinned' : 'Unpinned') + '; ' + (archived ? 'archived' : 'active'); };
    item.querySelector('.menu').onclick = () => {
      item.querySelector('.actions')?.remove();
      const actions = document.createElement('div');
      actions.className = 'actions';
      for (const [name, label, action] of [
        ['rename', 'Rename', () => {
          const editor = document.createElement('input');
          editor.className = 'editor';
          editor.value = item.querySelector('.title').textContent;
          const save = document.createElement('button');
          save.className = 'save';
          save.textContent = 'Save';
          save.onclick = () => { item.querySelector('.title').textContent = editor.value; editor.remove(); save.remove(); };
          item.append(editor, save);
        }],
        ['pin', pinned ? 'Unpin' : 'Pin', () => { pinned = !pinned; render(); }],
        ['archive', archived ? 'Unarchive' : 'Archive', () => { archived = !archived; render(); }]
      ]) {
        const button = document.createElement('button');
        button.className = name;
        button.textContent = label;
        button.onclick = () => { actions.remove(); action(); };
        actions.append(button);
      }
      item.append(actions);
    };
  }
})();
