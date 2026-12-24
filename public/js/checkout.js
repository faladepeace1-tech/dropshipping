import { sendTrustpilotServiceInvitation } from './trustpilot-invite.js?v=2';

// ============================================================
// Nexatech Checkout - plans + themes, Flutterwave HOSTED payment.
// Everything happens via the secure Flutterwave frame (card, bank
// transfer, USSD, wallets). No inline card handling on this page.
// ============================================================
const $ = s => document.querySelector(s);
let ITEM = null, ORDER_REF = '', BUYER_EMAIL = '', BUYER_NAME = '', OTP_MODE = 'otp', POLL_N = 0, POLL_TIMER = null, WA_NUM = '447411200927';
const VIEWS = ['co-loading', 'co-form-view', 'co-card-view', 'co-otp-view', 'co-redirect-view', 'co-pending-view', 'co-success-view', 'co-error-view'];
const EMBED = new URLSearchParams(location.search).get('embed') === '1';
if (EMBED) document.body.classList.add('co-embed');

function show(id){
  VIEWS.forEach(v => $('#' + v)?.classList.toggle('hidden', v !== id));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
function waLink(msg){ return 'https://wa.me/' + String(WA_NUM).replace(/\D/g, '') + '?text=' + encodeURIComponent(msg || ''); }
// Accepts phone/WhatsApp numbers from ALL countries (E.164: max 15 digits).
function isValidPhone(v){
  const s = String(v || '').trim();
  if(!/^[+\d][\d\s\-()./]{5,30}$/.test(s)) return false;
  const d = s.replace(/\D/g, '').replace(/^00/, '');
  return d.length >= 7 && d.length <= 15;
}
// Safe JSON reader: if the server returns HTML (proxy error page), throw a
// human message instead of "Unexpected token '<'...".
async function readJson(res, label){
  const text = await res.text();
  try{ return JSON.parse(text); }
  catch{
    const where = label ? ' while loading ' + label : '';
    if(!res.ok && res.status === 404) throw new Error('Checkout API not found (HTTP 404)' + where + '. The server is running old code - restart it (or wait for redeploy) and refresh.');
    throw new Error('Server returned an unexpected response' + where + ' (HTTP ' + res.status + '). It may still be updating - wait a minute and refresh.');
  }
}
function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }
// API fetch with 45s timeout + one retry on gateway hiccups.
async function apiFetch(url, options, label){
  options = options || {};
  async function once(timeoutMs){
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try{ return await fetch(url, { ...options, signal: ctl.signal }); }
    finally{ clearTimeout(t); }
  }
  let res;
  try{
    res = await once(45000);
  }catch(e){
    if(e && e.name === 'AbortError') throw new Error('The server took too long' + (label ? ' while loading ' + label : '') + ' (45s). It may be waking up - please refresh and try again.');
    await sleep(4000);
    try{ res = await once(45000); }
    catch(e2){
      if(e2 && e2.name === 'AbortError') throw new Error('The server took too long' + (label ? ' while loading ' + label : '') + ' (45s). Please refresh and try again.');
      throw new Error('Could not reach the server' + (label ? ' while loading ' + label : '') + '. Check your connection and refresh.');
    }
  }
  if(res && !res.ok && [502, 503, 504].includes(res.status)){
    await sleep(4000);
    try{ res = await once(45000); }catch{}
  }
  return res;
}
function postJson(url, body, label){
  return apiFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }, label);
}
// Buyer currency: shared override with the homepage (nx_currency), else ?cc=
// test hook, else IP lookup, else browser locale, else USD. Server re-prices
// authoritatively - this only decides what we ASK for.
let BUY_CUR = 'USD';
const BUY_FX_COUNTRY = {NG:'NGN',US:'USD',GB:'GBP',UK:'GBP',GH:'GHS',KE:'KES',ZA:'ZAR',UG:'UGX',TZ:'TZS',RW:'RWF',CM:'XAF',CF:'XAF',TD:'XAF',CG:'XAF',GA:'XAF',GQ:'XAF',SN:'XOF',CI:'XOF',BF:'XOF',ML:'XOF',NE:'XOF',GW:'XOF',TG:'XOF',BJ:'XOF',MW:'MWK',EG:'EGP',SL:'SLE',ZM:'ZMW',CA:'CAD',IN:'INR',ET:'ETB',GN:'GNF',AU:'AUD',BR:'BRL',CO:'COP',MX:'MXN',PE:'PEN',SG:'SGD',AE:'AED',SA:'SAR',JP:'JPY',DE:'EUR',FR:'EUR',IT:'EUR',ES:'EUR',NL:'EUR',BE:'EUR',AT:'EUR',IE:'EUR',PT:'EUR',FI:'EUR',GR:'EUR',SK:'EUR',SI:'EUR',EE:'EUR',LV:'EUR',LT:'EUR',HR:'EUR',CY:'EUR',MT:'EUR',LU:'EUR'};
async function geoCountryFast(){
  try{
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 1500);
    const r = await fetch('https://ipwho.is/', { signal: ctl.signal });
    clearTimeout(t);
    const j = await r.json();
    if(j && j.success !== false && j.country_code) return String(j.country_code).toUpperCase();
  }catch{}
  return '';
}
async function buyCurrency(){
  // Rates + geo lookup run concurrently (was: rates, then up-to-4s geo stall).
  const ratesP = fetch('/api/fx/rates').then(r => r.json()).catch(() => null);
  const qs = new URLSearchParams(location.search);
  const hintCur = (qs.get('currency') || '').toUpperCase();
  const hintCc = (qs.get('cc') || '').toUpperCase();
  let cached = '';
  try{ cached = String(localStorage.getItem('nx_currency') || '').toUpperCase(); }catch{}
  const geoP = (!hintCur && !cached && !hintCc) ? geoCountryFast() : Promise.resolve('');
  const j = await ratesP;
  const supported = (j && Array.isArray(j.currencies)) ? j.currencies : ['USD'];
  const ok = c => c && supported && supported.includes(c);
  // Explicit ?currency= from homepage links wins (same visit, same currency
  // the buyer just saw) and syncs the stored override.
  if(hintCur && ok(hintCur)){
    try{ localStorage.setItem('nx_currency', hintCur); }catch{}
    BUY_CUR = hintCur; return BUY_CUR;
  }
  if(cached && ok(cached)){ BUY_CUR = cached; return BUY_CUR; }
  if(hintCc && ok(hintCc)){ BUY_CUR = hintCc; return BUY_CUR; }
  const cc = await geoP;
  if(cc){ const c = BUY_FX_COUNTRY[cc]; if(ok(c)){ BUY_CUR = c; return BUY_CUR; } }
  try{
    const m = String(navigator.language || '').match(/[-_]([A-Za-z]{2})$/);
    if(m){ const c = BUY_FX_COUNTRY[m[1].toUpperCase()]; if(ok(c)){ BUY_CUR = c; return BUY_CUR; } }
  }catch{}
  BUY_CUR = 'USD'; return BUY_CUR;
}
function setWaFallbacks(){
  $('#co-error-wa').href = waLink('Hi Nexatech! I need help with my checkout.');
}
async function loadSiteMeta(){
  try{
    const r = await fetch('/api/content');
    const j = await readJson(r, 'site info');
    if(j.content && j.content.whatsapp_number) WA_NUM = j.content.whatsapp_number;
  }catch{}
  setWaFallbacks();
}
function showError(msg){
  $('#co-error-msg').textContent = msg || 'Could not load this checkout.';
  show('co-error-view');
}
function kindLabel(k){
  if(k === 'theme') return 'Theme - Instant Download';
  if(k === 'offer') return 'Custom Offer';
  if(k === 'dm') return 'Custom Offer - From Messages';
  if(k === 'plan_milestone') return 'Project Payment';
  return 'Launch Package';
}
function applyPrefill(item){
  const prefill = item && item.prefill;
  if(!prefill) return;
  const pairs = [['#co-name', prefill.name], ['#co-email', prefill.email]];
  pairs.forEach(([selector, value]) => {
    const el = $(selector);
    if(el && !el.value) el.value = String(value || '');
  });
}
function renderSchedule(item){
  const rows = Array.isArray(item && item.schedule) ? item.schedule : [];
  [$('#co-schedule'), $('#co-card-schedule')].filter(Boolean).forEach(box => {
    box.textContent = '';
    if(!rows.length){ box.classList.add('hidden'); return; }
    const h = document.createElement('h4');
    h.textContent = 'Payment schedule';
    box.appendChild(h);
    rows.forEach((m, i) => {
      const row = document.createElement('div');
      row.className = 'co-schedule-row' + (i === 0 ? ' is-today' : '');
      const left = document.createElement('div');
      const lab = document.createElement('span');
      lab.className = 'co-sch-label';
      lab.textContent = (m.label || m.key || 'Milestone') + ' · ' + (Number(m.percent) || 0) + '%';
      left.appendChild(lab);
      const meta = document.createElement('span');
      meta.className = 'co-sch-meta';
      meta.textContent = i === 0 ? ('Due today' + (m.due_text ? ' — ' + m.due_text : '')) : (m.due_text || '');
      left.appendChild(meta);
      const amt = document.createElement('span');
      amt.className = 'co-sch-amt';
      amt.textContent = m.amount_text || '';
      row.appendChild(left); row.appendChild(amt);
      box.appendChild(row);
    });
    if(item.plan_total_text){
      const total = document.createElement('div');
      total.className = 'co-note';
      total.style.marginTop = '8px';
      total.textContent = 'Plan total: ' + item.plan_total_text + ' · Schedule amounts are in USD.';
      box.appendChild(total);
    }
    box.classList.remove('hidden');
  });
}
function fillSummary(){
  const isDeposit = ITEM.kind === 'plan' && !!ITEM.plan_key;
  const isMilestone = ITEM.kind === 'plan_milestone';
  $('#co-item-kind').textContent = isDeposit ? 'Launch Package · ' + (ITEM.deposit_percent || '') + '% Deposit' : kindLabel(ITEM.kind);
  $('#co-item-name').textContent = ITEM.name || '';
  $('#co-item-desc').textContent = ITEM.description || '';
  $('#co-item-price').textContent = ITEM.price_text || '';
  const tl = $('#co-total-label');
  if(tl) tl.textContent = isDeposit ? 'Due today' : isMilestone ? 'Amount due' : 'Total';
  const cn = $('#co-cur-note');
  if(cn){
    if(isDeposit){
      cn.textContent = 'Pay ' + (ITEM.price_text || '') + ' today (' + (ITEM.deposit_percent || 0) + '% deposit). Remaining milestones are below and in your Client Workspace.'
        + (ITEM.currency && ITEM.currency !== 'USD' ? ' You will be charged in ' + ITEM.currency + '; schedule totals are in USD.' : '');
    } else if(isMilestone){
      cn.textContent = 'Applied to your project balance once payment is confirmed. Charged in ' + (ITEM.currency || 'USD') + '.';
    } else {
      cn.textContent = 'One-time payment. No subscription.' + (ITEM.currency && ITEM.currency !== 'USD' ? ' You will be charged in ' + ITEM.currency + '.' : '');
    }
  }
  renderSchedule(ITEM);
  const img = $('#co-item-img');
  if(ITEM.preview_url){ img.src = ITEM.preview_url; img.alt = ITEM.name || ''; img.classList.remove('hidden'); }
  else img.classList.add('hidden');
  $('#co-title').textContent = isMilestone
    ? 'Pay for ' + (ITEM.name || 'Your Project')
    : ITEM.kind === 'theme' ? 'Get the "' + ITEM.name + '" Theme'
      : ITEM.kind === 'offer' ? 'Order: ' + ITEM.name
        : ITEM.kind === 'dm' ? 'Pay for your custom order'
          : isDeposit ? 'Start your ' + (ITEM.plan_name || ITEM.name) + ' today'
            : 'Get the ' + ITEM.name;
  const sub = document.getElementById('co-subtitle');
  if(sub){
    sub.textContent = isDeposit
      ? 'Pay your deposit securely today. Your remaining balance is split into milestones you can track in your Client Workspace.'
      : isMilestone
        ? 'Complete this milestone payment securely. Your Workspace balance updates as soon as payment is confirmed.'
        : 'Pay securely - card, bank transfer, USSD and wallets. You get instant access the moment payment confirms.';
  }
}
function validate(){
  let ok = true;
  const name = $('#co-name'), email = $('#co-email');
  const mark = (el, valid) => { el.closest('.field')?.classList.toggle('invalid', !valid); if(!valid) ok = false; };
  mark(name, name.value.trim().length >= 2);
  mark(email, /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim()));
  return ok;
}
// ---- Step 1: create the order, then show the inline card form ----
async function createOrder(){
  if(ITEM && ITEM.precreated_order_ref){
    ORDER_REF = ITEM.precreated_order_ref;
    BUYER_EMAIL = (ITEM.prefill && ITEM.prefill.email) || BUYER_EMAIL;
    BUYER_NAME = (ITEM.prefill && ITEM.prefill.name) || BUYER_NAME;
    showCardView();
    return;
  }
  const msg = $('#co-form-msg');
  msg.textContent = '';
  if(!validate()) return;
  const btn = $('#co-pay-btn');
  btn.disabled = true; btn.textContent = 'Creating your order…';
  try{
const res = await postJson('/api/checkout/create', {
      kind: ITEM.kind, ref: ITEM.ref, currency: BUY_CUR,
      name: $('#co-name').value.trim(),
      email: $('#co-email').value.trim()
    }, 'order');
    const j = await readJson(res, 'order');
    if(!res.ok) throw new Error(j.error || 'Could not create order.');
    ORDER_REF = j.order_ref;
    BUYER_EMAIL = $('#co-email').value.trim();
    BUYER_NAME = $('#co-name').value.trim();
    if(j.free){
      await finishPaid();
      return;
    }
    if(j.inline){
      showCardView();
    } else if(j.payment_url){
      $('#co-redirect-ref').textContent = ORDER_REF;
      $('#co-pay-link').href = j.payment_url;
      show('co-redirect-view');
      startPolling();
    } else {
      showError((j.message || 'Payment gateway not connected yet.') + ' Your order ' + ORDER_REF + ' is saved - tap below and we will complete it with you.');
      $('#co-error-wa').href = waLink((ITEM.wa_text || ('Hi Nexatech! I just created order ' + ORDER_REF + ' (' + ITEM.name + ' ' + ITEM.price_text + '). How do I pay?')) + ' [Order ' + ORDER_REF + ']');
    }
  }catch(e){
    msg.textContent = e.message || 'Something went wrong. Please try again.';
  }finally{
    btn.disabled = false; btn.textContent = 'Continue to Payment →';
  }
}
// ---- Step 2: hosted Flutterwave frame (only payment method) ----
// Guarded against double-taps (common on mobile): concurrent taps collapse
// into a single payment-link request for the same order.
let PAY_LOADING = false;
// Exact-fit: desktop sizes the frame to the viewport; mobile fits a screen
// slice with scrolling inside the frame, so there is never a tall white gap.
// Cross-origin iframes can't be measured, but Flutterwave resize messages are
// honoured when they arrive.
const MOBILE_MAX = 640;
function fitPayFrame(){
  const wrap = $('#co-frame-wrap'), frame = $('#co-frame');
  if(!wrap || !frame) return;
  if($('#co-pane-wallets')?.classList.contains('hidden')) return;
  if(window.innerWidth <= 860){
    const vh = Math.max(window.innerHeight || 0, document.documentElement?.clientHeight || 0, 520);
    wrap.style.height = Math.round(Math.min(MOBILE_MAX, Math.max(380, vh * 0.68))) + 'px';
    frame.style.height = '100%';
    frame.setAttribute('scrolling', 'auto');
    return;
  }
  frame.setAttribute('scrolling', 'auto');
  frame.style.height = '';
  const vh = Math.max(window.innerHeight || 0, document.documentElement?.clientHeight || 0, 560);
  const top = wrap.getBoundingClientRect().top + window.scrollY;
  const avail = Math.max(480, vh - 48); // keep some breathing room top/bottom
  const belowTop = Math.max(480, (vh + window.scrollY - top) - 24);
  const h = Math.min(920, Math.max(560, Math.min(avail, belowTop, vh * 0.85)));
  wrap.style.height = Math.round(h) + 'px';
}
window.addEventListener('resize', () => { try{ fitPayFrame(); }catch{} });
window.addEventListener('orientationchange', () => setTimeout(fitPayFrame, 250));
window.addEventListener('message', (e) => {
  try{
    if(!/(^|\.)flutterwave\.com$/.test(new URL(e.origin).hostname)) return;
    const d = e.data || {};
    const h = Number(d.height || d.frameHeight || d.h);
    if(h >= 400 && h <= 2200){
      const wrap = $('#co-frame-wrap'), frame = $('#co-frame');
      if(window.innerWidth <= 860){
        // Mobile: cap the height to the screen; content scrolls inside.
        if(wrap) wrap.style.height = Math.min(MOBILE_MAX, Math.max(360, h)) + 'px';
        if(frame) frame.style.height = '100%';
      } else if(wrap){
        wrap.style.height = Math.min(1200, Math.max(560, h)) + 'px';
      }
    }
  }catch{}
});
function showCardView(){
  const isDeposit = ITEM.kind === 'plan' && !!ITEM.plan_key;
  const isMilestone = ITEM.kind === 'plan_milestone';
  $('#co-card-ref').textContent = ORDER_REF;
  $('#co-card-kind').textContent = isDeposit ? 'Launch Package · ' + (ITEM.deposit_percent || 0) + '% Deposit' : kindLabel(ITEM.kind);
  $('#co-card-name').textContent = ITEM.name || '';
  $('#co-card-price').textContent = ITEM.price_text || '';
  const ctl = $('#co-card-total-label');
  if(ctl) ctl.textContent = isDeposit ? 'Due today' : isMilestone ? 'Amount due' : 'Total';
  const cn = $('#co-card-note');
  if(cn){
    cn.textContent = isDeposit
      ? 'Deposit only today. Remaining milestones are in your Client Workspace.'
      : isMilestone
        ? 'Applied to your project balance once confirmed. Charged in ' + (ITEM.currency || 'USD') + '.'
        : 'One-time payment. No subscription.' + (ITEM.currency && ITEM.currency !== 'USD' ? ' You will be charged in ' + ITEM.currency + '.' : '');
  }
  renderSchedule(ITEM);
  const charge = ITEM.price_text || '';
  const startBtn = $('#co-flw-start-btn');
  if(startBtn){ startBtn.disabled = false; startBtn.textContent = 'Pay ' + charge + ' →'; }
  const fr = $('#co-frame');
  if(fr){ fr.src = 'about:blank'; delete fr.dataset.loaded; }
  PAY_LOADING = false;
  $('#co-flw-start')?.classList.remove('hidden');
  $('#co-pane-wallets')?.classList.add('hidden');
  const fm = $('#co-frame-msg');
  if(fm) fm.textContent = '';
  show('co-card-view');
}
// Buyer confirms first - only then load the Flutterwave frame below.
function startPayNow(){
  if(PAY_LOADING) return;
  const frame = $('#co-frame');
  if(frame && frame.dataset.loaded === ORDER_REF) return; // already loaded
  PAY_LOADING = true;
  const btn = $('#co-flw-start-btn');
  if(btn){ btn.disabled = true; btn.textContent = 'Loading secure payment…'; }
  $('#co-pane-wallets')?.classList.remove('hidden');
  requestAnimationFrame(() => { fitPayFrame(); $('#co-frame-wrap')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  loadPayFrame().finally(() => { PAY_LOADING = false; });
}
// Inline card charge removed - all payments go through the hosted frame.
let LAST_CARD = null;
function validateCard(){ return true; }
async function payWithCard(){ loadPayFrame(); }
// ---- Step 3 (if bank requires): OTP / PIN ----
function showOtpView(mode, desc){
  OTP_MODE = mode;
  $('#co-otp-spinner').style.display = 'none';
  if(mode === 'pin'){
    $('#co-otp-title').textContent = 'Enter your card PIN';
    $('#co-otp-label').textContent = 'Card PIN *';
    $('#co-otp-input').value = '';
    $('#co-otp-input').placeholder = '••••';
    $('#co-otp-input').maxLength = 12;
  } else {
    $('#co-otp-title').textContent = 'Enter your OTP';
    $('#co-otp-label').textContent = 'One-time code *';
    $('#co-otp-input').value = '';
    $('#co-otp-input').placeholder = '123456';
    $('#co-otp-input').maxLength = 12;
  }
  $('#co-otp-desc').textContent = desc;
  $('#co-otp-msg').textContent = '';
  show('co-otp-view');
  setTimeout(() => { try{ $('#co-otp-input').focus(); }catch{} }, 150);
}
async function submitOtp(){
  const msg = $('#co-otp-msg'), btn = $('#co-otp-btn'), input = $('#co-otp-input');
  const val = input.value.trim();
  if(!val){ msg.textContent = OTP_MODE === 'pin' ? 'Please enter your PIN.' : 'Please enter the code.'; return; }
  msg.textContent = '';
  btn.disabled = true; btn.textContent = 'Verifying…';
  $('#co-otp-spinner').style.display = 'block';
  try{
    const path = OTP_MODE === 'pin' ? '/api/checkout/flutterwave/pin' : '/api/checkout/flutterwave/otp';
    const key = OTP_MODE === 'pin' ? 'pin' : 'otp';
    const payload = { order_ref: ORDER_REF, [key]: val };
    if(OTP_MODE === 'pin' && LAST_CARD) payload.card = LAST_CARD; // FLW takes PIN with the charge
    const res = await postJson(path, payload, 'verification');
    const j = await readJson(res, 'verification');
    if(!res.ok) throw new Error(j.error || 'Verification failed.');
    if(j.status === 'success'){
      await finishPaid();
    } else if(j.status === 'send_otp'){
      showOtpView('otp', j.message || 'Enter the code your bank sent.');
    } else {
      throw new Error(j.message || 'Verification failed. Please try again.');
    }
  }catch(e){
    msg.textContent = e.message || 'Verification failed. Please try again.';
  }finally{
    btn.disabled = false; btn.textContent = 'Confirm Payment →';
    $('#co-otp-spinner').style.display = 'none';
  }
}
async function finishPaid(){
  const r = await apiFetch('/api/checkout/order/' + encodeURIComponent(ORDER_REF), {}, 'order status');
  const o = await readJson(r, 'order status');
  stopPolling();
  showSuccess(o);
}
// ---- Polling (3DS fallback / slow confirmations) ----
// Re-verifies LIVE with Flutterwave on every tick (not just our DB), so a
// completed bank-side payment flips to success even if the webhook is
// delayed or not configured yet.
function startPolling(){
  stopPolling(); POLL_N = 0;
  POLL_TIMER = setInterval(async ()=>{
    POLL_N++;
    if(POLL_N > 100){ stopPolling(); return; }
    try{
      let paid = false, failed = '', expired = false;
      try{
        const vr = await postJson('/api/checkout/flutterwave/verify', { order_ref: ORDER_REF }, 'payment check');
        const v = await readJson(vr, 'payment check');
        if(vr.ok && v.status === 'paid') paid = true;
      }catch{}
      const r = await fetch('/api/checkout/order/' + encodeURIComponent(ORDER_REF));
      if(!r.ok && !paid) return;
      const o = r.ok ? await readJson(r, 'order status') : null;
      if(paid || (o && o.status === 'paid')){
        stopPolling();
        showSuccess(o || { order_ref: ORDER_REF, kind: ITEM ? ITEM.kind : 'plan', item_name: ITEM ? ITEM.name : '', status: 'paid', email: BUYER_EMAIL, name: BUYER_NAME, amount_cents: ITEM ? ITEM.amount_cents : 0 });
      }
      else if(o && (o.status === 'failed' || o.status === 'expired')){
        stopPolling();
        showError('This payment ' + o.status + '. No money was taken. Please create a new order or chat with us.');
        $('#co-error-wa').href = waLink('Hi Nexatech! My order ' + ORDER_REF + ' ' + o.status + '. Please help.');
      }
    }catch{}
  }, 8000);
}
function stopPolling(){ if(POLL_TIMER){ clearInterval(POLL_TIMER); POLL_TIMER = null; } }
function showSuccess(o){
  $('#co-success-ref').textContent = o.order_ref;
  $('#co-success-email').textContent = o.email || BUYER_EMAIL || '';
  const planWrap = $('#co-plan-wrap');
  const wsBtn = $('#co-workspace-btn');
  const planNote = $('#co-plan-note');
  if(o.kind === 'theme' && o.download_url){
    $('#co-download-wrap').classList.remove('hidden');
    planWrap?.classList.add('hidden');
    $('#co-download').href = o.download_url;
  } else {
    const isMilestone = o.kind === 'plan_milestone';
    const isPlan = o.kind === 'plan';
    planWrap?.classList.toggle('hidden', o.kind === 'dm');
    $('#co-download-wrap').classList.add('hidden');
    if(wsBtn){
      if(isMilestone){ wsBtn.classList.remove('hidden'); wsBtn.href = '/workspace#payments'; wsBtn.textContent = 'Back to Payments →'; }
      else if(isPlan){ wsBtn.classList.remove('hidden'); wsBtn.href = '/workspace'; wsBtn.textContent = 'Open Client Workspace →'; }
      else wsBtn.classList.add('hidden');
    }
    if(planNote){
      planNote.textContent = isMilestone
        ? 'Payment applied. Your updated balance and payment schedule are in your Client Workspace.'
        : isPlan
          ? 'Your deposit is received. If you are new, use the separate email we just sent to set your Workspace password, then get started in your Client Workspace.'
          : 'Our team will reach out on WhatsApp within 24 hours to kick off your build.';
    }
    $('#co-plan-wa').href = waLink(isMilestone
      ? 'Hi Nexatech! I just paid milestone ' + o.order_ref + ' (' + o.item_name + ').'
      : 'Hi Nexatech! I just paid for the ' + o.item_name + ' (order ' + o.order_ref + '). What is the next step?');
  }
  $('#co-messages-wrap')?.classList.toggle('hidden', o.kind !== 'dm');
  show('co-success-view');
  sendTrustpilotServiceInvitation(o).catch(() => {});
  if (EMBED) {
    try { parent.postMessage({ type: 'nexatech:paid', order_ref: o.order_ref, kind: o.kind }, location.origin); } catch {}
  }
}
// ---- Resume: returning buyer re-checks live, or retries card ----
async function resumeByRef(ref){
  try{
    const vres = await postJson('/api/checkout/flutterwave/verify', { order_ref: ref }, 'payment check');
    const v = await readJson(vres, 'payment check');
    if(vres.ok && v.status === 'paid'){
      ORDER_REF = ref;
      const r = await apiFetch('/api/checkout/order/' + encodeURIComponent(ref), {}, 'order details');
      showSuccess(await readJson(r, 'order details'));
      return;
    }
  }catch{}
  try{
    const r = await apiFetch('/api/checkout/order/' + encodeURIComponent(ref), {}, 'order details');
    if(!r.ok) throw new Error('Order not found.');
    const o = await readJson(r, 'order details');
    ORDER_REF = o.order_ref;
    BUYER_EMAIL = o.email || '';
    BUYER_NAME = o.name || '';
    if(o.status === 'paid'){ showSuccess(o); return; }
    if(o.status === 'failed' || o.status === 'expired'){
      showError('This payment ' + o.status + '. Please start a new checkout from the site.');
      return;
    }
    const itemRef = o.kind === 'plan_milestone' ? o.order_ref : o.item_ref;
    const ir = await apiFetch('/api/checkout/item?kind=' + encodeURIComponent(o.kind) + '&ref=' + encodeURIComponent(itemRef) + '&currency=' + encodeURIComponent(BUY_CUR), {}, 'item details');
    const ij = await readJson(ir, 'item details');
    if(!ir.ok) throw new Error(ij.error || 'Item not available.');
    ITEM = ij;
    applyPrefill(ITEM);
    if(ITEM.precreated_order_ref){
      ORDER_REF = ITEM.precreated_order_ref;
      BUYER_EMAIL = (ITEM.prefill && ITEM.prefill.email) || BUYER_EMAIL;
      BUYER_NAME = (ITEM.prefill && ITEM.prefill.name) || BUYER_NAME;
      fillSummary();
      showCardView();
    } else {
      fillSummary();
      showCardView();
    }
  }catch{
    showError('We could not find that order. It may have expired - please check out again.');
  }
}
// ---- Payment method: Flutterwave hosted frame only ----
// (Inline card charge removed - merchant not enabled for Rave v3 direct
// charges. The hosted frame handles card, transfer, USSD and wallets.)
let PAY_TAB = 'more';
function switchPayTab(name){
  PAY_TAB = 'more';
  startPayNow();
}
// Fallback target when a native channel is gated: show the all-channels
// frame with a contextual note (same order, same price).
function showWalletsFallback(note){
  switchPayTab('more');
  if(note) document.getElementById('co-wallet-note').textContent = note;
}
// Only genuine Flutterwave payment hosts may load in the frame - our own
// site (or anything else) is rejected so it can never nest inside itself.
function frameHostOk(u){
  try{
    const x = new URL(u);
    return x.protocol === 'https:' && /(^|\.)flutterwave\.com$/.test(x.hostname);
  }catch{ return false; }
}
// If OUR OWN page ever lands inside the frame (e.g. a failed-payment
// redirect bouncing back to /checkout), close the frame and reload the main
// payment view instead of showing the site nested in itself.
// Detection: reading location.href throws on cross-origin (genuine payment
// page - leave it alone) and succeeds only for same-origin (our page).
async function recoverFrameSelfLoad(){
  const frame = $('#co-frame');
  if(frame){ frame.src = 'about:blank'; delete frame.dataset.loaded; }
  let paid = false;
  try{
    const vr = await postJson('/api/checkout/flutterwave/verify', { order_ref: ORDER_REF }, 'payment check');
    const v = await readJson(vr, 'payment check');
    paid = vr.ok && v.status === 'paid';
  }catch{}
  if(paid){ await finishPaid(); return; }
  stopPolling();
  showCardView();
  const n = $('#co-wallet-note');
  if(n) n.textContent = 'That attempt did not complete - no money was taken. Please tap Pay below to try again.';
}
function watchFrameSelfLoad(){
  const frame = $('#co-frame');
  if(!frame || frame.dataset.watched) return;
  frame.dataset.watched = '1';
  frame.addEventListener('load', () => {
    let href = '';
    try{ href = frame.contentWindow.location.href; }catch{ return; } // cross-origin = real payment page
    if(!href || href === 'about:blank') return;
    try{
      if(new URL(href).origin === location.origin) recoverFrameSelfLoad();
    }catch{}
  });
}
// ---- All-channels embedded frame (Apple Pay, Google Pay, PayAttitude...) ----
async function loadPayFrame(){
  const msg = $('#co-frame-msg'), frame = $('#co-frame');
  if(!frame || !ORDER_REF) return;
  if(frame.dataset.loaded === ORDER_REF) return;
  if(msg) msg.textContent = 'Loading secure options…';
  try{
    const res = await postJson('/api/checkout/flutterwave/link', { order_ref: ORDER_REF }, 'payment options');
    const j = await readJson(res, 'payment options');
    if(!res.ok) throw new Error(j.error || 'Could not load payment options.');
    if(j.paid){ await finishPaid(); return; }
    if(!frameHostOk(j.authorization_url)) throw new Error('Payment page unavailable - please refresh and try again.');
    watchFrameSelfLoad();
    frame.src = j.authorization_url;
    frame.dataset.loaded = ORDER_REF;
    const full = $('#co-frame-full');
    if(full) full.href = j.authorization_url;
    if(msg) msg.textContent = '';
    $('#co-flw-start')?.classList.add('hidden');
    requestAnimationFrame(() => { fitPayFrame(); setTimeout(fitPayFrame, 300); });
    frame.onload = () => { fitPayFrame(); setTimeout(fitPayFrame, 500); };
    startPolling(); // same order: webhook/verify flips us to success automatically
  }catch(e){
    delete frame.dataset.loaded;
    const detail = e.message || 'Could not load payment options.';
    // Friendly error + recovery: re-arm the Pay button as "Try again" and
    // offer WhatsApp help with the order ref attached. Raw detail is kept
    // in small text for support.
    if(msg){
      msg.textContent = 'Could not load the secure payment page. Please tap Try again below.';
      const small = document.createElement('small');
      small.style.cssText = 'display:block;color:#94A3B8;margin-top:4px';
      small.textContent = 'Detail: ' + detail;
      msg.appendChild(small);
      const wa = document.createElement('div');
      wa.style.marginTop = '8px';
      const a = document.createElement('a');
      a.href = waLink('Hi Nexatech! The payment page failed to load for order ' + ORDER_REF + ' (' + detail + '). Please help.');
      a.target = '_blank'; a.rel = 'noopener';
      a.textContent = 'Need help? Chat on WhatsApp →';
      wa.appendChild(a);
      msg.appendChild(wa);
    }
    $('#co-flw-start')?.classList.remove('hidden');
    const btn = $('#co-flw-start-btn');
    if(btn){ btn.disabled = false; btn.textContent = 'Try again →'; }
  }
}
function formatCardInputs(){
  $('#co-otp-input')?.addEventListener('keydown', e => { if(e.key === 'Enter'){ e.preventDefault(); submitOtp(); } });
}
(async function init(){
  $('#co-year').textContent = new Date().getFullYear();
  await loadSiteMeta();
  try{ fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event_type: 'pageview', element_id: 'checkout', session_id: '', page_url: location.href, utm: {}, metadata: {} }) }).catch(()=>{}); }catch{}
  formatCardInputs();
  $('#co-form')?.addEventListener('submit', e => { e.preventDefault(); createOrder(); });
  $('#co-flw-start-btn')?.addEventListener('click', startPayNow);
  document.querySelectorAll('#co-pay-tabs .pill').forEach(p => p.addEventListener('click', () => switchPayTab('more')));
  $('#co-otp-btn')?.addEventListener('click', submitOtp);
  $('#co-iredirect-check')?.addEventListener('click', async ()=>{
    $('#co-pending-ref').textContent = ORDER_REF;
    show('co-pending-view');
    startPolling();
  });
  $('#co-pending-check')?.addEventListener('click', async ()=>{
    if(!ORDER_REF) return;
    try{
      const vres = await postJson('/api/checkout/flutterwave/verify', { order_ref: ORDER_REF }, 'payment check');
      const v = await readJson(vres, 'payment check');
      if(vres.ok && v.status === 'paid'){
        const r = await apiFetch('/api/checkout/order/' + encodeURIComponent(ORDER_REF), {}, 'order status');
        stopPolling(); showSuccess(await readJson(r, 'order status'));
      }
      else alert('Still waiting for payment. If you paid, give it a few minutes, then check again.');
    }catch{ alert('Could not check status - try again in a moment.'); }
  });
  const q = new URLSearchParams(location.search);
  const ref = (q.get('ref') || q.get('reference') || q.get('trxref') || '').trim();
  if(ref){ await buyCurrency(); await resumeByRef(ref); return; }
  const kind = (q.get('kind') || '').trim(), item = (q.get('item') || '').trim();
  if(!kind || !item){ showError('Choose a plan or theme first, then come back to pay.'); return; }
  if(kind === 'plan_milestone') BUY_CUR = 'USD'; else await buyCurrency();
  try{
    const r = await apiFetch('/api/checkout/item?kind=' + encodeURIComponent(kind) + '&ref=' + encodeURIComponent(item) + '&currency=' + encodeURIComponent(BUY_CUR), {}, 'item details');
    const j = await readJson(r, 'item details');
    if(!r.ok) throw new Error(j.error || 'Item not available.');
    ITEM = j;
    applyPrefill(ITEM);
    fillSummary();
    if(ITEM.precreated_order_ref){
      ORDER_REF = ITEM.precreated_order_ref;
      BUYER_EMAIL = (ITEM.prefill && ITEM.prefill.email) || BUYER_EMAIL;
      BUYER_NAME = (ITEM.prefill && ITEM.prefill.name) || BUYER_NAME;
      showCardView();
    } else {
      show('co-form-view');
    }
  }catch(e){
    showError(e.message);
  }
})();
