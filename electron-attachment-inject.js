(() => {
  'use strict';
  if (window.__nexatechAttachmentInstalled) return;
  const api = window.electronAPI;
  if (!api || api.isDesktop !== true || typeof api.pickAttachment !== 'function') return;

  window.__nexatechAttachmentInstalled = true;

  function showError(message) {
    if (!message) return;
    let toast = document.getElementById('nexatech-attachment-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'nexatech-attachment-toast';
      toast.style.cssText = 'position:fixed;left:50%;bottom:24px;z-index:100002;transform:translateX(-50%);max-width:min(440px,88vw);padding:11px 16px;border-radius:10px;background:#0f172a;color:#f8fafc;border:1px solid rgba(148,163,184,.3);box-shadow:0 16px 40px rgba(0,0,0,.35);font:600 13px/1.45 system-ui,sans-serif;';
      document.body.appendChild(toast);
    }
    toast.textContent = String(message);
    toast.style.display = 'block';
    clearTimeout(showError.timer);
    showError.timer = setTimeout(() => { toast.style.display = 'none'; }, 4200);
  }

  function closeMenu(button) {
    const wrap = button.closest('.dm-attach-wrap');
    const menu = wrap && wrap.querySelector('.dm-attach-menu');
    if (menu) menu.classList.add('dm-hidden');
    const toggle = wrap && wrap.querySelector('.dm-attach-btn');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
  }

  function inputFor(kind) {
    const ids = kind === 'media'
      ? ['dm-media-input', 'inbox-media-input']
      : ['dm-file-input', 'inbox-file-input'];
    for (const id of ids) {
      const input = document.getElementById(id);
      if (input) return input;
    }
    return null;
  }

  async function choose(button, kind) {
    const input = inputFor(kind);
    if (!input) return;
    let result;
    try {
      result = await api.pickAttachment(kind);
    } catch (error) {
      showError((error && error.message) || 'Could not open the file picker.');
      return;
    }
    if (!result || result.canceled) return;
    if (!result.ok) {
      showError(result.error || 'Could not read that file.');
      return;
    }
    const files = Array.isArray(result.files) ? result.files : [];
    if (!files.length) return;
    try {
      const transfer = new DataTransfer();
      for (const item of files) {
        const bytes = item.data instanceof Uint8Array ? item.data : new Uint8Array(item.data || []);
        transfer.items.add(new File([bytes], item.name || 'file', { type: item.type || 'application/octet-stream' }));
      }
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (error) {
      showError((error && error.message) || 'Could not attach that file.');
    }
  }

  document.addEventListener('click', (event) => {
    const target = event.target;
    const button = target && target.closest ? target.closest('[data-attach]') : null;
    if (!button) return;
    const kind = String(button.dataset.attach || '');
    if (kind !== 'media' && kind !== 'document') return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    closeMenu(button);
    choose(button, kind);
  }, true);
})();
