import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { dmGoogleConfig, buildGoogleAuthUrl, validateGoogleProfile, exchangeGoogleCode } from './dm-auth.js';
import { registerWorkspaceProjectRoutes } from './workspace-projects.js';
import { snapshotFromOrder, formatUsd } from './workspace-payments.js';
import { DEFAULT_MAILBOX, isSmtpConfigured, sendSmtpMail } from './mailer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

export const WS_SESSION_COOKIE = 'nx_ws_session';
export const WS_CSRF_COOKIE = 'nx_ws_csrf';
export const WS_OAUTH_COOKIE = 'nx_ws_oauth_state';
export const WS_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const WS_VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
export const WS_RESET_TTL_MS = 60 * 60 * 1000;
export const WS_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
export const WORKSPACE_BCRYPT_ROUNDS = 12;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function httpError(code, message){
  const error = new Error(message);
  error.code = code;
  return error;
}

export function normalizeWorkspaceEmail(value){
  const email = String(value == null ? '' : value).trim().toLowerCase();
  return email.length <= 254 && EMAIL_RE.test(email) ? email : '';
}

export function normalizeWorkspaceName(value){
  return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function parseAdminEmails(input){
  const list = Array.isArray(input) ? input.join(',') : String(input || '');
  const emails = new Set();
  for(const part of list.split(/[,\s;]+/)){
    const email = normalizeWorkspaceEmail(part);
    if(email) emails.add(email);
  }
  return emails;
}

export function resolveWorkspaceRole(email, env = process.env){
  const normalized = normalizeWorkspaceEmail(email);
  return normalized && parseAdminEmails(env.ADMIN_EMAILS).has(normalized) ? 'admin' : 'client';
}

export function workspaceSessionSecret(env = process.env){
  const explicit = String(env.WORKSPACE_SESSION_SECRET || '').trim();
  if(explicit) return crypto.createHash('sha256').update(explicit).digest('hex');
  const base = String(env.JWT_SECRET || 'dev-only-nexatech-workspace-secret');
  return crypto.createHash('sha256').update(base + ':workspace-2026').digest('hex');
}

export function workspaceTokenHash(token, secret){
  return crypto.createHmac('sha256', String(secret)).update(String(token)).digest('hex');
}

export function timingSafeEqualString(a, b){
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if(left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function validateWorkspacePassword(password){
  const value = String(password == null ? '' : password);
  if(value.length < 8) return 'Password must be at least 8 characters.';
  if(value.length > 200) return 'Password is too long.';
  return '';
}

export function validateWorkspaceSignup(payload = {}){
  const name = normalizeWorkspaceName(payload.name);
  if(name.length < 2) return { ok: false, field: 'name', error: 'Please enter your full name.' };
  const email = normalizeWorkspaceEmail(payload.email);
  if(!email) return { ok: false, field: 'email', error: 'Enter a valid email address.' };
  const password = String(payload.password == null ? '' : payload.password);
  const passwordError = validateWorkspacePassword(password);
  if(passwordError) return { ok: false, field: 'password', error: passwordError };
  const rawTerms = payload.accept_terms;
  const accepted = rawTerms === true || rawTerms === 1 || rawTerms === '1' || rawTerms === 'true' || rawTerms === 'on';
  if(!accepted) return { ok: false, field: 'accept_terms', error: 'Please accept the Privacy Policy and Terms & Conditions to continue.' };
  return { ok: true, value: { name, email, password } };
}

function passwordMaterial(password){
  return crypto.createHash('sha256').update(String(password), 'utf8').digest('base64');
}

export async function hashWorkspacePassword(password){
  return bcrypt.hash(passwordMaterial(password), WORKSPACE_BCRYPT_ROUNDS);
}

let dummyWorkspaceHash = null;
export async function verifyWorkspacePassword(password, hash){
  if(!hash){
    if(!dummyWorkspaceHash) dummyWorkspaceHash = await bcrypt.hash(passwordMaterial('workspace-invalid-password'), WORKSPACE_BCRYPT_ROUNDS);
    await bcrypt.compare(passwordMaterial(password), dummyWorkspaceHash).catch(() => false);
    return false;
  }
  try{
    return await bcrypt.compare(passwordMaterial(password), hash);
  }catch{
    return false;
  }
}

export function isDevTokenExposure(env = process.env, siteUrl = ''){
  if(String(env.NODE_ENV || '').toLowerCase() === 'production') return false;
  if(String(env.WORKSPACE_DEV_TOKENS || '').toLowerCase() === 'true') return true;
  try{
    const host = new URL(String(siteUrl)).hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  }catch{
    return false;
  }
}

export function sqlTimestamp(date = new Date()){
  return new Date(date).toISOString().slice(0, 19).replace('T', ' ');
}

function isoOrNull(value){
  if(!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function publicWorkspaceUser(row = {}){
  return {
    id: row.id,
    name: row.name || '',
    email: row.email || '',
    role: row.role === 'admin' ? 'admin' : 'client',
    email_verified: !!row.email_verified_at,
    email_verified_at: isoOrNull(row.email_verified_at),
    avatar_url: row.avatar_url || '',
    google_linked: !!row.google_id,
    created_at: isoOrNull(row.created_at),
    last_login: isoOrNull(row.last_login)
  };
}

function escapeHtml(value){
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function workspaceEmailHtml({ title, intro, ctaLabel, ctaUrl, note, brandName }){
  const safeTitle = escapeHtml(title);
  const safeIntro = escapeHtml(intro);
  const safeCta = escapeHtml(ctaLabel);
  const safeUrl = escapeHtml(ctaUrl);
  const safeNote = escapeHtml(note);
  const safeBrand = escapeHtml(brandName);
  return `<!doctype html><html><body style="margin:0;background:#f3f5fa;padding:28px 12px;font-family:Inter,Segoe UI,Arial,sans-serif;color:#101a3a">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:18px;overflow:hidden;border:1px solid #e4e8f2">
    <tr><td style="background:#0f183d;padding:22px 28px;color:#ffffff;font-size:18px;font-weight:800;letter-spacing:-.02em">${safeBrand}</td></tr>
    <tr><td style="padding:30px 28px">
      <h1 style="margin:0 0 14px;font-size:24px;line-height:1.25;color:#0f183d">${safeTitle}</h1>
      <p style="margin:0 0 22px;font-size:15px;line-height:1.65;color:#46506b">${safeIntro}</p>
      <a href="${safeUrl}" style="display:inline-block;background:#c8323e;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:13px 22px;border-radius:10px">${safeCta}</a>
      <p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:#68718a">${safeNote}</p>
      <p style="margin:14px 0 0;font-size:12px;line-height:1.6;color:#8a92a8;word-break:break-all">Button not working? Paste this link into your browser:<br>${safeUrl}</p>
    </td></tr>
  </table>
  </body></html>`;
}

export function buildVerificationEmail({ name, url, brandName = 'Nexatech Dropshipping' }){
  const firstName = String(name || '').trim().split(/\s+/)[0] || 'there';
  const title = 'Verify your email address';
  const intro = `Hi ${firstName}, confirm your email to open your ${brandName} Workspace account. This link expires in 24 hours and can be used once.`;
  const note = "If you didn't create a Workspace account, you can safely ignore this email.";
  return {
    subject: `Verify your email - ${brandName} Workspace`,
    html: workspaceEmailHtml({ title, intro, ctaLabel: 'Verify email', ctaUrl: url, note, brandName }),
    text: `${title}\n\n${intro}\n\nVerify: ${url}\n\n${note}`
  };
}

export function buildResetEmail({ name, url, brandName = 'Nexatech Dropshipping' }){
  const firstName = String(name || '').trim().split(/\s+/)[0] || 'there';
  const title = 'Reset your password';
  const intro = `Hi ${firstName}, we received a request to reset your ${brandName} Workspace password. This link expires in 1 hour and can be used once.`;
  const note = "If you didn't request a password reset, ignore this email. Your current password will stay the same.";
  return {
    subject: `Reset your password - ${brandName} Workspace`,
    html: workspaceEmailHtml({ title, intro, ctaLabel: 'Reset password', ctaUrl: url, note, brandName }),
    text: `${title}\n\n${intro}\n\nReset: ${url}\n\n${note}`
  };
}

export function workspaceOtpEmailHtml({ title, intro, code, note, brandName = 'Nexatech Dropshipping' }){
  const safeTitle = escapeHtml(title);
  const safeIntro = escapeHtml(intro);
  const safeCode = escapeHtml(code);
  const safeNote = escapeHtml(note);
  const safeBrand = escapeHtml(brandName);
  const html = `<!doctype html><html><body>
<p><strong>${safeBrand}</strong></p>
<p>${safeTitle}</p>
<p>${safeIntro}</p>
<p><strong>${safeCode}</strong></p>
<p>${safeNote}</p>
</body></html>`;
  const text = `${safeTitle}\n\n${safeIntro}\n\nVerification code: ${safeCode}\n\n${safeNote}`;
  return { html, text };
}

export async function sendWorkspaceEmail({ to, subject, html, text, brandName = 'Nexatech Dropshipping', sendGmailRaw, env = process.env }){
  const resendKey = String(env.RESEND_API_KEY || '').trim();
  const replyTo = String(env.SMTP_REPLY_TO || '').trim() || DEFAULT_MAILBOX;
  let sent = false;
  let provider = null;
  if(isSmtpConfigured(env)){
    try{
      await sendSmtpMail({ to, subject, html, text, fromName: brandName, replyTo }, { env });
      sent = true;
      provider = 'smtp';
    }catch(error){
      console.error('workspace email smtp error:', error.message);
    }
  }
  if(!sent && resendKey){
    const from = String(env.RESEND_FROM || '').trim() || `${brandName} <${DEFAULT_MAILBOX}>`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try{
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, html, text, reply_to: replyTo }),
        signal: controller.signal
      });
      if(!response.ok){
        const detail = await response.text().catch(() => '');
        throw new Error(`Resend email failed (${response.status})${detail ? ': ' + detail.slice(0, 180) : ''}`);
      }
      sent = true;
      provider = 'resend';
    }catch(error){
      console.error('workspace email resend error:', error.message);
    }finally{
      clearTimeout(timer);
    }
  }
  if(!sent && typeof sendGmailRaw === 'function'){
    try{
      await sendGmailRaw({ to, subject, html, text, fromName: brandName, replyTo });
      sent = true;
      provider = 'gmail';
    }catch(error){
      console.error('workspace gmail error:', error.message);
    }
  }
  if(!sent) throw new Error('Email delivery is not configured');
  return { provider };
}

function versionWorkspaceHtml(file, assetVersion){
  let html = fs.readFileSync(path.join(PUBLIC_DIR, file), 'utf8');
  const version = encodeURIComponent(String(assetVersion || Date.now()));
  for(const asset of ['/css/workspace.css', '/css/workspace-admin.css', '/css/dm.css', '/js/workspace-common.js', '/js/workspace-auth.js', '/js/workspace-app.js', '/js/workspace-views.js', '/js/workspace-view-shared.js', '/js/workspace-view-project.js', '/js/workspace-view-actions.js', '/js/workspace-messages.js', '/js/workspace-admin.js', '/js/workspace-admin-login.js', '/js/messages.js', '/js/theme.js', '/js/push.js', '/js/native-push.js', '/js/call.js', '/js/quick-replies.js', '/js/dm-attachments.js']){
    html = html.split(asset).join(`${asset}?v=${version}`);
  }
  return html;
}

function accessDeniedHtml(brandName){
  const safeBrand = escapeHtml(brandName);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Admin access only - ${safeBrand}</title><link rel="stylesheet" href="/css/workspace.css"></head><body class="workspace-page"><main class="ws-denied"><div class="ws-denied-card"><span class="ws-eyebrow">Workspace</span><h1>Admin access only</h1><p>Your account does not have permission to open this page. Sign in with your main admin account to continue.</p><div class="ws-card-actions"><a class="ws-btn ws-btn-primary" href="/workspace/admin/login?next=%2Fworkspace%2Fadmin">Sign in as admin</a><a class="ws-btn ws-btn-ghost" href="/workspace">Back to Workspace</a></div></div></main></body></html>`;
}

function cookieSecure(req){
  return !!(req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https');
}

function sessionCookieOptions(req){
  return { httpOnly: true, sameSite: 'lax', secure: cookieSecure(req), path: '/', maxAge: WS_SESSION_TTL_MS };
}

  function csrfCookieOptions(req){
    return { httpOnly: false, sameSite: 'lax', secure: cookieSecure(req), path: '/', maxAge: WS_SESSION_TTL_MS };
  }

  function adminCsrfCookieOptions(req){
    return { httpOnly: false, sameSite: 'lax', secure: cookieSecure(req), path: '/', maxAge: 8 * 60 * 60 * 1000 };
  }

function oauthCookieOptions(req){
  return { httpOnly: true, sameSite: 'lax', secure: cookieSecure(req), path: '/auth/google', maxAge: WS_OAUTH_STATE_TTL_MS };
}

export function registerWorkspaceRoutes({ app, db, siteUrl, assetVersion, sendGmailRaw, env = process.env, brandName = 'Nexatech Dropshipping', dmBridge = {}, adminJwtSecret = '' }){
  const secret = workspaceSessionSecret(env);
  const adminSecret = String(adminJwtSecret || env.JWT_SECRET || '').trim() || 'dev-only-nexatech-admin-secret';
  const publicSite = String(siteUrl || '').trim().replace(/\/+$/, '');
  const devTokens = isDevTokenExposure(env, publicSite);
  const workspaceAuthLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many attempts - please try again in a few minutes.' }
  });
  const workspaceResendLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 6,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests - please try again in a few minutes.' }
  });

  function sameOrigin(req, res, next){
    if(req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    const origin = req.get('origin');
    if(!origin) return next();
    try{
      const parsed = new URL(origin);
      const hosts = [String(req.get('host') || '').toLowerCase()];
      for(const raw of String(env.PUBLIC_URL || '').split(',')){
        try{ if(raw.trim()) hosts.push(new URL(raw.trim()).host.toLowerCase()); }catch{}
      }
      if(hosts.includes(parsed.host.toLowerCase())) return next();
    }catch{}
    return res.status(403).json({ error: 'Request blocked for security reasons.' });
  }

  function clearSessionCookies(req, res){
    const base = { secure: cookieSecure(req), path: '/' };
    res.clearCookie(WS_SESSION_COOKIE, { ...base, httpOnly: true, sameSite: 'lax' });
    res.clearCookie(WS_CSRF_COOKIE, { ...base, httpOnly: false, sameSite: 'lax' });
  }

  function clearAdminCookies(req, res){
    const base = { secure: cookieSecure(req), path: '/' };
    res.clearCookie('token', { ...base, httpOnly: true, sameSite: 'lax' });
    res.clearCookie(WS_CSRF_COOKIE, { ...base, httpOnly: false, sameSite: 'lax' });
  }

  function ensureAdminCsrf(req, res, session){
    if(!session || session.auth_source !== 'main_admin' || req.cookies?.[WS_CSRF_COOKIE]) return;
    const raw = crypto.randomBytes(24).toString('base64url');
    res.cookie(WS_CSRF_COOKIE, raw, adminCsrfCookieOptions(req));
    session.csrf_hash = workspaceTokenHash(raw, secret);
  }

  function setSessionCookies(req, res, rawSession, rawCsrf){
    res.cookie(WS_SESSION_COOKIE, rawSession, sessionCookieOptions(req));
    res.cookie(WS_CSRF_COOKIE, rawCsrf, csrfCookieOptions(req));
  }

  function authErrorRedirect(res, code){
    res.set('Cache-Control', 'no-store');
    return res.redirect(302, '/workspace/login?error=' + encodeURIComponent(code));
  }

  function sendPage(res, file, status = 200){
    try{
      const html = versionWorkspaceHtml(file, assetVersion);
      res.set('Cache-Control', 'no-store');
      return res.status(status).type('html').send(html);
    }catch(error){
      console.error('workspace page failed:', error.message);
      return res.status(status || 500).type('html').send('<h1>Workspace unavailable</h1><p><a href="/">Back to home</a></p>');
    }
  }

  async function issueToken(userId, kind, ttlMs){
    const now = Date.now();
    await db.prepare('DELETE FROM workspace_tokens WHERE user_id=? AND kind=?').run(userId, kind);
    await db.prepare('DELETE FROM workspace_tokens WHERE expires_at < ?').run(now);
    const raw = crypto.randomBytes(32).toString('base64url');
    await db.prepare('INSERT INTO workspace_tokens (user_id,kind,token_hash,expires_at) VALUES (?,?,?,?)').run(
      userId,
      kind,
      workspaceTokenHash(raw, secret),
      now + ttlMs
    );
    return raw;
  }

  async function consumeToken(rawToken, kind){
    const raw = String(rawToken || '').trim();
    if(!raw || raw.length > 300) return null;
    const row = await db.prepare('SELECT * FROM workspace_tokens WHERE token_hash=? AND kind=?').get(workspaceTokenHash(raw, secret), kind);
    if(!row || row.used_at || Number(row.expires_at) < Date.now()) return null;
    const updated = await db.prepare('UPDATE workspace_tokens SET used_at=? WHERE id=? AND used_at IS NULL').run(new Date().toISOString(), row.id);
    return updated && updated.changes ? row : null;
  }

  function otpCode(){
    return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  }

  function otpHash(code){
    return workspaceTokenHash(code, secret);
  }

  async function issueOtp(userId, purpose){
    const now = Date.now();
    await db.prepare('DELETE FROM workspace_otps WHERE user_id=? AND purpose=?').run(userId, purpose);
    await db.prepare('DELETE FROM workspace_otps WHERE expires_at < ?').run(now);
    const code = otpCode();
    const codeHash = otpHash(code);
    await db.prepare('INSERT INTO workspace_otps (user_id, purpose, code_hash, expires_at, attempts) VALUES (?,?,?,?,?)').run(
      userId,
      purpose,
      codeHash,
      now + 15 * 60 * 1000, // 15 minutes
      0
    );
    return code;
  }

  async function verifyOtp(userId, purpose, code){
    const codeHash = otpHash(code);
    // Look up by user_id + purpose + code_hash (order matters)
    const row = await db.prepare('SELECT * FROM workspace_otps WHERE user_id=? AND purpose=? AND code_hash=?').get(userId, purpose, codeHash);
    if(!row) return { ok: false, reason: 'invalid' };
    if(row.consumed_at) return { ok: false, reason: 'already_used' };
    if(Number(row.expires_at) < Date.now()) return { ok: false, reason: 'expired' };
    if(row.attempts >= 5) return { ok: false, reason: 'too_many_attempts' };
    // Code matches – consume it
    await db.prepare('UPDATE workspace_otps SET consumed_at = ? WHERE id=? AND consumed_at IS NULL').run(new Date().toISOString(), row.id);
    return { ok: true, consumed: true };
  }

  async function syncWorkspaceRole(row){
    if(!row) return row;
    const role = resolveWorkspaceRole(row.email, env);
    if(row.role !== role){
      await db.prepare('UPDATE workspace_users SET role=? WHERE id=?').run(role, row.id);
      row.role = role;
    }
    return row;
  }

  async function createSession(req, userId){
    const now = Date.now();
    const rawSession = crypto.randomBytes(32).toString('base64url');
    const rawCsrf = crypto.randomBytes(24).toString('base64url');
    try{ await db.prepare('DELETE FROM workspace_sessions WHERE expires_at < ?').run(now); }catch{}
    await db.prepare('INSERT INTO workspace_sessions (user_id,token_hash,csrf_hash,expires_at,user_agent) VALUES (?,?,?,?,?)').run(
      userId,
      workspaceTokenHash(rawSession, secret),
      workspaceTokenHash(rawCsrf, secret),
      now + WS_SESSION_TTL_MS,
      String(req.get('user-agent') || '').slice(0, 300)
    );
    return { rawSession, rawCsrf };
  }

  function mainAdminTokenFrom(req){
    const header = String(req.get('authorization') || '').trim();
    const match = /^Bearer\s+(.+)$/i.exec(header);
    return String(req.cookies?.token || (match ? match[1] : '') || '').trim();
  }

  async function loadMainAdminSession(req){
    const raw = mainAdminTokenFrom(req);
    if(!raw || raw.length > 4096) return null;
    let payload = null;
    try{
      payload = jwt.verify(raw, adminSecret, { algorithms: ['HS256'] });
    }catch{
      return null;
    }
    const username = String(payload?.username || '').trim().slice(0, 80);
    if(!payload || payload.kind || !username) return null;
    const rawCsrf = String(req.cookies?.[WS_CSRF_COOKIE] || '').trim();
    return {
      id: 0,
      user_id: 0,
      session_id: null,
      name: username,
      username,
      email: '',
      password_hash: '',
      role: 'admin',
      email_verified_at: new Date().toISOString(),
      google_id: null,
      avatar_url: '',
      created_at: null,
      last_login: null,
      auth_source: 'main_admin',
      csrf_hash: rawCsrf ? workspaceTokenHash(rawCsrf, secret) : ''
    };
  }

  async function loadSession(req, { allowMainAdmin = false } = {}){
    if(allowMainAdmin){
      const admin = await loadMainAdminSession(req);
      if(admin) return admin;
    }
    const raw = String(req.cookies?.[WS_SESSION_COOKIE] || '').trim();
    if(!raw || raw.length > 300) return null;
    const row = await db.prepare(
      `SELECT s.id AS session_id, s.csrf_hash, s.expires_at AS session_expires_at,
              u.id, u.name, u.email, u.password_hash, u.role, u.email_verified_at,
              u.google_id, u.avatar_url, u.created_at, u.last_login
       FROM workspace_sessions s
       JOIN workspace_users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    ).get(workspaceTokenHash(raw, secret));
    if(!row) return null;
    if(Number(row.session_expires_at) < Date.now() || !row.email_verified_at){
      await db.prepare('DELETE FROM workspace_sessions WHERE id=?').run(row.session_id);
      return null;
    }
    return syncWorkspaceRole(row);
  }

  function csrfMatches(req, session){
    const raw = String(req.get('x-workspace-csrf') || (req.body && req.body.csrf_token) || '').trim();
    if(!raw || raw.length > 300) return false;
    return timingSafeEqualString(workspaceTokenHash(raw, secret), session.csrf_hash);
  }

  function isWorkspaceAdminPath(req){
    const pathname = String(req.originalUrl || req.url || '').split('?')[0].replace(/\/+$/, '') || '/';
    return pathname === '/workspace/admin' || pathname.startsWith('/workspace/admin/') || pathname === '/api/workspace/admin' || pathname.startsWith('/api/workspace/admin/');
  }

  async function requireUser(req, res, next){
    try{
      const session = await loadSession(req, { allowMainAdmin: isWorkspaceAdminPath(req) });
      if(!session) return res.status(401).json({ error: 'Please sign in to your Workspace.', code: 'workspace_auth' });
      req.workspaceSession = session;
      req.workspaceUser = publicWorkspaceUser(session);
      return next();
    }catch(error){
      console.error('workspace session failed:', error.message);
      return res.status(500).json({ error: 'Could not load your Workspace session.' });
    }
  }

  function requireCsrf(req, res, next){
    if(!req.workspaceSession) return res.status(401).json({ error: 'Please sign in to your Workspace.', code: 'workspace_auth' });
    if(!csrfMatches(req, req.workspaceSession)){
      return res.status(403).json({ error: 'Your security token is missing or expired. Refresh the page and try again.', code: 'csrf' });
    }
    return next();
  }

  async function requireAdmin(req, res, next){
    try{
      if(req.workspaceSession.auth_source !== 'main_admin') await syncWorkspaceRole(req.workspaceSession);
      if(req.workspaceSession.role !== 'admin') return res.status(403).json({ error: 'Admin access only.', code: 'admin_only' });
      req.workspaceUser = publicWorkspaceUser(req.workspaceSession);
      return next();
    }catch(error){
      console.error('workspace admin check failed:', error.message);
      return res.status(500).json({ error: 'Could not verify admin access.' });
    }
  }

  async function sendVerification(user){
    const raw = await issueToken(user.id, 'verify_email', WS_VERIFY_TTL_MS);
    const url = `${publicSite}/workspace/verify/${encodeURIComponent(raw)}`;
    const mail = buildVerificationEmail({ name: user.name, url, brandName });
    let sent = true;
    try{
      await sendWorkspaceEmail({ to: user.email, ...mail, brandName, sendGmailRaw, env });
    }catch(error){
      sent = false;
      console.error('workspace verification email failed:', error.message);
    }
    return { url, sent };
  }

  async function linkOrCreateGoogleUser(profile, retry = 0){
    const { googleId, email, name, avatarUrl } = profile;
    let row = await db.prepare('SELECT * FROM workspace_users WHERE google_id=?').get(googleId);
    if(row){
      if(avatarUrl && avatarUrl !== row.avatar_url){
        await db.prepare('UPDATE workspace_users SET avatar_url=? WHERE id=?').run(avatarUrl, row.id);
        row.avatar_url = avatarUrl;
      }
      return syncWorkspaceRole(row);
    }
    row = await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(email);
    if(row){
      if(row.google_id && row.google_id !== googleId) throw httpError('google_account_conflict', 'This email is linked to a different Google account');
      if(!row.email_verified_at) throw httpError('google_verify_first', 'Verify your existing account by email before using Google sign-in');
      const now = new Date().toISOString();
      await db.prepare(
        `UPDATE workspace_users
         SET google_id=?, avatar_url=?, name=CASE WHEN name IS NULL OR name='' THEN ? ELSE name END,
             email_verified_at=COALESCE(email_verified_at, ?)
         WHERE id=?`
      ).run(googleId, avatarUrl || row.avatar_url || '', name, now, row.id);
      row = await db.prepare('SELECT * FROM workspace_users WHERE id=?').get(row.id);
      return syncWorkspaceRole(row);
    }
    const now = new Date().toISOString();
    const role = resolveWorkspaceRole(email, env);
    try{
      const info = await db.prepare(
        `INSERT INTO workspace_users (name,email,password_hash,role,email_verified_at,google_id,avatar_url,last_login)
         VALUES (?,?,'',?,?,?,?,?)`
      ).run(name, email, role, now, googleId, avatarUrl || '', now);
      let id = info.lastInsertRowid;
      if(!id) id = (await db.prepare('SELECT id FROM workspace_users WHERE email=?').get(email))?.id;
      row = await db.prepare('SELECT * FROM workspace_users WHERE id=?').get(id);
      return row;
    }catch(error){
      if(retry === 0 && /unique|duplicate/i.test(error.message || '')) return linkOrCreateGoogleUser(profile, 1);
      throw error;
    }
  }

  app.get(['/workspace', '/workspace/'], async (req, res) => {
    try{
      const session = await loadSession(req);
      if(!session) return res.redirect(302, '/workspace/login');
      return sendPage(res, 'workspace.html');
    }catch(error){
      console.error('workspace page failed:', error.message);
      return res.status(500).type('html').send('<h1>Workspace unavailable</h1><p><a href="/">Back to home</a></p>');
    }
  });

  app.get(['/workspace/messages', '/workspace/messages/'], async (req, res) => {
    try{
      const session = await loadSession(req);
      if(!session) return res.redirect(302, '/workspace/login?next=' + encodeURIComponent('/workspace/messages'));
      return sendPage(res, 'workspace-messages.html');
    }catch(error){
      console.error('workspace messages page failed:', error.message);
      return res.status(500).type('html').send('<h1>Workspace unavailable</h1><p><a href="/">Back to home</a></p>');
    }
  });

  app.get(['/workspace/login', '/workspace/signup', '/workspace/forgot', '/workspace/reset', '/workspace/reset/:token', '/workspace/verify', '/workspace/verify/:token'], async (req, res) => {
    try{
      const page = req.path.replace(/\/+$/, '');
      if((page === '/workspace/login' || page === '/workspace/signup') && await loadSession(req)){
        return res.redirect(302, '/workspace');
      }
      return sendPage(res, 'workspace-auth.html');
    }catch(error){
      console.error('workspace auth page failed:', error.message);
      return res.status(500).type('html').send('<h1>Workspace unavailable</h1><p><a href="/">Back to home</a></p>');
    }
  });

  function safeAdminNext(value){
    const raw = String(value || '');
    if(!raw || raw.length > 500 || !raw.startsWith('/workspace/admin') || raw.startsWith('//') || raw.includes('\\') || /[\r\n]/.test(raw)) return '';
    if(raw === '/workspace/admin/login' || raw.startsWith('/workspace/admin/login?') || raw.startsWith('/workspace/admin/login/')) return '';
    return raw;
  }

  app.get(['/workspace/admin/login', '/workspace/admin/login/'], async (req, res) => {
    try{
      const session = await loadSession(req, { allowMainAdmin: true });
      if(session && session.role === 'admin') return res.redirect(302, safeAdminNext(req.query.next) || '/workspace/admin');
      return sendPage(res, 'workspace-admin-login.html');
    }catch(error){
      console.error('workspace admin login page failed:', error.message);
      return res.status(500).type('html').send('<h1>Workspace unavailable</h1><p><a href="/">Back to home</a></p>');
    }
  });

  app.get(['/workspace/admin', '/workspace/admin/'], async (req, res) => {
    try{
      const session = await loadSession(req, { allowMainAdmin: true });
      if(!session) return res.redirect(302, '/workspace/admin/login?next=' + encodeURIComponent('/workspace/admin'));
      if(session.role !== 'admin'){
        res.set('Cache-Control', 'no-store');
        return res.status(403).type('html').send(accessDeniedHtml(brandName));
      }
      ensureAdminCsrf(req, res, session);
      return sendPage(res, 'workspace-admin.html');
    }catch(error){
      console.error('workspace admin page failed:', error.message);
      return res.status(500).type('html').send('<h1>Workspace unavailable</h1><p><a href="/">Back to home</a></p>');
    }
  });

  app.post('/api/workspace/signup', workspaceAuthLimiter, sameOrigin, async (req, res) => {
    const validation = validateWorkspaceSignup(req.body || {});
    if(!validation.ok) return res.status(400).json({ error: validation.error, field: validation.field });
    const { name, email, password } = validation.value;
    try{
      const existing = await db.prepare('SELECT id FROM workspace_users WHERE email=?').get(email);
      if(existing) return res.status(409).json({ error: 'An account with this email already exists. Sign in or reset your password.', code: 'email_in_use' });
      const passwordHash = await hashWorkspacePassword(password);
      const role = resolveWorkspaceRole(email, env);
      let info;
      try{
        info = await db.prepare('INSERT INTO workspace_users (name,email,password_hash,role) VALUES (?,?,?,?)').run(name, email, passwordHash, role);
      }catch(error){
        if(/unique|duplicate/i.test(error.message || '')) return res.status(409).json({ error: 'An account with this email already exists. Sign in or reset your password.', code: 'email_in_use' });
        throw error;
      }
      let userId = info.lastInsertRowid;
      if(!userId) userId = (await db.prepare('SELECT id FROM workspace_users WHERE email=?').get(email))?.id;
      const user = await db.prepare('SELECT * FROM workspace_users WHERE id=?').get(userId);
      const code = await issueOtp(userId, 'verify_email');
      const { html, text } = workspaceOtpEmailHtml({ title: 'Verify your email address', intro: `Hi ${String(user.name || '').trim().split(/\s+/)[0] || 'there'}, confirm your email to open your Workspace account. This code expires in 15 minutes and can be used once.`, code: code, note: "If you didn't create a Workspace account, you can safely ignore this email.", brandName });
      let sent = false;
      try{
        await sendWorkspaceEmail({ to: user.email, subject: `Verify your email - Nexatech Workspace`, html, text, brandName, sendGmailRaw, env });
        sent = true;
      }catch(error){
        console.error('workspace verification email failed:', error.message);
      }
      const payload = {
        ok: true,
        email_sent: sent,
        message: sent
          ? 'Account created. Check your email and enter the 6‑digit code to activate your Workspace account.'
          : 'Your account was created, but the verification email could not be sent. Go to sign in and choose Resend verification in a moment.'
      };
      if(devTokens) payload.dev_verification_code = code;
      return res.status(201).json(payload);
    }catch(error){
      console.error('workspace signup failed:', error.message);
      return res.status(500).json({ error: 'Could not create your account right now. Please try again.' });
    }
  });

  app.post('/api/workspace/verify-email', workspaceAuthLimiter, sameOrigin, async (req, res) => {
    try{
      const { code, token, email } = req.body || {};
      if(code){
        // Look up user by normalized email
        const normalizedEmail = String(email || '').trim().toLowerCase();
        const userRow = await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(normalizedEmail);
        if(!userRow) return res.status(400).json({ error: 'User not found' });
        const { ok, consumed, reason } = await verifyOtp(userRow.id, 'verify_email', code);
        if(!ok) return res.status(400).json({ error: reason || 'Invalid code' });
        if(consumed){
          const now = new Date().toISOString();
          await db.prepare('UPDATE workspace_users SET email_verified_at=COALESCE(email_verified_at, ?) WHERE id=?').run(now, userRow.id);
          return res.json({ ok: true, message: 'Email verified. You can sign in now.' });
        }
        return res.status(400).json({ error: 'Code already used' });
      }
      // legacy token path unchanged
      const tokenRow = await consumeToken(token, 'verify_email');
      if(!tokenRow) return res.status(400).json({ error: 'This verification link is invalid or has expired. Request a new one from the sign-in page.', code: 'token_invalid' });
      const now = new Date().toISOString();
      await db.prepare('UPDATE workspace_users SET email_verified_at=COALESCE(email_verified_at, ?) WHERE id=?').run(now, tokenRow.user_id);
      return res.json({ ok: true, message: 'Email verified. You can sign in now.' });
    }catch(error){
      console.error('workspace verify failed:', error.message);
      return res.status(500).json({ error: 'Could not verify your email right now. Please try again.' });
    }
  });

  app.post('/api/workspace/resend-verification', workspaceResendLimiter, sameOrigin, async (req, res) => {
    try{
      const email = normalizeWorkspaceEmail(req.body?.email);
      if(!email) return res.status(400).json({ error: 'Enter a valid email address.' });
      const user = await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(email);
      let sent = false;
      if(user && !user.email_verified_at){
        const code = await issueOtp(user.id, 'verify_email');
        const mail = workspaceOtpEmailHtml({ title: 'Verify your email address', intro: `Hi ${String(user.name || '').trim().split(/\s+/)[0] || 'there'}, a new verification code has been sent to your email. This code expires in 15 minutes and can be used once.`, code: code, note: "If you didn't request a verification code, ignore this email.", brandName });
        await sendWorkspaceEmail({ to: user.email, subject: 'Verify your email - Nexatech Workspace', html: mail.html, text: mail.text, brandName, sendGmailRaw, env });
        sent = true;
      }
      const payload = { ok: true, email_sent: sent, message: 'If that account still needs verification, a new code is on its way.' };
      return res.json(payload);
    }catch(error){
      console.error('workspace resend failed:', error.message);
      return res.status(500).json({ error: 'Could not resend the verification code right now. Please try again.' });
    }
  });

  app.post('/api/workspace/login', workspaceAuthLimiter, sameOrigin, async (req, res) => {
    try{
      const email = normalizeWorkspaceEmail(req.body?.email);
      const password = String(req.body?.password == null ? '' : req.body.password);
      if(!email || !password) return res.status(400).json({ error: 'Enter your email and password.' });
      const row = await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(email);
      const valid = await verifyWorkspacePassword(password, row?.password_hash || '');
      if(!row || !valid) return res.status(401).json({ error: 'Email or password is incorrect.', code: 'invalid_credentials' });
      if(!row.email_verified_at){
        return res.status(403).json({ error: 'Verify your email address before signing in.', code: 'email_unverified', email: row.email });
      }
      await syncWorkspaceRole(row);
      const now = new Date().toISOString();
      await db.prepare('UPDATE workspace_users SET last_login=? WHERE id=?').run(now, row.id);
      row.last_login = now;
      const { rawSession, rawCsrf } = await createSession(req, row.id);
      setSessionCookies(req, res, rawSession, rawCsrf);
      return res.json({ ok: true, user: publicWorkspaceUser(row) });
    }catch(error){
      console.error('workspace login failed:', error.message);
      return res.status(500).json({ error: 'Could not sign you in right now. Please try again.' });
    }
  });

  app.post('/api/workspace/forgot-password', workspaceResendLimiter, sameOrigin, async (req, res) => {
    try{
      const email = normalizeWorkspaceEmail(req.body?.email);
      if(!email) return res.status(400).json({ error: 'Enter a valid email address.' });
      const user = await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(email);
      let sent = false;
      if(user){
        const code = await issueOtp(user.id, 'verify_email');
        const mail = workspaceOtpEmailHtml({ title: 'Reset your password', intro: `Hi ${String(user.name || '').trim().split(/\s+/)[0] || 'there'}, we received a request to reset your ${brandName} Workspace password. This code expires in 15 minutes and can be used once.`, code: code, note: "If you didn't request a password reset, ignore this email. Your current password will stay the same.", brandName });
        await sendWorkspaceEmail({ to: user.email, subject: `Reset your password - ${brandName} Workspace`, html: mail.html, text: mail.text, brandName, sendGmailRaw, env });
        sent = true;
      }
      const payload = { ok: true, message: 'If an account exists for that email, we sent a 6‑digit code. It expires in 15 minutes.' };
      return res.json(payload);
    }catch(error){
      console.error('workspace forgot failed:', error.message);
      return res.status(500).json({ error: 'Could not process your request right now. Please try again.' });
    }
  });

  app.post('/api/workspace/reset-password', workspaceAuthLimiter, sameOrigin, async (req, res) => {
    try{
      const { code, password, email } = req.body || {};
      const passwordError = validateWorkspacePassword(password);
      if(passwordError) return res.status(400).json({ error: passwordError, field: 'password' });
      let user;
      if(code){
        // Look up user by normalized email
        const normalizedEmail = String(email || '').trim().toLowerCase();
        const userRow = await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(normalizedEmail);
        if(!userRow) return res.status(400).json({ error: 'User not found' });
        const { ok, consumed, reason } = await verifyOtp(userRow.id, 'password_reset', code);
        if(!ok) return res.status(400).json({ error: reason || 'Invalid code' });
        if(!consumed) return res.status(400).json({ error: 'Code already used' });
        user = userRow;
      }else{
        const tokenRow = await consumeToken(req.body?.token, 'password_reset');
        if(!tokenRow) return res.status(400).json({ error: 'This reset link is invalid or has expired. Request a new one.', code: 'token_invalid' });
        user = await db.prepare('SELECT id FROM workspace_users WHERE id=?').get(tokenRow.user_id);
        if(!user) return res.status(400).json({ error: 'This reset link is no longer valid. Request a new one.', code: 'token_invalid' });
      }
      const passwordHash = await hashWorkspacePassword(password);
      const now = new Date().toISOString();
      await db.prepare('UPDATE workspace_users SET password_hash=?, email_verified_at=COALESCE(email_verified_at, ?) WHERE id=?').run(passwordHash, now, user.id);
      await db.prepare('DELETE FROM workspace_sessions WHERE user_id=?').run(user.id);
      return res.json({ ok: true, message: 'Password updated. Sign in with your new password.' });
    }catch(error){
      console.error('workspace reset failed:', error.message);
      return res.status(500).json({ error: 'Could not reset your password right now. Please try again.' });
    }
  });

  app.post('/api/workspace/logout', sameOrigin, async (req, res) => {
    const scopeAdmin = req.body?.scope === 'admin';
    try{
      const session = await loadSession(req, { allowMainAdmin: scopeAdmin }).catch(() => null);
      if(session){
        if(!csrfMatches(req, session)) return res.status(403).json({ error: 'Your security token is missing or expired. Refresh the page and try again.', code: 'csrf' });
        if(scopeAdmin && session.auth_source === 'main_admin') clearAdminCookies(req, res);
        else if(session.session_id) await db.prepare('DELETE FROM workspace_sessions WHERE id=?').run(session.session_id);
      }else if(scopeAdmin){
        clearAdminCookies(req, res);
      }
      clearSessionCookies(req, res);
      return res.json({ ok: true });
    }catch(error){
      console.error('workspace logout failed:', error.message);
      clearSessionCookies(req, res);
      if(scopeAdmin) clearAdminCookies(req, res);
      return res.json({ ok: true });
    }
  });

  app.get('/api/workspace/me', requireUser, async (req, res) => {
    const badges = { messages:0, approvals:0 };
    try{
      const dmUser = await db.prepare('SELECT id FROM dm_users WHERE LOWER(email)=?').get(String(req.workspaceUser.email || '').toLowerCase());
      if(dmUser){
        const unread = await db.prepare('SELECT COALESCE(SUM(user_unread),0) AS n FROM dm_conversations WHERE user_id=?').get(dmUser.id);
        badges.messages = Math.max(0, Number(unread?.n || 0));
      }
    }catch{}
    try{
      const project = await db.prepare('SELECT id FROM workspace_projects WHERE user_id=?').get(req.workspaceUser.id);
      if(project){
        const pending = await db.prepare("SELECT COUNT(*) AS n FROM workspace_approvals WHERE project_id=? AND status='pending'").get(project.id);
        badges.approvals = Math.max(0, Number(pending?.n || 0));
      }
    }catch{}
    return res.json({ ok: true, user: req.workspaceUser, badges });
  });

  app.get('/api/workspace/admin/overview', requireUser, requireAdmin, async (req, res) => {
    try{
      const cutoff = sqlTimestamp(new Date(Date.now() - 7 * 24 * 60 * 60 * 1000));
      const total = await db.prepare('SELECT COUNT(*) AS n FROM workspace_users').get();
      const verified = await db.prepare('SELECT COUNT(*) AS n FROM workspace_users WHERE email_verified_at IS NOT NULL').get();
      const admins = await db.prepare("SELECT COUNT(*) AS n FROM workspace_users WHERE role='admin'").get();
      const recent = await db.prepare('SELECT COUNT(*) AS n FROM workspace_users WHERE created_at >= ?').get(cutoff);
      const users = await db.prepare(
        `SELECT id,name,email,role,email_verified_at,google_id,avatar_url,created_at,last_login
         FROM workspace_users ORDER BY id DESC LIMIT 100`
      ).all();
      return res.json({
        ok: true,
        stats: {
          total_users: Number(total?.n || 0),
          verified_users: Number(verified?.n || 0),
          unverified_users: Math.max(0, Number(total?.n || 0) - Number(verified?.n || 0)),
          admin_users: Number(admins?.n || 0),
          new_users_7d: Number(recent?.n || 0)
        },
        users: users.map(publicWorkspaceUser)
      });
    }catch(error){
      console.error('workspace admin overview failed:', error.message);
      return res.status(500).json({ error: 'Could not load Workspace accounts.' });
    }
  });

  app.get('/workspace/auth/google', workspaceAuthLimiter, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const config = dmGoogleConfig(env, `${publicSite}/auth/google/callback`);
    if(!config.configured) return authErrorRedirect(res, 'google_unavailable');
    try{
      const nonce = crypto.randomBytes(24).toString('hex');
      const state = jwt.sign({ kind: 'ws_oauth_state', nonce }, secret, { expiresIn: 600 });
      res.cookie(WS_OAUTH_COOKIE, nonce, oauthCookieOptions(req));
      return res.redirect(302, buildGoogleAuthUrl({ clientId: config.clientId, redirectUri: config.redirectUri, state }));
    }catch(error){
      console.error('workspace google start failed:', error.message);
      return authErrorRedirect(res, 'google_failed');
    }
  });

  app.get('/auth/google/callback', async (req, res, next) => {
    const stateRaw = String(req.query.state || '');
    let decoded = null;
    try{ decoded = jwt.decode(stateRaw); }catch{}
    if(decoded && decoded.kind === 'dm_oauth_state') return next();
    const cookieNonce = String(req.cookies?.[WS_OAUTH_COOKIE] || '');
    if(!cookieNonce && (!decoded || decoded.kind !== 'ws_oauth_state')) return next();
    res.set('Cache-Control', 'no-store');
    res.clearCookie(WS_OAUTH_COOKIE, { secure: cookieSecure(req), path: '/auth/google', httpOnly: true, sameSite: 'lax' });
    let state = null;
    try{
      state = jwt.verify(stateRaw, secret, { algorithms: ['HS256'] });
      if(!state || state.kind !== 'ws_oauth_state' || !state.nonce || !timingSafeEqualString(state.nonce, cookieNonce)) state = null;
    }catch{ state = null; }
    if(!state) return authErrorRedirect(res, 'google_state');
    if(req.query.error){
      return authErrorRedirect(res, String(req.query.error) === 'access_denied' ? 'google_cancelled' : 'google_failed');
    }
    const code = String(req.query.code || '');
    if(!code) return authErrorRedirect(res, 'google_failed');
    const config = dmGoogleConfig(env, `${publicSite}/auth/google/callback`);
    if(!config.configured) return authErrorRedirect(res, 'google_unavailable');
    try{
      const profile = await exchangeGoogleCode({ code, clientId: config.clientId, clientSecret: config.clientSecret, redirectUri: config.redirectUri });
      const validProfile = validateGoogleProfile(profile);
      const user = await linkOrCreateGoogleUser(validProfile);
      const now = new Date().toISOString();
      await db.prepare('UPDATE workspace_users SET last_login=? WHERE id=?').run(now, user.id);
      const { rawSession, rawCsrf } = await createSession(req, user.id);
      setSessionCookies(req, res, rawSession, rawCsrf);
      return res.redirect(302, '/workspace');
    }catch(error){
      console.error('workspace google callback failed:', error.message);
      const known = ['google_email_unverified', 'google_account_conflict', 'google_profile_invalid', 'google_verify_first'];
      return authErrorRedirect(res, known.includes(error.code) ? error.code : 'google_failed');
    }
  });

  const projectApi = registerWorkspaceProjectRoutes({
    app, db, siteUrl: publicSite, env, brandName, secret, requireUser, requireCsrf, requireAdmin,
    publicWorkspaceUser, issueToken, sendWorkspaceEmail, sendGmailRaw, devTokens,
    normalizeEmail: normalizeWorkspaceEmail, hashPassword: hashWorkspacePassword, validatePassword: validateWorkspacePassword,
    dmBridge
  });

  // Called after a plan deposit order is marked paid: auto-onboard the buyer
  // into the Workspace, send the set-password invite and attach the schedule.
  async function onPlanDepositPaid(order){
    try{
      const snap = snapshotFromOrder(order);
      if(!snap) return null;
      const email = normalizeWorkspaceEmail(order.customer_email);
      if(!email){ console.error('workspace onboarding skipped: order has no valid email', order.order_ref || ''); return null; }
      let user = await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(email);
      let inviteUrl = '';
      let inviteSent = false;
      const name = String(order.customer_name || '').trim().slice(0, 120) || email.split('@')[0];
      if(!user){
        try{
          await db.prepare("INSERT INTO workspace_users (name,email,password_hash,role,email_verified_at,created_at) VALUES (?,?,?,?,?,?)")
            .run(name, email, '', 'client', null, new Date().toISOString());
        }catch(error){
          if(!/unique|duplicate/i.test(error.message || '')) throw error;
        }
        user = await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(email);
      }
      if(user && !user.email_verified_at && !String(user.password_hash || '')){
        const raw = await issueToken(user.id, 'password_reset', 7 * 24 * 60 * 60 * 1000);
        inviteUrl = `${publicSite}/workspace/reset/${encodeURIComponent(raw)}`;
        try{
          const deposit = snap.milestones.find((m) => m.key === 'deposit');
          const depositText = formatUsd(deposit?.amount_cents || 0);
          const remaining = snap.milestones.filter((m) => m.key !== 'deposit').map((m) => `${m.label}: ${m.percent}%`).join(', ');
          await sendWorkspaceEmail({
            to: user.email,
            subject: `Your ${brandName} Client Workspace is ready`,
            html: `<div style="font-family:Inter,Arial,sans-serif;line-height:1.6;color:#101a3a"><h2>Your Client Workspace is ready</h2><p>Hi ${escapeHtml(name)}, we received your ${escapeHtml(depositText)} deposit for the ${escapeHtml(snap.plan_name)}. Your project is now in your Client Workspace.</p><p>Set your password to see your build stages, next steps and payment schedule${remaining ? ` (${escapeHtml(remaining)})` : ''}.</p><p><a href="${escapeHtml(inviteUrl)}" style="display:inline-block;background:#c8323e;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none;font-weight:700">Set your password</a></p><p>This link expires in 7 days.</p></div>`,
            text: `Hi ${name}, we received your ${depositText} deposit for the ${snap.plan_name}. Set your password to open your Client Workspace: ${inviteUrl}\n\nThis link expires in 7 days.`,
            brandName, sendGmailRaw, env
          });
          inviteSent = true;
        }catch(error){
          console.error('workspace onboarding invite email failed:', error.message);
        }
      }
      const project = user ? await projectApi.applyOrderScheduleToProject(user.id, order) : null;
      return { userId: user?.id || null, projectId: project?.id || null, invite_sent: inviteSent, ...(devTokens && inviteUrl ? { invite_url: inviteUrl } : {}) };
    }catch(error){
      console.error('workspace onboarding from paid plan order failed:', error.message);
      return null;
    }
  }

  async function onPlanMilestonePaid(order){
    try{
      return await projectApi.markMilestonePaidFromOrder(order);
    }catch(error){
      console.error('workspace milestone payment update failed:', error.message);
      return null;
    }
  }

  return { loadSession, loadMainAdminSession, csrfMatches, clearSessionCookies, sendPage, onPlanDepositPaid, onPlanMilestonePaid };
}
