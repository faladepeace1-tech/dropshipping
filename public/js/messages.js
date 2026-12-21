import { setupDmPush, clearDmPush } from './push.js';
import { createCallController } from './call.js';
import { setupTheme } from './theme.js';
import { setupQuickReplies } from './quick-replies.js';
import { attachmentNode, locationNode, uploadDmAttachment, shareDmLocation, openMessagesInBrowser } from './dm-attachments.js';

if (window.Capacitor?.isNativePlatform?.()) document.documentElement.classList.add('native-app');

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const TOKEN_KEY = 'dm_session_token';

function savedToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}
function saveToken(token) {
  try { if (token) localStorage.setItem(TOKEN_KEY, token); } catch {}
}
function clearToken() {
  try { localStorage.removeItem(TOKEN_KEY); } catch {}
}

const state = {
  me: null,
  conversation: null,
  messages: new Map(),
  lastId: 0,
  lastDay: '',
  stream: null,
  pollTimer: null,
  readTimer: null,
  sending: false,
  tab: 'chat',
  orders: [],
  orderFilter: '',
  ordersLoaded: false,
  ordersLoading: false,
  pendingEmail: '',
  resendUntil: 0,
  resendTimer: null,
  guestSending: false
};

try {
  const tab = sessionStorage.getItem('dm_tab');
  if (tab === 'orders' || tab === 'chat') state.tab = tab;
} catch {}

const els = {
  auth: $('#dm-auth'),
  guest: $('#dm-guest'),
  guestForm: $('#dm-guest-form'),
  guestName: $('#dm-guest-name'),
  guestWhatsapp: $('#dm-guest-whatsapp'),
  guestBody: $('#dm-guest-body'),
  guestWebsite: $('#dm-guest-website'),
  guestError: $('#dm-guest-error'),
  guestSubmit: $('#dm-guest-submit'),
  guestSuccess: $('#dm-guest-success'),
  guestSuccessText: $('#dm-guest-success-text'),
  guestAgain: $('#dm-guest-again'),
  guestNotice: $('#dm-guest-notice'),
  chat: $('#dm-chat'),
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
  thread: $('#dm-thread'),
  empty: $('#dm-empty'),
  form: $('#dm-form'),
  input: $('#dm-input'),
  send: $('#dm-send'),
  logout: $('#dm-logout'),
  connection: $('#dm-connection'),
  connectionText: $('#dm-connection-text'),
  toast: $('#dm-toast'),
  tabbar: $('#dm-tabbar'),
  ordersView: $('#dm-orders-view'),
  ordersList: $('#dm-orders-list'),
  ordersSub: $('#dm-orders-sub'),
  ordersRefresh: $('#dm-orders-refresh'),
  ordersFilters: $('#dm-order-filters'),
  ordersBadge: $('#dm-orders-badge'),
  scrollBtn: $('#dm-scroll-bottom'),
  reloadBtn: $('#dm-reload-btn'),
  themeBtn: $('#dm-theme-btn'),
  quickReplies: $('#dm-quick-replies'),
  attachBtn: $('#dm-attach-btn'),
  attachMenu: $('#dm-attach-menu'),
  mediaInput: $('#dm-media-input'),
  fileInput: $('#dm-file-input'),
  visitSite: $('#dm-visit-site'),
  pushBanner: $('#dm-push-banner'),
  pushBannerText: $('#dm-push-banner-text'),
  pushBannerBtn: $('#dm-push-banner-btn')
};

function toast(text) {
  if (!els.toast) return;
  els.toast.textContent = text;
  els.toast.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => els.toast.classList.remove('show'), 3200);
}

let payOverlay = null;

function closePayment() {
  if (payOverlay) {
    try { payOverlay.remove(); } catch {}
    payOverlay = null;
  }
  document.body.classList.remove('dm-pay-open');
}

function openPayment(url) {
  if (!url) return;
  closePayment();
  const overlay = document.createElement('div');
  overlay.className = 'dm-pay-overlay';
  overlay.id = 'dm-pay-overlay';
  const head = document.createElement('div');
  head.className = 'dm-pay-head';
  const copy = document.createElement('div');
  const title = document.createElement('b');
  title.textContent = 'Secure payment';
  const sub = document.createElement('small');
  sub.textContent = 'Card, bank transfer, USSD and wallets';
  copy.append(title, sub);
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'dm-pay-close';
  close.textContent = 'Close';
  close.addEventListener('click', closePayment);
  head.append(copy, close);
  const frame = document.createElement('iframe');
  frame.className = 'dm-pay-frame';
  frame.title = 'Secure payment';
  frame.allow = 'payment *; fullscreen *';
  frame.setAttribute('allowfullscreen', '');
  frame.src = url + (url.includes('?') ? '&' : '?') + 'embed=1';
  overlay.append(head, frame);
  document.body.appendChild(overlay);
  document.body.classList.add('dm-pay-open');
  payOverlay = overlay;
}

window.addEventListener('message', (event) => {
  if (event.origin !== location.origin) return;
  const data = event.data || {};
  if (data.type !== 'nexatech:paid') return;
  closePayment();
  toast('Payment received - thank you!');
  if (state.me) poll().then(() => markRead());
});

async function api(path, opts = {}) {
  let res;
  const token = savedToken();
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(opts.headers || {}) },
      ...opts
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

function setHidden(el, hidden) {
  if (el) el.classList.toggle('dm-hidden', hidden);
}

const calls = createCallController({
  role: 'user',
  api,
  toast,
  basePath: '/api/dm/calls/',
  getConversationId: () => state.conversation?.id || null,
  startPath: (mode, options = {}) => ({ path: '/api/dm/call', body: { mode, ...(options.share ? { share: true } : {}) } })
});

window.NexatechHandleBack = () => {
  if (calls.isActive()) {
    toast('Use End call to leave');
    return true;
  }
  if (payOverlay) {
    closePayment();
    return true;
  }
  if (els.attachMenu && !els.attachMenu.classList.contains('dm-hidden')) {
    closeAttachMenu();
    return true;
  }
  if (state.tab === 'orders') {
    setTab('chat');
    return true;
  }
  return false;
};

function showAuth(message) {
  state.me = null;
  state.pendingEmail = '';
  state.guestSending = false;
  clearInterval(state.resendTimer);
  clearToken();
  try { Promise.resolve(clearDmPush('user')).catch(() => {}); } catch {}
  calls.stopWatching?.();
  closePayment();
  disconnectStream();
  clearInterval(state.pollTimer);
  setHidden(els.chat, true);
  setHidden(els.guest, false);
  setHidden(els.guestForm, false);
  setHidden(els.guestSuccess, true);
  document.body.classList.remove('dm-keyboard-open');
  if (els.guestNotice) {
    const notice = message
      ? (/closed/i.test(message)
        ? 'That chat was closed by Nexatech. Ask a new question below, or sign in to start a fresh private chat.'
        : 'Your session expired. Ask a quick question below, or sign in to reopen your private chat.')
      : '';
    els.guestNotice.textContent = notice;
    setHidden(els.guestNotice, !notice);
  }
  if (els.guestName) setTimeout(() => els.guestName?.focus(), 80);
}

async function submitGuest() {
  if (state.guestSending) return;
  const name = String(els.guestName?.value || '').replace(/\s+/g, ' ').trim();
  const whatsapp = String(els.guestWhatsapp?.value || '').trim();
  const body = String(els.guestBody?.value || '').trim();
  const website = String(els.guestWebsite?.value || '').trim();
  if (els.guestError) els.guestError.textContent = '';
  if (name.length < 2) {
    if (els.guestError) els.guestError.textContent = 'Please enter your name.';
    els.guestName?.focus();
    return;
  }
  if (body.length < 2) {
    if (els.guestError) els.guestError.textContent = 'Type your first question.';
    els.guestBody?.focus();
    return;
  }
  state.guestSending = true;
  if (els.guestSubmit) {
    els.guestSubmit.disabled = true;
    els.guestSubmit.textContent = 'Sending...';
  }
  try {
    const data = await api('/api/dm/guest', {
      method: 'POST',
      body: JSON.stringify({ name, whatsapp, body, website })
    });
    if (els.guestSuccessText) els.guestSuccessText.textContent = data.message || 'Thanks. Your question is with our team.';
    setHidden(els.guestForm, true);
    setHidden(els.guestSuccess, false);
    setHidden(els.guestNotice, true);
    try { localStorage.setItem('dm_guest_name', name); } catch {}
  } catch (e) {
    if (els.guestError) els.guestError.textContent = e.message || 'Could not send your question. Please try again.';
  } finally {
    state.guestSending = false;
    if (els.guestSubmit) {
      els.guestSubmit.disabled = false;
      els.guestSubmit.textContent = 'Send my question';
    }
  }
}

function resetGuestForm() {
  setHidden(els.guestSuccess, true);
  setHidden(els.guestForm, false);
  if (els.guestError) els.guestError.textContent = '';
  if (els.guestBody) els.guestBody.value = '';
  setTimeout(() => els.guestBody?.focus(), 60);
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
    const wa = String(b.whatsapp_number || '').replace(/[^\d]/g, '');
    const waLink = $('#dm-wa-link');
    if (wa && waLink) {
      waLink.href = 'https://wa.me/' + wa + '?text=' + encodeURIComponent('Hi Nexatech, I need help with my Messages account');
    }
    if (wa) {
      const guestText = encodeURIComponent('Hi Nexatech, I have a question about getting a dropshipping store.');
      [$('#dm-guest-wa'), $('#dm-guest-wa-success')].forEach((link) => {
        if (link) link.href = 'https://wa.me/' + wa + '?text=' + guestText;
      });
    }
  } catch {}
}

function showChat(user) {
  state.me = user;
  setHidden(els.auth, true);
  setHidden(els.guest, true);
  setHidden(els.chat, false);
  if (els.input) setTimeout(() => els.input.focus(), 80);
}

async function startChat() {
  await loadMessages();
  connectStream();
  startPolling();
  markRead();
}

async function enterChat(data) {
  clearInterval(state.resendTimer);
  state.pendingEmail = '';
  if (data.token) saveToken(data.token);
  state.messages.clear();
  state.lastId = 0;
  state.lastDay = '';
  showChat(data.user);
  await startChat();
  setTab(state.tab, false);
  calls.startWatching?.();
  setupDmPush({
    role: 'user',
    button: $('#dm-push-btn'),
    banner: els.pushBanner,
    bannerText: els.pushBannerText,
    bannerBtn: els.pushBannerBtn,
    toast
  });
}

function showCodeStep(email) {
  state.pendingEmail = email;
  if (els.codeEmail) els.codeEmail.textContent = email;
  if (els.codeError) els.codeError.textContent = '';
  if (els.emailError) els.emailError.textContent = '';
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
  if (button) {
    button.disabled = true;
    button.textContent = resend ? 'Sending...' : 'Sending code...';
  }
  try {
    const data = await api('/api/dm/email', { method: 'POST', body: JSON.stringify({ email }) });
    localStorage.setItem('dm_user_email', email);
    showCodeStep(email);
    startResendCooldown(data.resend_in ?? 60);
  } catch (e) {
    if (errorEl) errorEl.textContent = e.message;
    if (e.data?.retry_after) startResendCooldown(e.data.retry_after);
  } finally {
    if (button && !(resend && state.resendUntil > Date.now())) {
      button.disabled = false;
      button.textContent = resend ? 'Resend code' : 'Email me a code';
    }
  }
}

async function submitEmail() {
  const email = String(els.emailInput?.value || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    els.emailError.textContent = 'Please enter a valid email address.';
    els.emailInput?.focus();
    return;
  }
  await requestCode(email);
}

async function submitCode() {
  const email = state.pendingEmail || String(els.emailInput?.value || '').trim().toLowerCase();
  const code = String(els.codeInput?.value || '').replace(/\D/g, '').slice(0, 6);
  if (code.length !== 6) {
    els.codeError.textContent = 'Enter the 6-digit code from your email.';
    els.codeInput?.focus();
    return;
  }
  els.codeError.textContent = '';
  els.codeSubmit.disabled = true;
  els.codeSubmit.textContent = 'Verifying...';
  try {
    const data = await api('/api/dm/email/verify', { method: 'POST', body: JSON.stringify({ email, code }) });
    await enterChat(data);
  } catch (e) {
    els.codeError.textContent = e.message;
    if (els.codeInput) {
      els.codeInput.value = '';
      els.codeInput.focus();
    }
    if (e.data?.retry_after) startResendCooldown(e.data.retry_after);
  } finally {
    els.codeSubmit.disabled = false;
    els.codeSubmit.textContent = 'Verify and open chat';
  }
}

function toDate(value) {
  if (value instanceof Date) return value;
  let text = String(value || '');
  if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.test(text)) text = text.replace(' ', 'T') + 'Z';
  const d = new Date(text);
  return isNaN(d.getTime()) ? new Date() : d;
}

function dayKey(date) {
  return date.getFullYear() + '-' + date.getMonth() + '-' + date.getDate();
}

function dayLabel(date) {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (dayKey(date) === dayKey(today)) return 'Today';
  if (dayKey(date) === dayKey(yesterday)) return 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function timeLabel(date) {
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

function money(cents) {
  return '$' + (Number(cents || 0) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function orderStatusText(status) {
  if (status === 'pending') return 'To pay';
  if (status === 'paid') return 'Paid';
  if (status === 'failed') return 'Failed';
  if (status === 'expired') return 'Expired';
  if (status === 'cancelled') return 'Cancelled';
  return status || 'Pending';
}

function orderKindText(order) {
  if (order.kind === 'dm') return 'Custom order';
  if (order.kind === 'theme') return 'Theme';
  return String(order.kind || 'Order');
}

function orderDate(value) {
  const date = toDate(value);
  if (!date.getTime()) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function orderCard(order) {
  const card = document.createElement('article');
  card.className = 'dm-order-card';
  card.dataset.orderId = String(order.id);

  const top = document.createElement('div');
  top.className = 'dm-order-card-top';
  const copy = document.createElement('div');
  const name = document.createElement('b');
  name.textContent = order.item_name || order.offer_description || orderKindText(order);
  const ref = document.createElement('small');
  ref.textContent = order.order_ref || '';
  copy.append(name, ref);
  const badge = document.createElement('span');
  badge.className = 'dm-order-status ' + (order.status || 'pending');
  badge.textContent = orderStatusText(order.status);
  top.append(copy, badge);

  const meta = document.createElement('div');
  meta.className = 'dm-order-card-meta';
  [orderKindText(order), orderDate(order.created_at), order.paid_at ? 'Paid ' + orderDate(order.paid_at) : '']
    .filter(Boolean)
    .forEach((text) => {
      const item = document.createElement('span');
      item.textContent = text;
      meta.appendChild(item);
    });

  const amount = document.createElement('div');
  amount.className = 'dm-order-card-amount';
  amount.textContent = order.amount_text || money(order.amount_cents);

  const actions = document.createElement('div');
  actions.className = 'dm-order-card-actions';

  if (order.status === 'pending') {
    const pay = document.createElement('button');
    pay.type = 'button';
    pay.className = 'dm-btn dm-btn-primary';
    pay.textContent = 'Pay now';
    pay.addEventListener('click', () => {
      const target = order.payment_url || order.checkout_url;
      if (target) openPayment(target);
    });
    actions.appendChild(pay);
  }

  if (order.status === 'paid' && order.download_url) {
    const download = document.createElement('a');
    download.className = 'dm-btn dm-btn-ghost';
    download.href = order.download_url;
    download.textContent = 'Download';
    download.setAttribute('download', '');
    actions.appendChild(download);
  }

  const chat = document.createElement('button');
  chat.type = 'button';
  chat.className = 'dm-btn dm-btn-ghost';
  chat.textContent = 'Open chat';
  chat.addEventListener('click', () => {
    setTab('chat');
    if (order.offer_id) focusMessage(order.offer_id, true);
  });
  actions.appendChild(chat);

  card.append(top, meta, amount, actions);
  return card;
}

function renderOrders() {
  if (!els.ordersList) return;
  els.ordersList.replaceChildren();
  const rows = state.orders;
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'dm-orders-empty';
    empty.textContent = state.orderFilter
      ? 'No orders match this filter.'
      : 'No orders yet. Custom offers and checkout links will appear here.';
    els.ordersList.appendChild(empty);
  } else {
    rows.forEach((order) => els.ordersList.appendChild(orderCard(order)));
  }
  const pending = rows.filter((order) => order.status === 'pending').length;
  if (els.ordersBadge) {
    els.ordersBadge.classList.toggle('dm-hidden', pending < 1);
    els.ordersBadge.textContent = pending > 9 ? '9+' : String(pending);
  }
  if (els.ordersSub) {
    els.ordersSub.textContent = rows.length
      ? `${rows.length} order${rows.length === 1 ? '' : 's'}${pending ? ` · ${pending} awaiting payment` : ''}`
      : 'Payments, downloads and custom offers';
  }
}

async function loadOrders(silent) {
  if (!state.me || state.ordersLoading) return;
  state.ordersLoading = true;
  if (els.ordersRefresh) els.ordersRefresh.disabled = true;
  try {
    const query = state.orderFilter ? '&status=' + encodeURIComponent(state.orderFilter) : '';
    const data = await api('/api/dm/orders?limit=100' + query);
    state.orders = Array.isArray(data.orders) ? data.orders : [];
    state.ordersLoaded = true;
    renderOrders();
  } catch (e) {
    if (e.status === 401) showAuth('Your session expired - please log in again.');
    else if (!silent) toast(e.message);
  } finally {
    state.ordersLoading = false;
    if (els.ordersRefresh) els.ordersRefresh.disabled = false;
  }
}

function setTab(tab, persist = true) {
  const next = tab === 'orders' ? 'orders' : 'chat';
  state.tab = next;
  if (persist) {
    try { sessionStorage.setItem('dm_tab', next); } catch {}
  }
  $$('[data-dm-tab]', els.tabbar || document).forEach((button) => {
    const on = button.dataset.dmTab === next;
    button.classList.toggle('active', on);
    button.setAttribute('aria-current', on ? 'page' : 'false');
  });
  setHidden(els.thread, next !== 'chat');
  setHidden(els.form?.closest('.dm-composer'), next !== 'chat');
  setHidden(els.ordersView, next !== 'orders');
  if (next === 'chat') {
    updateScrollButton();
    scrollBottom(true);
  } else {
    setHidden(els.scrollBtn, true);
    loadOrders(state.ordersLoaded);
    requestAnimationFrame(() => { if (els.ordersList) els.ordersList.scrollTop = 0; });
  }
}

function focusMessage(offerId, flash) {
  const target = els.thread?.querySelector('[data-offer-id="' + String(offerId).replace(/"/g, '') + '"]');
  if (!target) return;
  target.scrollIntoView({ block: 'center', behavior: 'smooth' });
  if (flash) {
    target.classList.add('dm-flash');
    setTimeout(() => target.classList.remove('dm-flash'), 1600);
  }
}

function setupTabKeyboard(container) {
  if (!container) return;
  const buttons = $$('button', container);
  buttons.forEach((button, index) => {
    button.addEventListener('keydown', (event) => {
      let next = null;
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % buttons.length;
      else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + buttons.length) % buttons.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = buttons.length - 1;
      if (next === null) return;
      event.preventDefault();
      buttons[next].focus();
      buttons[next].click();
    });
  });
}

function offerStatus(offer) {
  if (offer.status === 'pending' && offer.expired) return 'expired';
  return offer.status || 'pending';
}

function offerStatusText(status) {
  if (status === 'accepted') return 'Accepted - pay to start';
  if (status === 'paid') return 'Paid';
  if (status === 'declined') return 'Declined';
  if (status === 'cancelled') return 'Cancelled';
  if (status === 'expired') return 'Expired';
  return 'Awaiting your response';
}

function startCall(mode, options = {}) {
  if (!state.me) {
    toast('Enter your email to start chatting first.');
    return;
  }
  calls.start(mode, options);
}

function offerElement(msg) {
  const offer = msg.offer;
  const status = offerStatus(offer);
  const extras = Array.isArray(offer.extras) ? offer.extras : [];
  const selected = new Set((offer.selected_extras || []).map(Number));

  const row = document.createElement('div');
  row.className = 'dm-row ' + (msg.sender === 'user' ? 'mine' : 'theirs');
  row.dataset.offerId = String(offer.id);

  const card = document.createElement('div');
  card.className = 'dm-offer';

  const head = document.createElement('div');
  head.className = 'dm-offer-head';
  const title = document.createElement('b');
  title.textContent = 'Custom offer';
  const badge = document.createElement('span');
  badge.className = 'dm-offer-status ' + status;
  badge.textContent = offerStatusText(status);
  head.append(title, badge);

  const body = document.createElement('div');
  body.className = 'dm-offer-body';

  const description = document.createElement('div');
  description.className = 'dm-offer-desc';
  description.textContent = offer.description || '';

  const price = document.createElement('div');
  price.className = 'dm-offer-price';
  function paintPrice() {
    const total = Number(offer.amount_cents || 0) + [...selected].reduce((sum, i) => sum + (Number(extras[i]?.price_cents) || 0), 0);
    price.textContent = money(total);
    const unit = document.createElement('small');
    unit.textContent = 'USD - one-time';
    price.appendChild(unit);
  }
  paintPrice();

  const facts = document.createElement('div');
  facts.className = 'dm-offer-facts';
  const delivery = document.createElement('span');
  delivery.className = 'dm-offer-fact';
  delivery.textContent = (offer.delivery_days || 0) + ' day delivery';
  const revisions = document.createElement('span');
  revisions.className = 'dm-offer-fact';
  revisions.textContent = offer.revisions === 'unlimited' ? 'Unlimited revisions' : (offer.revisions || '0') + ' revision' + (Number(offer.revisions) === 1 ? '' : 's');
  facts.append(delivery, revisions);
  if (offer.expires_at && status === 'pending') {
    const expires = document.createElement('span');
    expires.className = 'dm-offer-fact';
    expires.textContent = 'Expires ' + toDate(offer.expires_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    facts.appendChild(expires);
  }
  if (offer.status === 'paid' && offer.order_ref) {
    const order = document.createElement('span');
    order.className = 'dm-offer-fact';
    order.textContent = 'Order ' + offer.order_ref;
    facts.appendChild(order);
  }

  body.append(description, price, facts);

  if (extras.length) {
    const extraWrap = document.createElement('div');
    extraWrap.className = 'dm-offer-extras';
    extras.forEach((extra, index) => {
      const label = document.createElement('label');
      label.className = 'dm-offer-extra';
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = selected.has(index);
      check.disabled = status !== 'pending';
      check.addEventListener('change', () => {
        if (check.checked) selected.add(index); else selected.delete(index);
        paintPrice();
      });
      const name = document.createElement('span');
      name.textContent = extra.label;
      const amount = document.createElement('b');
      amount.textContent = (extra.price_cents ? '+' : '') + money(extra.price_cents);
      label.append(check, name, amount);
      extraWrap.appendChild(label);
    });
    body.appendChild(extraWrap);
  }

  let requirements = null;
  if (offer.requirements_requested && status === 'pending') {
    requirements = document.createElement('textarea');
    requirements.className = 'dm-offer-requirements';
    requirements.placeholder = 'Tell Nexatech what you need before you pay...';
    requirements.maxLength = 4000;
    requirements.rows = 3;
    const reqLabel = document.createElement('label');
    reqLabel.className = 'dm-offer-req-label';
    reqLabel.textContent = 'Project requirements';
    body.append(reqLabel, requirements);
  } else if (offer.requirements_text) {
    const req = document.createElement('div');
    req.className = 'dm-offer-requirements-saved';
    req.textContent = 'Your requirements: ' + offer.requirements_text;
    body.appendChild(req);
  }

  card.append(head, body);

  if (status === 'pending') {
    const actions = document.createElement('div');
    actions.className = 'dm-offer-actions';
    const accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'dm-btn dm-btn-primary';
    accept.textContent = 'Accept & pay';
    const decline = document.createElement('button');
    decline.type = 'button';
    decline.className = 'dm-btn dm-btn-ghost';
    decline.textContent = 'Decline';
    accept.addEventListener('click', async () => {
      if (offer.requirements_requested && (!requirements || requirements.value.trim().length < 2)) {
        toast('Add your requirements before accepting.');
        requirements?.focus();
        return;
      }
      accept.disabled = true;
      decline.disabled = true;
      accept.textContent = 'Accepting...';
      try {
        const data = await api('/api/dm/offers/' + encodeURIComponent(offer.id) + '/accept', {
          method: 'POST',
          body: JSON.stringify({
            selected_extras: [...selected],
            requirements_text: requirements ? requirements.value.trim() : ''
          })
        });
        if (data.checkout_url) openPayment(data.checkout_url);
      } catch (e) {
        toast(e.message);
        accept.disabled = false;
        decline.disabled = false;
        accept.textContent = 'Accept & pay';
      }
    });
    decline.addEventListener('click', async () => {
      if (!confirm('Decline this offer?')) return;
      decline.disabled = true;
      try {
        const data = await api('/api/dm/offers/' + encodeURIComponent(offer.id) + '/decline', { method: 'POST', body: '{}' });
        if (data.offer) applyOfferUpdate(data.offer);
      } catch (e) {
        toast(e.message);
        decline.disabled = false;
      }
    });
    actions.append(accept, decline);
    card.appendChild(actions);
  } else if (status === 'accepted') {
    const actions = document.createElement('div');
    actions.className = 'dm-offer-actions';
    const pay = document.createElement('button');
    pay.type = 'button';
    pay.className = 'dm-btn dm-btn-primary';
    pay.textContent = 'Complete payment';
    pay.addEventListener('click', () => openPayment('/checkout?kind=dm&item=' + encodeURIComponent(offer.checkout_ref)));
    actions.appendChild(pay);
    card.appendChild(actions);
  }

  const meta = document.createElement('div');
  meta.className = 'dm-meta';
  meta.textContent = timeLabel(toDate(msg.created_at));
  row.append(card, meta);
  return row;
}

function callElement(msg) {
  const line = document.createElement('div');
  line.className = 'dm-system dm-call-note';
  const status = msg.meta && msg.meta.status;
  if (status === 'missed') line.classList.add('dm-call-note-missed');
  line.textContent = msg.body || 'Call';
  return line;
}

function nearBottom() {
  if (!els.thread) return true;
  return els.thread.scrollHeight - els.thread.scrollTop - els.thread.clientHeight < 140;
}

function scrollBottom(force) {
  if (!els.thread) return;
  if (!force && !nearBottom()) return;
  const scroll = () => {
    els.thread.scrollTop = els.thread.scrollHeight;
    els.thread.scrollLeft = 0;
  };
  scroll();
  requestAnimationFrame(() => {
    scroll();
    requestAnimationFrame(scroll);
    updateScrollButton();
  });
  setTimeout(() => {
    scroll();
    updateScrollButton();
  }, 60);
}

function updateScrollButton() {
  if (!els.scrollBtn) return;
  const show = state.tab === 'chat' && !!state.me && !nearBottom();
  els.scrollBtn.classList.toggle('dm-hidden', !show);
}

function messageElement(msg) {
  const date = toDate(msg.created_at);
  if (msg.kind === 'system') {
    const system = document.createElement('div');
    system.className = 'dm-system';
    system.textContent = msg.body || '';
    return system;
  }
  if (msg.kind === 'offer' && msg.offer) return offerElement(msg);
  if (msg.kind === 'call') return callElement(msg);
  const row = document.createElement('div');
  row.className = 'dm-row ' + (msg.sender === 'user' ? 'mine' : 'theirs');
  row.dataset.msgId = String(msg.id);
  const bubble = document.createElement('div');
  bubble.className = 'dm-bubble';
  if (msg.kind === 'image' || msg.kind === 'video' || msg.kind === 'document') {
    const node = attachmentNode(msg, toast);
    if (node) {
      bubble.classList.add('dm-bubble-attachment');
      bubble.appendChild(node);
      if (msg.body) {
        const caption = document.createElement('div');
        caption.className = 'dm-caption';
        caption.textContent = msg.body;
        bubble.appendChild(caption);
      }
    } else {
      bubble.textContent = msg.body || 'Attachment unavailable';
    }
  } else if (msg.kind === 'location') {
    const node = locationNode(msg, toast);
    if (node) {
      bubble.classList.add('dm-bubble-location');
      bubble.appendChild(node);
    } else {
      bubble.textContent = msg.body || 'Location unavailable';
    }
  } else {
    bubble.textContent = msg.body || '';
  }
  row.appendChild(bubble);

  const meta = document.createElement('div');
  meta.className = 'dm-meta';
  const time = document.createElement('span');
  time.textContent = timeLabel(date);
  meta.appendChild(time);
  if (msg.sender === 'user') {
    const ticks = document.createElement('span');
    ticks.className = 'dm-ticks' + (msg.read_at ? ' seen' : '');
    ticks.textContent = msg.read_at ? '✓✓' : '✓';
    ticks.title = msg.read_at ? 'Read' : 'Sent';
    meta.appendChild(ticks);
  }
  row.appendChild(meta);
  return row;
}

function markOwnMessagesSeen() {
  let changed = false;
  state.messages.forEach((msg) => {
    if (msg.sender === 'user' && !msg.read_at) {
      msg.read_at = new Date().toISOString();
      changed = true;
    }
  });
  if (!changed) return;
  els.thread?.querySelectorAll('.dm-row.mine[data-msg-id]').forEach((row) => {
    const ticks = row.querySelector('.dm-ticks');
    if (ticks) {
      ticks.textContent = '✓✓';
      ticks.title = 'Read';
      ticks.classList.add('seen');
    }
  });
}

function addMessage(msg, forceScroll) {
  if (!msg || !msg.id || state.messages.has(msg.id)) return;
  state.messages.set(msg.id, msg);
  if (msg.id > state.lastId) state.lastId = msg.id;
  if (els.empty) els.empty.classList.add('dm-hidden');

  const date = toDate(msg.created_at);
  const key = dayKey(date);
  const shouldStick = nearBottom();
  if (key !== state.lastDay) {
    state.lastDay = key;
    const sep = document.createElement('div');
    sep.className = 'dm-day';
    sep.textContent = dayLabel(date);
    els.thread.appendChild(sep);
  }
  els.thread.appendChild(messageElement(msg));

  if (forceScroll || shouldStick || msg.sender === 'user') scrollBottom(true);
  else requestAnimationFrame(updateScrollButton);
  if (msg.sender === 'owner' && document.visibilityState === 'visible') markRead();
}

function renderAll(rows) {
  els.thread.replaceChildren();
  if (els.empty) els.thread.appendChild(els.empty);
  state.messages.clear();
  state.lastId = 0;
  state.lastDay = '';
  rows.forEach((msg) => addMessage(msg, false));
  if (els.empty) els.empty.classList.toggle('dm-hidden', rows.length > 0);
  scrollBottom(true);
}

function applyOfferUpdate(offer) {
  applyOfferUpdates([offer]);
}

function applyOfferUpdates(offers) {
  if (!Array.isArray(offers) || !offers.length) return;
  const byId = new Map(offers.filter((o) => o && o.id).map((o) => [Number(o.id), o]));
  if (!byId.size) return;
  let changed = false;
  state.messages.forEach((msg) => {
    const oid = msg.offer && Number(msg.offer.id);
    if (oid && byId.has(oid)) {
      msg.offer = byId.get(oid);
      changed = true;
    }
  });
  if (changed) renderAll([...state.messages.values()]);
}

async function loadMessages() {
  const data = await api('/api/dm/messages');
  state.conversation = data.conversation || null;
  renderAll(Array.isArray(data.messages) ? data.messages : []);
  applyOfferUpdates(data.offers);
}

async function reloadCurrent() {
  if (!state.me) return;
  const button = els.reloadBtn;
  if (button) button.disabled = true;
  try {
    if (state.tab === 'orders') {
      state.ordersLoaded = false;
      await loadOrders(false);
      toast('Orders reloaded.');
    } else {
      await loadMessages();
      scrollBottom(true);
      markRead();
      toast('Chat reloaded.');
    }
  } catch (e) {
    if (e.status === 401) showAuth('Your session expired - please log in again.');
    else toast(e.message);
  } finally {
    if (button) button.disabled = false;
  }
}

async function poll() {
  if (!state.me) return;
  try {
    const data = await api('/api/dm/messages?after=' + state.lastId);
    applyOfferUpdates(data.offers);
    (data.messages || []).forEach((msg) => addMessage(msg));
    setOnline(true);
  } catch (e) {
    if (e.status === 401) {
      disconnectStream();
      showAuth('Your session expired - please log in again.');
    } else {
      setOnline(false);
    }
  }
}

function startPolling() {
  clearInterval(state.pollTimer);
  state.pollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') poll();
  }, 15000);
}

function setOnline(ok) {
  if (!els.connection || !els.connectionText) return;
  els.connection.classList.toggle('offline', !ok);
  els.connectionText.textContent = ok ? 'Connected' : 'Reconnecting...';
}

function connectStream() {
  disconnectStream();
  if (typeof EventSource === 'undefined') return;
  try {
    const token = savedToken();
    const es = new EventSource('/api/dm/stream' + (token ? '?token=' + encodeURIComponent(token) : ''));
    state.stream = es;
    es.addEventListener('ready', () => setOnline(true));
    es.addEventListener('message', (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data && data.message) {
          addMessage(data.message);
          if (data.message.sender === 'owner') {
            window.electronAPI?.notify?.({
              title: 'New message from Nexatech',
              body: data.message.body || 'You have a new message.',
              url: '/messages'
            });
          }
        }
        setOnline(true);
      } catch {}
    });
    es.addEventListener('offer', (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data && data.offer) applyOfferUpdate(data.offer);
        setOnline(true);
      } catch {}
    });
    es.addEventListener('read', () => {
      markOwnMessagesSeen();
      setOnline(true);
    });
    es.addEventListener('deleted', () => {
      clearToken();
      try { localStorage.removeItem('dm_user_email'); } catch {}
      try { if (calls.isActive()) calls.hangup(); } catch {}
      closePayment();
      showAuth('This conversation was closed by Nexatech. Start a new chat whenever you need help.');
    });
    ['call_ring', 'call_answered', 'call_declined', 'call_missed', 'call_ended', 'call_signal'].forEach((name) => {
      es.addEventListener(name, (event) => {
        try { calls.onEvent(name, JSON.parse(event.data)); } catch {}
        if (name === 'call_missed' || name === 'call_ended' || name === 'call_declined') {
          setTimeout(() => { if (state.me) poll(); }, 700);
        }
      });
    });
    es.onerror = () => setOnline(false);
  } catch {}
}

function disconnectStream() {
  if (state.stream) {
    try { state.stream.close(); } catch {}
    state.stream = null;
  }
}

function markRead() {
  clearTimeout(state.readTimer);
  state.readTimer = setTimeout(async () => {
    try { await api('/api/dm/messages/read', { method: 'POST', body: '{}' }); } catch {}
  }, 700);
}

async function sendMessage() {
  const body = els.input.value.trim();
  if (!body || state.sending) return;
  state.sending = true;
  els.send.disabled = true;
  try {
    const data = await api('/api/dm/messages', { method: 'POST', body: JSON.stringify({ body }) });
    els.input.value = '';
    autoGrow();
    if (data.message) addMessage(data.message, true);
    markRead();
  } catch (e) {
    if (e.status === 401) {
      showAuth('Your session expired - please log in again.');
    } else {
      toast(e.message);
    }
  } finally {
    state.sending = false;
    els.send.disabled = false;
    els.input.focus();
  }
}

function newClientId() {
  try {
    if (crypto.randomUUID) return crypto.randomUUID();
  } catch {}
  return Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function closeAttachMenu() {
  if (!els.attachMenu) return;
  els.attachMenu.classList.add('dm-hidden');
  els.attachBtn?.setAttribute('aria-expanded', 'false');
}

function toggleAttachMenu() {
  if (!els.attachMenu) return;
  const open = els.attachMenu.classList.contains('dm-hidden');
  els.attachMenu.classList.toggle('dm-hidden', !open);
  els.attachBtn?.setAttribute('aria-expanded', open ? 'true' : 'false');
}

async function sendAttachmentFile(file) {
  if (!file || state.sending) return;
  closeAttachMenu();
  state.sending = true;
  els.send.disabled = true;
  if (els.attachBtn) els.attachBtn.disabled = true;
  const caption = els.input.value.trim();
  toast('Uploading ' + (file.name || 'file') + '...');
  try {
    const data = await uploadDmAttachment({
      url: '/api/dm/attachments',
      file,
      token: savedToken(),
      caption,
      clientId: newClientId()
    });
    if (data.message) {
      els.input.value = '';
      autoGrow();
      addMessage(data.message, true);
      markRead();
      toast('Attachment sent');
    }
  } catch (e) {
    if (e.status === 401) showAuth('Your session expired - please log in again.');
    else toast(e.message || 'Could not send that attachment.');
  } finally {
    state.sending = false;
    els.send.disabled = false;
    if (els.attachBtn) els.attachBtn.disabled = false;
    if (els.mediaInput) els.mediaInput.value = '';
    if (els.fileInput) els.fileInput.value = '';
    els.input.focus();
  }
}

async function shareCurrentLocation() {
  if (state.sending) return;
  closeAttachMenu();
  state.sending = true;
  els.send.disabled = true;
  if (els.attachBtn) els.attachBtn.disabled = true;
  toast('Getting your location...');
  try {
    const data = await shareDmLocation({
      url: '/api/dm/location',
      token: savedToken(),
      clientId: newClientId()
    });
    if (data.message) {
      addMessage(data.message, true);
      markRead();
      toast('Location shared');
    }
  } catch (e) {
    if (e.status === 401) showAuth('Your session expired - please log in again.');
    else toast(e.message || 'Could not share your location.');
  } finally {
    state.sending = false;
    els.send.disabled = false;
    if (els.attachBtn) els.attachBtn.disabled = false;
    els.input.focus();
  }
}

function autoGrow() {
  if (!els.input) return;
  els.input.style.height = 'auto';
  els.input.style.height = Math.min(els.input.scrollHeight, 132) + 'px';
}

let viewportBaseline = 0;

function keyboardOpen() {
  if (document.activeElement !== els.input) return false;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches || document.documentElement.classList.contains('native-app');
  if (!coarse) return false;
  const vv = window.visualViewport;
  const height = Math.round((vv ? vv.height : window.innerHeight) || window.innerHeight || 0);
  return viewportBaseline > 0 && height > 0 && viewportBaseline - height > 120;
}

function syncKeyboardState() {
  document.body.classList.toggle('dm-keyboard-open', keyboardOpen());
}

function syncViewport() {
  const vv = window.visualViewport;
  const height = Math.round((vv ? vv.height : window.innerHeight) || window.innerHeight || document.documentElement.clientHeight || 0);
  const top = Math.round((vv ? vv.offsetTop : 0) || 0);
  if (height > 0) {
    if (!viewportBaseline || height > viewportBaseline || document.activeElement !== els.input) viewportBaseline = height;
    document.documentElement.style.setProperty('--dm-vh', height + 'px');
  }
  document.documentElement.style.setProperty('--dm-vv-top', top + 'px');
  syncKeyboardState();
}
function scheduleViewportSync() {
  requestAnimationFrame(syncViewport);
}
function resetViewportBaseline() {
  viewportBaseline = 0;
  setTimeout(syncViewport, 320);
}

function bind() {
  setupTheme(els.themeBtn);
  els.guestForm?.addEventListener('submit', (e) => { e.preventDefault(); submitGuest(); });
  els.guestAgain?.addEventListener('click', resetGuestForm);
  els.guestBody?.addEventListener('input', () => { if (els.guestError) els.guestError.textContent = ''; });
  els.guestName?.addEventListener('input', () => { if (els.guestError) els.guestError.textContent = ''; });
  setupQuickReplies(els.quickReplies, els.input);
  setupTabKeyboard(els.tabbar);
  $$('[data-dm-tab]', els.tabbar || document).forEach((button) => {
    button.addEventListener('click', () => setTab(button.dataset.dmTab));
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

  $('#dm-call-btn')?.addEventListener('click', () => startCall('voice'));
  $('#dm-video-btn')?.addEventListener('click', () => startCall('video'));
  $('#dm-share-btn')?.addEventListener('click', () => startCall('video', { share: true }));
  els.visitSite?.addEventListener('click', () => openMessagesInBrowser(toast));
  els.attachBtn?.addEventListener('click', (event) => {
    event.stopPropagation();
    toggleAttachMenu();
  });
  els.attachMenu?.querySelectorAll('[data-attach]').forEach((button) => {
    button.addEventListener('click', () => {
      const kind = button.dataset.attach;
      closeAttachMenu();
      if (kind === 'location') shareCurrentLocation();
      else if (kind === 'media') els.mediaInput?.click();
      else els.fileInput?.click();
    });
  });
  els.mediaInput?.addEventListener('change', () => {
    const file = els.mediaInput.files?.[0];
    if (file) sendAttachmentFile(file);
  });
  els.fileInput?.addEventListener('change', () => {
    const file = els.fileInput.files?.[0];
    if (file) sendAttachmentFile(file);
  });
  document.addEventListener('click', (event) => {
    if (!els.attachMenu || els.attachMenu.classList.contains('dm-hidden')) return;
    if (!event.target.closest('.dm-attach-wrap')) closeAttachMenu();
  });

  els.ordersRefresh?.addEventListener('click', async () => {
    state.ordersLoaded = false;
    await loadOrders(false);
  });

  $$('button', els.ordersFilters || document).forEach((button) => {
    button.addEventListener('click', () => {
      state.orderFilter = button.dataset.status || '';
      $$('button', els.ordersFilters).forEach((item) => {
        const on = item === button;
        item.classList.toggle('active', on);
        item.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      state.ordersLoaded = false;
      loadOrders(false);
    });
  });

  els.scrollBtn?.addEventListener('click', () => scrollBottom(true));
  els.thread?.addEventListener('scroll', updateScrollButton, { passive: true });
  els.reloadBtn?.addEventListener('click', reloadCurrent);
  let pullStartY = 0;
  let pullAtTop = false;
  let pulling = false;
  els.thread?.addEventListener('touchstart', (e) => {
    pullStartY = e.touches?.[0]?.clientY || 0;
    pullAtTop = els.thread.scrollTop <= 0;
    pulling = false;
  }, { passive: true });
  els.thread?.addEventListener('touchmove', (e) => {
    if (!pullAtTop || els.thread.scrollTop > 0) return;
    const dy = (e.touches?.[0]?.clientY || 0) - pullStartY;
    if (dy > 28) pulling = true;
  }, { passive: true });
  els.thread?.addEventListener('touchend', () => {
    if (pulling && els.thread.scrollTop <= 0) reloadCurrent();
    pulling = false;
    pullAtTop = false;
  }, { passive: true });

  window.addEventListener('dm:native-push', () => {
    if (!state.me) return;
    poll();
    if (state.tab === 'orders') loadOrders(true);
  });

  window.addEventListener('dm:native-push-open', () => {
    if (state.me) poll();
  });

  els.form?.addEventListener('submit', (e) => { e.preventDefault(); sendMessage(); });
  els.input?.addEventListener('focus', () => {
    syncViewport();
    syncKeyboardState();
    setTimeout(() => els.input?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 120);
    setTimeout(syncViewport, 320);
  });
  els.input?.addEventListener('blur', () => {
    document.body.classList.remove('dm-keyboard-open');
    syncViewport();
  });
  els.input?.addEventListener('input', autoGrow);
  els.input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendMessage();
    }
  });

  els.logout?.addEventListener('click', async () => {
    els.logout.disabled = true;
    try { await api('/api/dm/logout', { method: 'POST', body: '{}' }); } catch {}
    await clearDmPush('user');
    clearInterval(state.resendTimer);
    state.pendingEmail = '';
    clearToken();
    try { sessionStorage.removeItem('dm_tab'); } catch {}
    try { localStorage.removeItem('dm_user_email'); } catch {}
    calls.stopWatching?.();
    closePayment();
    disconnectStream();
    clearInterval(state.pollTimer);
    location.replace('/messages');
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.me) {
      poll();
      markRead();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (payOverlay) {
        e.preventDefault();
        closePayment();
      }
      closeAttachMenu();
    }
  });

  window.addEventListener('pagehide', (e) => { if (e.persisted) return; calls.destroy(); closePayment(); disconnectStream(); });
}

async function boot() {
  bind();
  loadBrand();
  const savedGuestName = localStorage.getItem('dm_guest_name') || '';
  if (els.guestName && savedGuestName) els.guestName.value = savedGuestName;
  const savedEmail = localStorage.getItem('dm_user_email') || '';
  if (els.emailInput && savedEmail) els.emailInput.value = savedEmail;
  try {
    const data = await api('/api/dm/me');
    await enterChat(data);
    return;
  } catch (e) {
    showAuth();
    if (e.status && e.status !== 401) toast(e.message);
  }
}

boot();
syncViewport();
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', scheduleViewportSync);
  window.visualViewport.addEventListener('scroll', scheduleViewportSync);
}
window.addEventListener('resize', scheduleViewportSync);
window.addEventListener('orientationchange', resetViewportBaseline);
