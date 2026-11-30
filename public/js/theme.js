const KEY = 'dm_theme';

function preferred() {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function stored() {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'dark' || value === 'light' ? value : '';
  } catch {
    return '';
  }
}

export function setupTheme(button) {
  const media = (() => {
    try { return window.matchMedia('(prefers-color-scheme: dark)'); } catch { return null; }
  })();
  let manual = !!stored();

  function apply(theme) {
    const dark = theme === 'dark';
    document.body.classList.toggle('dm-dark', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0B1220' : '#0F183D');
    if (button) {
      button.textContent = dark ? 'Light' : 'Dark';
      button.setAttribute('aria-pressed', dark ? 'true' : 'false');
      button.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
    }
  }

  apply(stored() || preferred());

  if (media) {
    const onChange = (event) => {
      if (!manual) apply(event.matches ? 'dark' : 'light');
    };
    if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
    else if (typeof media.addListener === 'function') media.addListener(onChange);
  }

  if (button) {
    button.addEventListener('click', () => {
      const next = document.body.classList.contains('dm-dark') ? 'light' : 'dark';
      manual = true;
      try { localStorage.setItem(KEY, next); } catch {}
      apply(next);
    });
  }

  return { apply };
}
