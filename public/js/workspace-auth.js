import { $, $$, api, loadBrand, setButtonLoading } from './workspace-common.js';

const params = new URLSearchParams(location.search);
const path = location.pathname.replace(/\/+$/, '');
const segments = path.split('/').filter(Boolean);
const view = ['signup', 'forgot', 'reset', 'verify'].find((name) => segments.includes(name)) || 'login';

function pathToken(kind) {
  const index = segments.indexOf(kind);
  if (index < 0 || !segments[index + 1]) return '';
  try { return decodeURIComponent(segments[index + 1]); } catch { return segments[index + 1]; }
}

function tokenFor(kind) {
  return String(params.get('token') || pathToken(kind) || '').trim();
}

function nextAfterLogin() {
  const next = String(params.get('next') || '');
  return /^\/workspace(?:\/|$)/.test(next) && !next.startsWith('//') && !next.includes('\\') ? next : '/workspace';
}

const COPY = {
  login: {
    kicker: 'Client Workspace',
    title: 'Sign in to Workspace',
    sub: 'Use your email and password or continue with Google.',
    asideTitle: 'Welcome back to your Workspace.',
    asideCopy: 'Sign in to manage your Nexatech account and stay connected with our team.',
    doc: 'Workspace sign in - Nexatech'
  },
  signup: {
    kicker: 'Create your account',
    title: 'Create your Workspace',
    sub: 'Start with a secure Nexatech account. Verify your email to activate it.',
    asideTitle: 'One secure account for your Nexatech experience.',
    asideCopy: 'Create your Workspace account with email and password or Google, then verify your email once.',
    doc: 'Create Workspace account - Nexatech'
  },
  forgot: {
    kicker: 'Account recovery',
    title: 'Forgot your password?',
    sub: 'We will email you a 6‑digit code to reset your password.',
    asideTitle: 'Get back into your Workspace safely.',
    asideCopy: '6‑digit codes expire after 15 minutes and can only be used once.',
    doc: 'Forgot password - Nexatech Workspace'
  },
  reset: {
    kicker: 'Account recovery',
    title: 'Choose a new password',
    sub: 'Pick a strong password you have not used elsewhere.',
    asideTitle: 'Secure your Workspace account.',
    asideCopy: 'Setting a new password signs you out of all existing Workspace sessions.',
    doc: 'Reset password - Nexatech Workspace'
  },
  verify: {
    kicker: 'Email verification',
    title: 'Verify your email',
    sub: 'One click activates your Workspace account.',
    asideTitle: 'Almost there.',
    asideCopy: 'Confirm your email address to finish setting up your Nexatech Workspace account.',
    doc: 'Verify email - Nexatech Workspace'
  }
};

const QUERY_ERRORS = {
  google_unavailable: 'Google sign-in is not configured yet. Use email and password instead.',
  google_cancelled: 'Google sign-in was cancelled.',
  google_state: 'Google sign-in took too long. Please try again.',
  google_failed: 'Google sign-in could not be completed. Please try again.',
  google_verify_first: 'This email already has a Workspace account. Sign in with your password and verify your email before using Google.',
  google_account_conflict: 'This email is already linked to a different Google account.',
  google_email_unverified: 'Google did not confirm this email address. Try another Google account.',
  session: 'Please sign in to continue.'
};

const els = {
  alert: $('#ws-auth-alert'),
  success: $('#ws-auth-success'),
  kicker: $('#ws-auth-kicker'),
  title: $('#ws-auth-title'),
  sub: $('#ws-auth-sub'),
  asideTitle: $('#ws-aside-title'),
  asideCopy: $('#ws-aside-copy'),
  loginForm: $('#ws-login-form'),
  loginEmail: $('#ws-login-email'),
  loginPassword: $('#ws-login-password'),
  loginSubmit: $('#ws-login-submit'),
  resendBox: $('#ws-resend-box'),
  resendBtn: $('#ws-resend-btn'),
  loginDev: $('#ws-login-dev'),
  signupForm: $('#ws-signup-form'),
  signupName: $('#ws-signup-name'),
  signupEmail: $('#ws-signup-email'),
  signupPassword: $('#ws-signup-password'),
  signupTerms: $('#ws-signup-terms'),
  signupSubmit: $('#ws-signup-submit'),
  signupDone: $('#ws-signup-done'),
  signupDoneText: $('#ws-signup-done-text'),
  signupDev: $('#ws-signup-dev'),
  forgotForm: $('#ws-forgot-form'),
  forgotEmail: $('#ws-forgot-email'),
  forgotSubmit: $('#ws-forgot-submit'),
  forgotDone: $('#ws-forgot-done'),
  forgotDoneText: $('#ws-forgot-done-text'),
  forgotDev: $('#ws-forgot-dev'),
  resetForm: $('#ws-reset-form'),
  resetPassword: $('#ws-reset-password'),
  resetConfirm: $('#ws-reset-confirm'),
  resetSubmit: $('#ws-reset-submit'),
  resetDone: $('#ws-reset-done'),
  verifyBtn: $('#ws-verify-btn'),
  verifyResendBox: $('#ws-verify-resend-box'),
  verifyEmail: $('#ws-verify-email'),
  verifyResendBtn: $('#ws-verify-resend-btn'),
  verifyDev: $('#ws-verify-dev')
};

els.forgotCodeBox = $('#ws-forgot-code-box');
els.forgotCode    = $('#ws-forgot-code');
els.forgotVerifyBtn = $('#ws-forgot-verify');
els.forgotResend  = $('#ws-forgot-resend');

let pendingUnverifiedEmail = '';
let pendingForgotEmail = '';
let pendingForgotCode = '';

function clearMessages() {
  if (els.alert) {
    els.alert.hidden = true;
    els.alert.textContent = '';
  }
  if (els.success) {
    els.success.hidden = true;
    els.success.textContent = '';
  }
}

function showAlert(message) {
  clearMessages();
  if (!els.alert) return;
  els.alert.textContent = message;
  els.alert.hidden = false;
}

function showSuccess(message) {
  clearMessages();
  if (!els.success) return;
  els.success.textContent = message;
  els.success.hidden = false;
}

function showDevLink(container, url, label) {
  if (!container) return;
  container.replaceChildren();
  if (!url) {
    container.hidden = true;
    return;
  }
  const link = document.createElement('a');
  link.href = url;
  link.textContent = label;
  link.target = '_blank';
  link.rel = 'noopener';
  container.append(link);
  container.hidden = false;
}

function applyCopy() {
  const copy = COPY[view] || COPY.login;
  document.title = copy.doc;
  if (els.kicker) els.kicker.textContent = copy.kicker;
  if (els.title) els.title.textContent = copy.title;
  if (els.sub) els.sub.textContent = copy.sub;
  if (els.asideTitle) els.asideTitle.textContent = copy.asideTitle;
  if (els.asideCopy) els.asideCopy.textContent = copy.asideCopy;
  $$('[data-ws-view]').forEach((section) => {
    section.hidden = section.dataset.wsView !== view;
  });
}

function bindLogin() {
  els.loginForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearMessages();
    const email = String(els.loginEmail?.value || '').trim().toLowerCase();
    const password = String(els.loginPassword?.value || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAlert('Enter a valid email address.');
      els.loginEmail?.focus();
      return;
    }
    if (!password) {
      showAlert('Enter your password.');
      els.loginPassword?.focus();
      return;
    }
    setButtonLoading(els.loginSubmit, true, 'Signing in...');
    try {
      await api('/api/workspace/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      location.replace(nextAfterLogin());
    } catch (error) {
      setButtonLoading(els.loginSubmit, false);
      if (error.code === 'email_unverified') {
        pendingUnverifiedEmail = error.data?.email || email;
        showAlert(error.message || 'Verify your email address before signing in.');
        if (els.resendBox) els.resendBox.hidden = false;
      } else {
        showAlert(error.message);
      }
    }
  });

  els.resendBtn?.addEventListener('click', async () => {
    const email = pendingUnverifiedEmail || String(els.loginEmail?.value || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAlert('Enter your email address first, then request a new verification link.');
      els.loginEmail?.focus();
      return;
    }
    setButtonLoading(els.resendBtn, true, 'Sending...');
    try {
      const data = await api('/api/workspace/resend-verification', { method: 'POST', body: JSON.stringify({ email }) });
      showSuccess(data.message || 'If that account still needs verification, a new link is on its way.');
      showDevLink(els.loginDev, data.dev_verification_url, 'Open verification link (local development)');
    } catch (error) {
      showAlert(error.message);
    } finally {
      setButtonLoading(els.resendBtn, false);
    }
  });
}

function bindSignup() {
  els.signupForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearMessages();
    const name = String(els.signupName?.value || '').replace(/\s+/g, ' ').trim();
    const email = String(els.signupEmail?.value || '').trim().toLowerCase();
    const password = String(els.signupPassword?.value || '');
    const accepted = !!els.signupTerms?.checked;
    if (name.length < 2) {
      showAlert('Please enter your full name.');
      els.signupName?.focus();
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAlert('Enter a valid email address.');
      els.signupEmail?.focus();
      return;
    }
    if (password.length < 8) {
      showAlert('Password must be at least 8 characters.');
      els.signupPassword?.focus();
      return;
    }
    if (!accepted) {
      showAlert('Please accept the Privacy Policy and Terms & Conditions to continue.');
      els.signupTerms?.focus();
      return;
    }
    setButtonLoading(els.signupSubmit, true, 'Creating account...');
    try {
      const data = await api('/api/workspace/signup', {
        method: 'POST',
        body: JSON.stringify({ name, email, password, accept_terms: accepted })
      });
      if (els.signupForm) els.signupForm.hidden = true;
      if (els.signupDone) els.signupDone.hidden = false;
      if (els.signupDoneText) {
        els.signupDoneText.textContent = data.email_sent
          ? 'We sent a verification link to your inbox. Open it to activate your Workspace account.'
          : 'Your account was created, but the verification email could not be sent. Go to sign in and choose Resend verification in a moment.';
      }
      showDevLink(els.signupDev, data.dev_verification_url, 'Open verification link (local development)');
    } catch (error) {
      setButtonLoading(els.signupSubmit, false);
      showAlert(error.message);
    }
  });
}

function bindForgot() {
  els.forgotForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearMessages();
    const email = String(els.forgotEmail?.value || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAlert('Enter a valid email address.');
      els.forgotEmail?.focus();
      return;
    }
    setButtonLoading(els.forgotSubmit, true, 'Sending code...');
    try {
      const data = await api('/api/workspace/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
      // hide the form, show the code‑entry box
      if (els.forgotForm) els.forgotForm.hidden = true;
      if (els.forgotCodeBox) els.forgotCodeBox.hidden = false;
      pendingForgotEmail = email;
      // optionally show the Resend button (initially hidden)
      if (els.forgotResend) els.forgotResend.hidden = false;
    } catch (error) {
      setButtonLoading(els.forgotSubmit, false);
      showAlert('We’re having trouble sending the code right now. Please try again later.');
    }
  });

  // ----- Verify‑code button -----
  els.forgotVerifyBtn?.addEventListener('click', async () => {
    const code = String(els.forgotCode?.value || '').trim();
    if (!/^\d{6}$/.test(code)) {
      showAlert('Please enter a valid 6‑digit code.');
      els.forgotCode?.focus();
      return;
    }
    setButtonLoading(els.forgotVerifyBtn, true, 'Verifying...');
    try {
      const resp = await api('/api/workspace/verify-email', { method: 'POST', body: JSON.stringify({ code }) });
      if (resp.ok) {
        // code verified → mark email verified and go to reset page
        pendingForgotCode = code;
        location.href = `/workspace/reset?email=${encodeURIComponent(pendingForgotEmail)}`;
      } else {
        showAlert(resp.error || 'Verification failed. The code may be invalid or expired.');
      }
    } catch (error) {
      showAlert('We’re having trouble verifying the code right now. Please try again later.');
    } finally {
      setButtonLoading(els.forgotVerifyBtn, false);
    }
  });

  // ----- Resend‑code button (visible inside the code box) -----
  els.forgotResend?.addEventListener('click', async () => {
    const email = pendingForgotEmail || String(els.forgotEmail?.value || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAlert('Enter a valid email address.');
      els.forgotEmail?.focus();
      return;
    }
    setButtonLoading(els.forgotSubmit, true, 'Sending...');
    try {
      const data = await api('/api/workspace/resend-verification', { method: 'POST', body: JSON.stringify({ email }) });
      showSuccess(data.message || 'If that account still needs verification, a new code is on its way.');
      if (els.forgotCode) els.forgotCode.value = '';
    } catch (error) {
      showAlert(error.message);
    } finally {
      setButtonLoading(els.forgotSubmit, false);
    }
  });
}

function bindReset() {
  const token = tokenFor('reset');
  if (!token) {
    if (els.resetForm) els.resetForm.hidden = true;
    showAlert('This reset link is missing a token. Request a new password reset link.');
  }
  els.resetForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearMessages();
    const password = String(els.resetPassword?.value || '');
    const confirm = String(els.resetConfirm?.value || '');
    if (password.length < 8) {
      showAlert('Password must be at least 8 characters.');
      els.resetPassword?.focus();
      return;
    }
    if (password !== confirm) {
      showAlert('The two passwords do not match.');
      els.resetConfirm?.focus();
      return;
    }
    setButtonLoading(els.resetSubmit, true, 'Updating password...');
    try {
      await api('/api/workspace/reset-password', { method: 'POST', body: JSON.stringify({ token, password }) });
      if (els.resetForm) els.resetForm.hidden = true;
      if (els.resetDone) els.resetDone.hidden = false;
      showSuccess('Password updated. Redirecting you to sign in...');
      setTimeout(() => location.replace('/workspace/login?reset=1'), 1200);
    } catch (error) {
      setButtonLoading(els.resetSubmit, false);
      showAlert(error.message);
    }
  });
}

function bindVerify() {
  const token = tokenFor('verify');
  let resending = false;
  const showResend = (message) => {
    showAlert(message);
    if (els.verifyResendBox) els.verifyResendBox.hidden = false;
  };
  if (!token) {
    showResend('This verification link is missing a token. Enter your email to request a new verification email.');
    if (els.verifyBtn) els.verifyBtn.disabled = true;
  }
  els.verifyBtn?.addEventListener('click', async () => {
    clearMessages();
    setButtonLoading(els.verifyBtn, true, 'Verifying...');
    try {
      await api('/api/workspace/verify-email', { method: 'POST', body: JSON.stringify({ token }) });
      setButtonLoading(els.verifyBtn, false);
      els.verifyBtn.disabled = true;
      els.verifyBtn.textContent = 'Email verified';
      showSuccess('Email verified. Redirecting you to sign in...');
      setTimeout(() => location.replace('/workspace/login?verified=1'), 1100);
    } catch (error) {
      setButtonLoading(els.verifyBtn, false);
      if (error.code === 'token_invalid') {
        els.verifyBtn.disabled = true;
        showResend(error.message);
      } else {
        showAlert(error.message);
      }
    }
  });
  els.verifyResendBtn?.addEventListener('click', async () => {
    if (resending) return;
    const email = String(els.verifyEmail?.value || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAlert('Enter the email address you signed up with.');
      els.verifyEmail?.focus();
      return;
    }
    resending = true;
    setButtonLoading(els.verifyResendBtn, true, 'Sending...');
    try {
      const data = await api('/api/workspace/resend-verification', { method: 'POST', body: JSON.stringify({ email }) });
      showSuccess(data.message || 'If that account still needs verification, a new link is on its way.');
      showDevLink(els.verifyDev, data.dev_verification_url, 'Open verification link (local development)');
    } catch (error) {
      showAlert(error.message);
    } finally {
      resending = false;
      setButtonLoading(els.verifyResendBtn, false);
    }
  });
}

function init() {
  loadBrand();
  applyCopy();
  const binders = { login: bindLogin, signup: bindSignup, forgot: bindForgot, reset: bindReset, verify: bindVerify };
  binders[view]?.();

  if (view === 'login') {
    const error = params.get('error');
    if (error) showAlert(QUERY_ERRORS[error] || 'Sign-in could not be completed. Please try again.');
    else if (params.get('verified') === '1') showSuccess('Email verified. Sign in below.');
    else if (params.get('reset') === '1') showSuccess('Password updated. Sign in with your new password.');
    else if (params.get('signed_out') === '1') showSuccess('You have been signed out.');
  }

  const focusTarget = {
    login: els.loginEmail,
    signup: els.signupName,
    forgot: els.forgotEmail,
    reset: els.resetPassword,
    verify: els.verifyBtn
  }[view];
  if (focusTarget && !focusTarget.disabled) setTimeout(() => focusTarget.focus(), 80);
}

function initPasswordToggles() {
  const loginToggle = document.getElementById('ws-login-show-password');
  if (loginToggle) {
    loginToggle.addEventListener('click', (e) => {
      e.preventDefault();
      const pw = document.getElementById('ws-login-password');
      if (pw.type === 'password') {
        pw.type = 'text';
        loginToggle.textContent = 'Hide password';
      } else {
        pw.type = 'password';
        loginToggle.textContent = 'Show password';
      }
    });
  }

  const signupToggle = document.getElementById('ws-signup-show-password');
  if (signupToggle) {
    signupToggle.addEventListener('click', (e) => {
      e.preventDefault();
      const pw = document.getElementById('ws-signup-password');
      if (pw.type === 'password') {
        pw.type = 'text';
        signupToggle.textContent = 'Hide password';
      } else {
        pw.type = 'password';
        signupToggle.textContent = 'Show password';
      }
    });
  }
}

// Send verification email as plain‑HTML only to avoid spam filters.
// (The actual email‑sending logic lives in server.js and should set the
//  appropriate Content‑Type header.)

initPasswordToggles();
init();
