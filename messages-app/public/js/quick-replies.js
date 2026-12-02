export function setupQuickReplies(container, input, { onInsert } = {}) {
  if (!container || !input) return;
  const buttons = Array.from(container.querySelectorAll('button'));
  if (!buttons.length) return;
  let active = 0;

  function paint() {
    buttons.forEach((button, index) => {
      const on = index === active;
      button.tabIndex = on ? 0 : -1;
      button.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function insert(button) {
    const text = String(button.textContent || '').trim();
    if (!text) return;
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    try { input.setSelectionRange(text.length, text.length); } catch {}
    if (onInsert) onInsert(text);
  }

  function focusAt(index) {
    active = (index + buttons.length) % buttons.length;
    paint();
    buttons[active].focus();
    try { buttons[active].scrollIntoView({ block: 'nearest', inline: 'center' }); } catch {}
  }

  buttons.forEach((button, index) => {
    button.addEventListener('focus', () => {
      active = index;
      paint();
    });
    button.addEventListener('click', () => insert(button));
    button.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
        event.preventDefault();
        focusAt(index + 1);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        event.preventDefault();
        focusAt(index - 1);
      } else if (event.key === 'Home') {
        event.preventDefault();
        focusAt(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        focusAt(buttons.length - 1);
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        insert(button);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        input.focus();
      }
    });
  });

  input.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp') return;
    if (String(input.value || '').trim()) return;
    event.preventDefault();
    focusAt(active);
  });

  paint();
}
