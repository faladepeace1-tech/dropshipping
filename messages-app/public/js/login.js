const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const ERROR_MESSAGES = {
  google_unavailable: 'Google sign-in is not available right now. Please use email instead.',
  google_cancelled: 'Google sign-in was cancelled. You can try again or use email.',
  google_state: 'Your Google sign-in session expired. Please try again.',
  google_email_unverified: 'That Google account email is not verified, so we could not sign you in.',
  google_account_conflict: 'That email is already linked to a different Google account. Please use email sign-in or contact us.',
  google_profile_invalid: 'We could not read your Google profile. Please try again or use email.',
  google_failed: 'Google sign-in could not be completed. Please try again or use email.',
  handoff_failed: 'That sign-in link expired. Please try Google sign-in again.',
  session_expired: 'Your session expired. Please sign in again.',
  session_closed: 'Your previous chat was closed. Sign in again to continue.'
};

const els = {
  authError: $('#dm-auth-error'),
  googleBtn: $('#dm-google-btn'),
  emailForm: $('#dm-email-form'),
  emailInput: $('#dm-email'),
  emailError: $('#dm-email-error'),
  emailSubmit: $('#dm-email-submit'),
  codeForm: $('#dm-code-form'),
  codeInput: $('#dm-code'),
  codeError: $('#dm-code-error'),
  codeSubmit: $('#dm-code-submit'),
  codeResend: $('#dm-code-resend'),
  codeBack: $('#dm-code-back'),
  codeEmail: $('#dm-code-email'),
  step: $('#dm-auth-step'),
  title: $('#dm-auth-title'),
  sub: $('#dm-auth-sub'),
  switcher: $('#dm-auth-switch'),
  toast: $('#dm-toast')
};

const state = {
  pendingEmail: '',
  resendUntil: 0,
  resendTimer: null
};

function setHidden(el, hidden) {
  if (el) el.classList.toggle('dm-hidden', hidden);
}

function toast(text) {
  if (!els.toast) return;
  els.toast.textContent = text;
  els.toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => els.toast.classList.remove('show'), 3200);
}

function showAuthError(text) {
  if (!els.authError) return;
  els.authError.textContent = text || '';
  if (text) els.authError.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

async function api(path, opts = {}) {
  const { headers: extraHeaders, ...rest } = opts;
  let res;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      ...rest,
      headers: { 'Content-Type': 'application/json', ...(extraHeaders || {}) }
    });
  } catch {
    throw new Error('Network error - check your connection and try again.');
  }
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error(data.error || 'Something went wrong. Please try again.');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

async function loadBrand() {
  try {
    const b = await api('/api/brand');
    const name = String(b.logo_text || b.site_name || 'NEXATECH').trim();
    $$('[data-brand-name]').forEach((el) => { el.textContent = name.toUpperCase(); });
    $$('[data-brand-fallback]').forEach((el) => { el.textContent = (name[0] || 'N').toUpperCase(); });
    $$('[data-brand-logo]').forEach((img) => {
      const fallback = img.nextElementSibling;
      const src = b.logo_url || '/icons/icon-512.png';
      img.onload = () => { img.removeAttribute('hidden'); img.classList.remove('dm-hidden'); if (fallback) fallback.classList.add('dm-hidden'); };
      img.onerror = () => { img.setAttribute('hidden', ''); img.classList.add('dm-hidden'); if (fallback) fallback.classList.remove('dm-hidden'); };
      if (img.getAttribute('src') !== src) img.src = src;
    });
    const icon = b.favicon_url || b.logo_url || '/icons/icon-512.png';
    if (icon) $('#dm-favicon')?.setAttribute('href', icon);
  } catch {}
}

function applyMode() {
  const isSignup = /^\/signup(?:\.html)?\/?$/i.test(location.pathname);
  if (!isSignup) return;
  document.title = 'Sign up - Nexatech';
  if (els.step) els.step.textContent = 'Create account';
  if (els.title) els.title.textContent = 'Create your Nexatech account';
  if (els.sub) els.sub.textContent = 'Sign up with Google or get a one-time code by email. No password to remember.';
  if (els.switcher) els.switcher.innerHTML = 'Already have an account? <a href="/login">Sign in</a>';
}

function showQueryError() {
  const code = new URLSearchParams(location.search).get('error') || '';
  if (!code) return;
  const message = ERROR_MESSAGES[code] || ERROR_MESSAGES.google_failed;
  showAuthError(message);
  try {
    const url = new URL(location.href);
    url.searchParams.delete('error');
    history.replaceState(null, '', url.pathname + (url.search || '') + url.hash);
  } catch {}
}

function showCodeStep(email) {
  state.pendingEmail = email;
  if (els.codeEmail) els.codeEmail.textContent = email;
  if (els.codeError) els.codeError.textContent = '';
  if (els.emailError) els.emailError.textContent = '';
  showAuthError('');
  setHidden(els.emailForm, true);
  setHidden(els.codeForm, false);
  if (els.codeInput) {
    els.codeInput.value = '';
    setTimeout(() => els.codeInput?.focus(), 80);
  }
}

function showEmailStep() {
  state.pendingEmail = '';
  clearInterval(state.resendTimer);
  if (els.emailError) els.emailError.textContent = '';
  if (els.codeError) els.codeError.textContent = '';
  if (els.codeInput) els.codeInput.value = '';
  setHidden(els.codeForm, true);
  setHidden(els.emailForm, false);
  setTimeout(() => els.emailInput?.focus(), 80);
}

function startResendCooldown(seconds) {
  clearInterval(state.resendTimer);
  state.resendUntil = Date.now() + Math.max(0, Number(seconds) || 0) * 1000;
  const tick = () => {
    const left = Math.max(0, Math.ceil((state.resendUntil - Date.now()) / 1000));
    if (els.codeResend) {
      els.codeResend.disabled = left > 0;
      els.codeResend.textContent = left > 0 ? `Resend code in ${left}s` : 'Resend code';
    }
    if (left <= 0) clearInterval(state.resendTimer);
  };
  tick();
  if (state.resendUntil > Date.now()) state.resendTimer = setInterval(tick, 1000);
}

async function requestCode(email, { resend = false } = {}) {
  const errorEl = resend ? els.codeError : els.emailError;
  const button = resend ? els.codeResend : els.emailSubmit;
  if (errorEl) errorEl.textContent = '';
  showAuthError('');
  if (button) {
    button.disabled = true;
    button.textContent = resend ? 'Sending...' : 'Sending code...';
  }
  try {
    const data = await api('/api/dm/email', { method: 'POST', body: JSON.stringify({ email }) });
    try { localStorage.setItem('dm_user_email', email); } catch {}
    showCodeStep(email);
    startResendCooldown(data.resend_in ?? 60);
  } catch (e) {
    if (errorEl) errorEl.textContent = e.message;
    if (e.data?.retry_after) startResendCooldown(e.data.retry_after);
  } finally {
    if (button && !(resend && state.resendUntil > Date.now())) {
      button.disabled = false;
      button.textContent = resend ? 'Resend code' : 'Continue with email';
    }
  }
}

async function submitEmail() {
  const email = String(els.emailInput?.value || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    if (els.emailError) els.emailError.textContent = 'Please enter a valid email address.';
    els.emailInput?.focus();
    return;
  }
  await requestCode(email);
}

async function submitCode() {
  const email = state.pendingEmail || String(els.emailInput?.value || '').trim().toLowerCase();
  const code = String(els.codeInput?.value || '').replace(/\D/g, '').slice(0, 6);
  if (code.length !== 6) {
    if (els.codeError) els.codeError.textContent = 'Enter the 6-digit code from your email.';
    els.codeInput?.focus();
    return;
  }
  if (els.codeError) els.codeError.textContent = '';
  if (els.codeSubmit) {
    els.codeSubmit.disabled = true;
    els.codeSubmit.textContent = 'Verifying...';
  }
  try {
    const data = await api('/api/dm/email/verify', { method: 'POST', body: JSON.stringify({ email, code }) });
    try {
      if (data.token) localStorage.setItem('dm_session_token', data.token);
      localStorage.setItem('dm_user_email', email);
    } catch {}
    location.replace('/messages');
  } catch (e) {
    if (els.codeError) els.codeError.textContent = e.message;
    if (els.codeInput) {
      els.codeInput.value = '';
      els.codeInput.focus();
    }
    if (e.data?.retry_after) startResendCooldown(e.data.retry_after);
  } finally {
    if (els.codeSubmit) {
      els.codeSubmit.disabled = false;
      els.codeSubmit.textContent = 'Verify and continue';
    }
  }
}

function bind() {
  els.googleBtn?.addEventListener('click', (event) => {
    if (window.NexatechHost && typeof window.NexatechHost.openExternal === 'function') {
      event.preventDefault();
      const url = new URL('/auth/google/start?client=mobile', location.origin).toString();
      try {
        window.NexatechHost.openExternal(url);
      } catch {
        location.href = url;
      }
    }
  });

  els.emailForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    submitEmail();
  });
  els.codeForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    submitCode();
  });
  els.codeResend?.addEventListener('click', () => {
    const email = state.pendingEmail || String(els.emailInput?.value || '').trim().toLowerCase();
    if (email) requestCode(email, { resend: true });
  });
  els.codeBack?.addEventListener('click', showEmailStep);
  els.codeInput?.addEventListener('input', () => {
    els.codeInput.value = els.codeInput.value.replace(/\D/g, '').slice(0, 6);
  });
}

function boot() {
  bind();
  loadBrand();
  applyMode();
  showQueryError();
  const savedEmail = (() => { try { return localStorage.getItem('dm_user_email') || ''; } catch { return ''; } })();
  if (els.emailInput && savedEmail && !els.emailInput.value) els.emailInput.value = savedEmail;
}

boot();
