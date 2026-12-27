import crypto from 'crypto';
import express from 'express';
import {
  PLAN_KEYS, PLAN_NAMES, normalizePlanKey, buildScheduleSnapshot, parseScheduleSnapshot, snapshotFromOrder,
  getProjectMilestones, serializeMilestone, scheduleSummary, refreshMilestoneDue, ensureProjectMilestones,
  markMilestonePaid, refreshMilestoneStatusAfterPayment, blockingMilestoneUnpaid, formatUsd
} from './workspace-payments.js';

const STAGE_DEFS = [
  { key: 'niche', title: 'Choose Your Niche', description: 'Pick a validated niche, audience and product direction for your store.' },
  { key: 'products', title: 'Products Listing', description: 'Product shortlist, supplier options, pricing and margin checks.' },
  { key: 'design', title: 'Store Design & Build', description: 'Theme setup, design, pages, copywriting and product uploads.' },
  { key: 'suppliers', title: 'Suppliers & Payments', description: 'Supplier connections, shipping profiles, payment gateways and test orders.' },
  { key: 'launch', title: 'Testing & Launch', description: 'Final quality checks, launch and handover walkthrough.' }
];

const HANDOVER_DEFAULTS = [
  { title: 'Domain connected and DNS verified', description: 'Store domain points to the live store with SSL active.', category: 'launch' },
  { title: 'Payments tested and live', description: 'Payment gateway is live and a test checkout has completed successfully.', category: 'launch' },
  { title: 'Suppliers and shipping configured', description: 'Winning products are linked to suppliers with shipping rates and processing times set.', category: 'launch' },
  { title: 'Store ownership transferred', description: 'Client owns the domain, store account, products, content and customer data.', category: 'ownership' },
  { title: 'Walkthrough recording delivered', description: 'Loom walkthrough covering orders, products, discounts and basic operations.', category: 'training' }
];

const SETTINGS_DEFAULTS = {
  support_email: 'support@nexatechds.com',
  support_whatsapp: '447411200927',
  referral_reward: '10% off your next project',
  default_support_days: '30',
  default_revision_limit: '2',
  contract_scope_template: 'Nexatech will research, design, build and test the agreed dropshipping store, connect the approved suppliers and payment methods, and hand over full ownership of the store account, domain, content and customer data.',
  contract_timeline_template: 'Work begins once this agreement is accepted and the agreed deposit is received. Most builds launch within 7 to 14 business days, subject to timely client feedback, approvals and third-party account verification.',
  contract_refund_template: 'Deposits cover work started and are non-refundable once product research and store build have begun. Any refund request is reviewed against work completed at the date of the request. Nothing in this agreement limits rights you have under applicable consumer law.'
};

const ONBOARDING_FIELDS = ['business_name', 'niche', 'budget', 'target_country', 'brand_direction', 'liked_stores', 'product_interests', 'goals', 'existing_store_url', 'notes'];
const FILE_MAX_BYTES = 10 * 1024 * 1024;
const FILE_TYPES = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.odt': 'application/vnd.oasis.opendocument.text',
  '.ods': 'application/vnd.oasis.opendocument.spreadsheet',
  '.rtf': 'application/rtf'
};
const APPROVAL_STATUSES = new Set(['pending', 'approved', 'rejected', 'changes_requested']);
const STAGE_STATUSES = new Set(['pending', 'in_progress', 'completed', 'blocked']);
const INVOICE_STATUSES = new Set(['draft', 'sent', 'paid', 'void']);
const TICKET_STATUSES = new Set(['open', 'in_progress', 'waiting_client', 'resolved', 'closed']);
const STORE_STATUSES = new Set(['requested', 'submitted', 'verified', 'action_required']);
const PROJECT_STATUSES = new Set(['active', 'paused', 'launched', 'completed']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function nowIso() { return new Date().toISOString(); }

function toIso(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  let text = String(value);
  if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.test(text)) text = text.replace(' ', 'T') + 'Z';
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function text(value, max = 5000) {
  return String(value == null ? '' : value).replace(/\u0000/g, '').trim().slice(0, max);
}

function multiline(value, max = 20000) {
  return String(value == null ? '' : value).replace(/\u0000/g, '').replace(/\r\n/g, '\n').trim().slice(0, max);
}

function intValue(value, fallback = 0, min = -Infinity, max = Infinity) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function moneyToCents(value) {
  if (value === '' || value == null) return 0;
  const n = Number(String(value).replace(/[^0-9.\-]/g, ''));
  if (!Number.isFinite(n)) return 0;
  return Math.min(100000000, Math.max(0, Math.round(n * 100)));
}

function validEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return email.length <= 254 && EMAIL_RE.test(email) ? email : '';
}

function validHttpUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href.slice(0, 2000) : '';
  } catch { return ''; }
}

function dateOnly(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function parseJson(value, fallback) {
  try {
    const parsed = JSON.parse(String(value || ''));
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch { return fallback; }
}

function cleanFilename(name) {
  return String(name || 'file').replace(/[\u0000-\u001f\u007f]/g, '').split(/[\\/]/).pop()
    .replace(/[<>:"|?*]/g, '_').trim().slice(0, 180) || 'file';
}

function fileExtension(name) {
  const m = /\.([a-z0-9]+)$/i.exec(String(name || ''));
  return m ? '.' + m[1].toLowerCase() : '';
}

function parseFilePayload(payload = {}) {
  const name = cleanFilename(payload.name);
  const ext = fileExtension(name);
  const mime = FILE_TYPES[ext];
  if (!mime) return { error: 'Unsupported file type. Upload a PDF, image, Office document, text or CSV file.' };
  const raw = String(payload.data_base64 || payload.data || '').replace(/^data:[^;]*;base64,/i, '').replace(/\s+/g, '');
  if (!raw) return { error: 'Choose a file to upload.' };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return { error: 'The file data is invalid.' };
  const size = Buffer.from(raw, 'base64').length;
  const declared = Number(payload.size) || 0;
  if (size <= 0) return { error: 'The file is empty.' };
  if (size > FILE_MAX_BYTES || declared > FILE_MAX_BYTES) return { error: 'That file is too large. The maximum is 10MB per upload.' };
  if (declared > 0 && Math.abs(declared - size) > 1024) return { error: 'The uploaded file size did not match. Please try again.' };
  return { name, mime, size, content_base64: raw };
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function money(cents, currency = 'USD') {
  const value = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: /^[A-Z]{3}$/.test(currency) ? currency : 'USD' }).format(value);
  } catch { return `$${value.toFixed(2)}`; }
}

function pdfEscape(value) {
  return String(value == null ? '' : value).replace(/[^\x20-\x7e]/g, '?').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildPdf(lines) {
  const safeLines = lines.slice(0, 55).map((line) => String(line == null ? '' : line).slice(0, 110));
  const content = ['BT', '/F1 11 Tf', '50 780 Td', '16 TL'];
  safeLines.forEach((line, index) => {
    const size = index === 0 ? 20 : index === 1 ? 11 : 10;
    content.push(`/F1 ${size} Tf`, `(${pdfEscape(line)}) Tj`, 'T*');
  });
  content.push('ET');
  const stream = content.join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj, i) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

export function registerWorkspaceProjectRoutes({ app, db, siteUrl, env = process.env, brandName = 'Nexatech Dropshipping', secret, requireUser, requireCsrf, requireAdmin, publicWorkspaceUser, issueToken, sendWorkspaceEmail, sendGmailRaw, devTokens, normalizeEmail, hashPassword, validatePassword, dmBridge = {} }) {
  const publicSite = String(siteUrl || '').trim().replace(/\/+$/, '');
  const largeJson = express.json({ limit: '16mb' });

  function fileSecret() { return crypto.createHash('sha256').update(String(secret) + ':workspace-files').digest(); }
  function fileSig(id, exp) { return crypto.createHmac('sha256', fileSecret()).update(`${id}:${exp}`).digest('base64url'); }
  function signedFileUrl(id) {
    const exp = Date.now() + 15 * 60 * 1000;
    return `/api/workspace/files/${id}/download?exp=${exp}&sig=${fileSig(id, exp)}`;
  }
  function fileOut(row) {
    const hasContent = !!row.content_base64;
    return {
      id: row.id,
      name: row.name || 'file',
      mime: row.mime || 'application/octet-stream',
      size: Number(row.size) || 0,
      category: row.category || 'document',
      uploaded_by_role: row.uploaded_by_role || 'admin',
      description: row.description || '',
      url: hasContent ? signedFileUrl(row.id) : (row.url || ''),
      has_file: hasContent,
      created_at: toIso(row.created_at)
    };
  }

  function cleanOnboarding(input = {}) {
    const out = {};
    for (const key of ONBOARDING_FIELDS) {
      const max = key === 'notes' || key === 'goals' ? 4000 : 1500;
      out[key] = multiline(input[key], max);
    }
    return out;
  }

  function onboardingComplete(data) {
    return !!(data.niche && data.budget && data.target_country);
  }

  async function getSettings() {
    const rows = await db.prepare('SELECT key,value FROM workspace_settings').all();
    const stored = {};
    for (const row of rows) stored[row.key] = row.value;
    return { ...SETTINGS_DEFAULTS, ...stored };
  }

  async function addTimeline(projectId, { type = 'update', title, body = '', visible = 1, actorId = null }) {
    const t = text(title, 240);
    if (!t) return;
    await db.prepare('INSERT INTO workspace_timeline (project_id,type,title,body,visible_to_client,created_by_id,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(projectId, text(type, 40) || 'update', t, multiline(body, 4000), visible ? 1 : 0, actorId || null, nowIso());
  }

  async function addActivity(projectId, actorId, action, detail = '') {
    await db.prepare('INSERT INTO workspace_activity (project_id,actor_id,action,detail,created_at) VALUES (?,?,?,?,?)')
      .run(projectId, actorId || null, text(action, 120) || 'updated', multiline(detail, 2000), nowIso());
  }

  async function ensureStages(projectId) {
    // Migrate legacy 4-stage projects (research, build, suppliers, launch) to
    // the 5-stage build flow in place so statuses, notes and timestamps survive.
    const legacyResearch = await db.prepare("SELECT * FROM workspace_stages WHERE project_id=? AND stage_key='research'").get(projectId);
    const nicheRow = await db.prepare("SELECT * FROM workspace_stages WHERE project_id=? AND stage_key='niche'").get(projectId);
    if (legacyResearch) {
      if (!nicheRow) {
        await db.prepare("UPDATE workspace_stages SET stage_key='niche', title=?, description=?, sort_order=0, updated_at=? WHERE id=?")
          .run(STAGE_DEFS[0].title, STAGE_DEFS[0].description, nowIso(), legacyResearch.id);
      } else {
        if (legacyResearch.admin_note && !(nicheRow.admin_note || '').trim()) {
          await db.prepare('UPDATE workspace_stages SET admin_note=?, updated_at=? WHERE id=?').run(legacyResearch.admin_note, nowIso(), nicheRow.id);
        }
        await db.prepare('DELETE FROM workspace_stages WHERE id=?').run(legacyResearch.id);
      }
    }
    const legacyBuild = await db.prepare("SELECT * FROM workspace_stages WHERE project_id=? AND stage_key='build'").get(projectId);
    const designRow = await db.prepare("SELECT * FROM workspace_stages WHERE project_id=? AND stage_key='design'").get(projectId);
    if (legacyBuild) {
      if (!designRow) {
        await db.prepare("UPDATE workspace_stages SET stage_key='design', title=?, description=?, sort_order=2, updated_at=? WHERE id=?")
          .run(STAGE_DEFS[2].title, STAGE_DEFS[2].description, nowIso(), legacyBuild.id);
      } else {
        if (legacyBuild.admin_note && !(designRow.admin_note || '').trim()) {
          await db.prepare('UPDATE workspace_stages SET admin_note=?, updated_at=? WHERE id=?').run(legacyBuild.admin_note, nowIso(), designRow.id);
        }
        await db.prepare('DELETE FROM workspace_stages WHERE id=?').run(legacyBuild.id);
      }
    }
    for (let i = 0; i < STAGE_DEFS.length; i++) {
      const def = STAGE_DEFS[i];
      const existing = await db.prepare('SELECT * FROM workspace_stages WHERE project_id=? AND stage_key=?').get(projectId, def.key);
      if (!existing) {
        let status = 'pending';
        let startedAt = null;
        let completedAt = null;
        if (def.key === 'products' && legacyBuild) {
          status = legacyBuild.status === 'completed' ? 'completed' : legacyBuild.status === 'in_progress' ? 'in_progress' : 'pending';
          startedAt = legacyBuild.started_at || null;
          completedAt = status === 'completed' ? (legacyBuild.completed_at || legacyBuild.started_at || nowIso()) : null;
        }
        await db.prepare('INSERT INTO workspace_stages (project_id,stage_key,title,description,status,sort_order,started_at,completed_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(projectId, def.key, def.title, def.description, status, i, startedAt, completedAt, nowIso());
      } else if (Number(existing.sort_order) !== i) {
        await db.prepare('UPDATE workspace_stages SET sort_order=? WHERE id=?').run(i, existing.id);
      }
    }
  }

  async function ensureOnboarding(projectId) {
    let row = await db.prepare('SELECT * FROM workspace_onboarding WHERE project_id=?').get(projectId);
    if (!row) {
      await db.prepare('INSERT INTO workspace_onboarding (project_id,data_json,updated_at) VALUES (?,?,?)').run(projectId, '{}', nowIso());
      row = await db.prepare('SELECT * FROM workspace_onboarding WHERE project_id=?').get(projectId);
    }
    return row;
  }

  async function ensureHandoverDefaults(projectId, actorId) {
    const count = await db.prepare('SELECT COUNT(*) AS n FROM workspace_handover_items WHERE project_id=?').get(projectId);
    if (Number(count?.n || 0) > 0) return;
    const seeded = await db.prepare("SELECT id FROM workspace_activity WHERE project_id=? AND action='handover_defaults_seeded' LIMIT 1").get(projectId);
    if (seeded) return;
    const now = nowIso();
    for (let i = 0; i < HANDOVER_DEFAULTS.length; i++) {
      const item = HANDOVER_DEFAULTS[i];
      await db.prepare('INSERT INTO workspace_handover_items (project_id,title,description,category,status,sort_order,updated_at) VALUES (?,?,?,?,?,?,?)')
        .run(projectId, item.title, item.description, item.category, 'pending', i + 1, now);
    }
    await addActivity(projectId, actorId || null, 'handover_defaults_seeded', 'Default launch checklist created');
  }

  async function newReferralCode() {
    for (let i = 0; i < 8; i++) {
      const code = 'NX' + crypto.randomBytes(3).toString('hex').toUpperCase();
      const exists = await db.prepare('SELECT id FROM workspace_projects WHERE referral_code=?').get(code);
      if (!exists) return code;
    }
    return 'NX' + Date.now().toString(36).toUpperCase();
  }

  async function ensureProject(userId) {
    let project = await db.prepare('SELECT * FROM workspace_projects WHERE user_id=?').get(userId);
    if (!project) {
      const code = await newReferralCode();
      const settings = await getSettings();
      const supportDays = intValue(settings.default_support_days, 30, 0, 3650);
      const revisionLimit = intValue(settings.default_revision_limit, 2, 0, 100);
      try {
        await db.prepare('INSERT INTO workspace_projects (user_id,status,referral_code,support_days,revision_limit,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
          .run(userId, 'active', code, supportDays, revisionLimit, nowIso(), nowIso());
      } catch (error) {
        if (!/unique|duplicate/i.test(error.message || '')) throw error;
      }
      project = await db.prepare('SELECT * FROM workspace_projects WHERE user_id=?').get(userId);
    }
    if (!project.referral_code) {
      project.referral_code = await newReferralCode();
      await db.prepare('UPDATE workspace_projects SET referral_code=?, updated_at=? WHERE id=?').run(project.referral_code, nowIso(), project.id);
    }
    await ensureStages(project.id);
    await ensureOnboarding(project.id);
    await ensureHandoverDefaults(project.id, userId);
    return project;
  }

  async function ensureUser(userId) {
    return db.prepare('SELECT * FROM workspace_users WHERE id=?').get(userId);
  }

  function supportState(project) {
    const done = !!project.handover_completed_at;
    const startIso = toIso(project.handover_completed_at);
    const days = intValue(project.support_days, 30, 0, 3650);
    if (!done || !startIso) return { open: false, started_at: null, expires_at: null, remaining_days: 0, total_days: days };
    const expires = new Date(new Date(startIso).getTime() + days * 86400000);
    const remaining = Math.max(0, Math.ceil((expires.getTime() - Date.now()) / 86400000));
    return { open: remaining > 0, started_at: startIso, expires_at: expires.toISOString(), remaining_days: remaining, total_days: days };
  }

  function daysRemaining(project) {
    const launch = dateOnly(project.launch_date);
    if (!launch) return null;
    const target = new Date(launch + 'T23:59:59Z').getTime();
    return Math.ceil((target - Date.now()) / 86400000);
  }

  async function contractBlocks(project) {
    if (!Number(project.contract_required)) return false;
    const contract = await db.prepare('SELECT status FROM workspace_contracts WHERE project_id=?').get(project.id);
    return !contract || contract.status !== 'signed';
  }

  function invoicesByMilestone(invoices) {
    const map = new Map();
    for (const inv of invoices || []) {
      const mid = Number(inv.milestone_id) || 0;
      if (!mid || inv.status === 'void') continue;
      if (!map.has(mid)) map.set(mid, inv);
    }
    return map;
  }

  function milestoneOut(project, row, invoiceMap, { adminPdf = false } = {}) {
    const out = serializeMilestone(row, project);
    const inv = invoiceMap?.get(Number(row.id));
    if (inv) {
      out.invoice_id = inv.id;
      out.invoice_number = inv.number;
      out.invoice_status = inv.status;
      out.invoice_pdf_url = adminPdf ? `/api/workspace/admin/invoices/${inv.id}/pdf` : `/api/workspace/invoices/${inv.id}/pdf`;
    }
    return out;
  }

  async function applyOrderScheduleToProject(userId, order) {
    if (!userId || !order) return null;
    const snap = snapshotFromOrder(order);
    if (!snap) return null;
    const project = await ensureProject(userId);
    let rows = await getProjectMilestones(db, project.id);
    const created = !rows.length;
    if (created) {
      rows = await ensureProjectMilestones(db, project, { snapshot: snap, paidOrder: order });
      if (!rows.length) return project;
      const now = nowIso();
      await db.prepare('UPDATE workspace_projects SET package_name=?, package_price_cents=?, currency=?, source_order_id=COALESCE(source_order_id, ?), updated_at=? WHERE id=?')
        .run(String(project.package_name || '').trim() || snap.plan_name, snap.total_cents, 'USD', order.id || null, now, project.id);
      await addTimeline(project.id, { type: 'payment', title: 'Payment schedule created', body: `${snap.plan_name}: ${snap.milestones.map((m) => `${m.label} ${m.percent}%`).join(' · ')}`, actorId: null });
      await addActivity(project.id, null, 'payment_schedule_created', `${snap.plan_name} (${formatUsd(snap.total_cents)})`);
      if (String(order.status || '') === 'paid') {
        const deposit = snap.milestones.find((m) => m.key === 'deposit');
        await addActivity(project.id, null, 'milestone_paid', `Deposit: ${formatUsd(deposit?.amount_cents || 0)} (${order.order_ref})`);
      }
    } else {
      const now = nowIso();
      if (!project.plan_key) {
        await db.prepare('UPDATE workspace_projects SET plan_key=?, updated_at=? WHERE id=?').run(snap.plan_key, now, project.id);
      }
      if (String(order.status || '') === 'paid') {
        const deposit = rows.find((r) => r.milestone_key === 'deposit');
        if (deposit && deposit.status !== 'paid') {
          const res = await markMilestonePaid(db, deposit, { orderRef: order.order_ref, method: 'flutterwave', paidAt: order.paid_at });
          if (res.changed) {
            await refreshMilestoneStatusAfterPayment(db, project.id, deposit.label, deposit.amount_cents, 'Flutterwave');
            await addActivity(project.id, null, 'milestone_paid', `${deposit.label}: ${formatUsd(deposit.amount_cents)} (${order.order_ref})`);
          }
        }
      }
    }
    return project;
  }

  async function markMilestonePaidFromOrder(order) {
    if (!order || String(order.kind || '').toLowerCase() !== 'plan_milestone') return null;
    const itemRef = String(order.item_ref || '');
    const sep = itemRef.indexOf(':');
    if (sep <= 0) return null;
    const projectId = intValue(itemRef.slice(0, sep), 0, 1);
    const key = itemRef.slice(sep + 1).trim();
    const project = projectId ? await db.prepare('SELECT * FROM workspace_projects WHERE id=?').get(projectId) : null;
    if (!project || !key) return null;
    const row = await db.prepare('SELECT * FROM workspace_payment_milestones WHERE project_id=? AND milestone_key=?').get(project.id, key);
    if (!row) return null;
    const res = await markMilestonePaid(db, row, { orderRef: order.order_ref, method: 'flutterwave', paidAt: order.paid_at });
    if (res.changed) {
      await refreshMilestoneStatusAfterPayment(db, project.id, row.label, row.amount_cents, 'Flutterwave');
      await addActivity(project.id, null, 'milestone_paid', `${row.label}: ${formatUsd(row.amount_cents)} (${order.order_ref})`);
      try {
        await db.prepare("UPDATE orders SET status='cancelled' WHERE kind='plan_milestone' AND item_ref=? AND status='pending' AND order_ref<>?").run(itemRef, order.order_ref);
      } catch {}
    }
    return { projectId: project.id, projectUserId: project.user_id, key, changed: res.changed, alreadyPaid: !res.changed };
  }

  async function loadTickets(projectId) {
    const tickets = await db.prepare('SELECT * FROM workspace_tickets WHERE project_id=? ORDER BY id DESC').all(projectId);
    const replies = await db.prepare('SELECT * FROM workspace_ticket_replies WHERE project_id=? ORDER BY id ASC').all(projectId);
    const byTicket = new Map();
    for (const reply of replies) {
      if (!byTicket.has(reply.ticket_id)) byTicket.set(reply.ticket_id, []);
      byTicket.get(reply.ticket_id).push({ id: reply.id, author_role: reply.author_role, body: reply.body, created_at: toIso(reply.created_at) });
    }
    return tickets.map((ticket) => ({
      id: ticket.id, subject: ticket.subject, category: ticket.category, priority: ticket.priority, status: ticket.status,
      created_at: toIso(ticket.created_at), updated_at: toIso(ticket.updated_at), closed_at: toIso(ticket.closed_at),
      replies: byTicket.get(ticket.id) || []
    }));
  }

  async function buildClientData(user) {
    const project = await ensureProject(user.id);
    const settings = await getSettings();
    const stages = await db.prepare('SELECT * FROM workspace_stages WHERE project_id=? ORDER BY sort_order ASC, id ASC').all(project.id);
    const onboardingRow = await ensureOnboarding(project.id);
    const onboarding = parseJson(onboardingRow.data_json, {});
    const approvals = await db.prepare('SELECT * FROM workspace_approvals WHERE project_id=? ORDER BY id DESC').all(project.id);
    const files = await db.prepare('SELECT id,project_id,uploaded_by_role,category,name,mime,size,content_base64,url,description,created_at FROM workspace_files WHERE project_id=? ORDER BY id DESC').all(project.id);
    const timeline = await db.prepare('SELECT id,type,title,body,created_at FROM workspace_timeline WHERE project_id=? AND visible_to_client=1 ORDER BY created_at DESC, id DESC LIMIT 200').all(project.id);
    const invoices = await db.prepare('SELECT * FROM workspace_invoices WHERE project_id=? ORDER BY id DESC').all(project.id);
    const contract = await db.prepare('SELECT * FROM workspace_contracts WHERE project_id=?').get(project.id);
    const storeAccess = await db.prepare('SELECT * FROM workspace_store_access WHERE project_id=?').get(project.id);
    const handover = await db.prepare('SELECT * FROM workspace_handover_items WHERE project_id=? ORDER BY sort_order ASC, id ASC').all(project.id);
    const tickets = await loadTickets(project.id);
    const support = supportState(project);
    const learnRows = await db.prepare('SELECT id,title,description,category,kind,url,content,sort_order FROM workspace_learn_resources WHERE published=1 ORDER BY sort_order ASC, id ASC').all();
    const review = await db.prepare('SELECT * FROM workspace_reviews WHERE project_id=?').get(project.id);
    const invoicePaidCents = invoices.filter((inv) => inv.status === 'paid').reduce((sum, inv) => sum + (Number(inv.amount_cents) || 0), 0);
    const invoiceInvoicedCents = invoices.filter((inv) => inv.status !== 'void' && inv.status !== 'draft').reduce((sum, inv) => sum + (Number(inv.amount_cents) || 0), 0);
    const milestoneRows = await refreshMilestoneDue(db, project, { approvals });
    const invoiceMap = invoicesByMilestone(invoices);
    const milestoneList = milestoneRows.map((row) => milestoneOut(project, row, invoiceMap));
    const scheduled = milestoneRows.length > 0;
    const paySummary = scheduleSummary(milestoneRows, Number(project.package_price_cents) || invoiceInvoicedCents, invoicePaidCents);
    const totalCents = paySummary.total_cents;
    const paidCents = paySummary.paid_cents;
    const current = stages.find((s) => s.status === 'in_progress') || stages.find((s) => s.status !== 'completed') || stages[stages.length - 1] || null;
    const handoverDone = !!project.handover_completed_at;
    const nextDue = scheduled ? (milestoneList.find((m) => m.status === 'due') || milestoneList.find((m) => m.status === 'upcoming') || null) : null;
    return {
      ok: true,
      project: {
        id: project.id, package_name: project.package_name || '', package_price_cents: Number(project.package_price_cents) || 0,
        currency: project.currency || 'USD', plan_key: project.plan_key || '',
        start_date: dateOnly(project.start_date), launch_date: dateOnly(project.launch_date),
        support_days: intValue(project.support_days, 30, 0, 3650), revision_limit: intValue(project.revision_limit, 2, 0, 100),
        revisions_used: intValue(project.revisions_used, 0, 0, 100), contract_required: !!Number(project.contract_required),
        status: project.status || 'active', handover_completed_at: toIso(project.handover_completed_at), days_remaining: daysRemaining(project),
        current_stage: current ? { key: current.stage_key, title: current.title, status: current.status } : null,
        referral_code: project.referral_code || '', referral_link: project.referral_code ? `${publicSite}/?ref=${encodeURIComponent(project.referral_code)}` : '',
        created_at: toIso(project.created_at), updated_at: toIso(project.updated_at)
      },
      summary: {
        total_cents: totalCents, paid_cents: paidCents, balance_cents: paySummary.balance_cents,
        payment_due: !!paySummary.payment_due, payment_due_cents: Number(paySummary.due_cents) || 0,
        handover_blocked: !!paySummary.handover_blocked, payment_scheduled: scheduled,
        pending_approvals: approvals.filter((a) => a.status === 'pending').length,
        open_tickets: tickets.filter((t) => !['resolved', 'closed'].includes(t.status)).length,
        onboarding_complete: !!onboardingRow.completed_at, handover_done: handoverDone,
        handover_completed: handover.filter((i) => i.status === 'completed').length, handover_total: handover.length
      },
      payments: {
        scheduled, plan_key: project.plan_key || '', plan_name: project.package_name || '',
        currency: 'USD', total_cents: totalCents, paid_cents: paidCents, balance_cents: paySummary.balance_cents,
        due_cents: Number(paySummary.due_cents) || 0, payment_due: !!paySummary.payment_due,
        handover_blocked: !!paySummary.handover_blocked, next_due: nextDue, milestones: milestoneList
      },
      stages: stages.map((s) => ({
        id: s.id, key: s.stage_key, title: s.title, description: s.description || '', status: s.status, admin_note: s.admin_note || '',
        sort_order: Number(s.sort_order) || 0, started_at: toIso(s.started_at), completed_at: toIso(s.completed_at), updated_at: toIso(s.updated_at)
      })),
      onboarding: { data: onboarding, fields: ONBOARDING_FIELDS, complete: onboardingComplete(onboarding), completed_at: toIso(onboardingRow.completed_at), updated_at: toIso(onboardingRow.updated_at) },
      approvals: approvals.map((a) => ({
        id: a.id, kind: a.kind, title: a.title, description: a.description || '', preview_url: a.preview_url || '', meta: parseJson(a.meta_json, {}),
        status: a.status, client_comment: a.client_comment || '', admin_response: a.admin_response || '',
        created_at: toIso(a.created_at), updated_at: toIso(a.updated_at), decided_at: toIso(a.decided_at)
      })),
      files: files.map(fileOut),
      timeline: timeline.map((t) => ({ id: t.id, type: t.type, title: t.title, body: t.body || '', created_at: toIso(t.created_at) })),
      invoices: invoices.map((inv) => ({
        id: inv.id, number: inv.number, description: inv.description || '', amount_cents: Number(inv.amount_cents) || 0,
        currency: inv.currency || 'USD', status: inv.status, due_date: dateOnly(inv.due_date), issued_at: toIso(inv.issued_at),
        paid_at: toIso(inv.paid_at), payment_method: inv.payment_method || '', notes: inv.notes || '', milestone_id: inv.milestone_id || null,
        created_at: toIso(inv.created_at), pdf_url: `/api/workspace/invoices/${inv.id}/pdf`
      })),
      contract: contract ? {
        id: contract.id, title: contract.title || 'Client Services Agreement', scope: contract.scope || '', timeline: contract.timeline || '',
        refund_policy: contract.refund_policy || '', status: contract.status || 'draft', prepared_at: toIso(contract.prepared_at),
        signed_name: contract.signed_name || '', signed_email: contract.signed_email || '', signed_at: toIso(contract.signed_at), updated_at: toIso(contract.updated_at)
      } : null,
      store_access: storeAccess ? {
        id: storeAccess.id, store_url: storeAccess.store_url || '', platform: storeAccess.platform || '', collaborator_email: storeAccess.collaborator_email || '',
        status: storeAccess.status || 'requested', admin_note: storeAccess.admin_note || '', client_note: storeAccess.client_note || '',
        requested_at: toIso(storeAccess.requested_at), submitted_at: toIso(storeAccess.submitted_at), verified_at: toIso(storeAccess.verified_at), updated_at: toIso(storeAccess.updated_at)
      } : null,
      handover: handover.map((i) => ({
        id: i.id, title: i.title, description: i.description || '', category: i.category || 'launch', status: i.status,
        sort_order: Number(i.sort_order) || 0, completed_at: toIso(i.completed_at), updated_at: toIso(i.updated_at)
      })),
      support: { ...support, email: settings.support_email, whatsapp: settings.support_whatsapp, tickets },
      learn: {
        locked: !handoverDone,
        resources: handoverDone ? learnRows.map((r) => ({
          id: r.id, title: r.title, description: r.description || '', category: r.category || 'getting-started', kind: r.kind || 'guide',
          url: r.url || '', content: r.content || '', sort_order: Number(r.sort_order) || 0
        })) : []
      },
      referral: {
        unlocked: handoverDone, code: project.referral_code || '',
        link: project.referral_code ? `${publicSite}/?ref=${encodeURIComponent(project.referral_code)}` : '', reward: settings.referral_reward
      },
      review: review ? {
        id: review.id, rating: Number(review.rating) || 0, testimonial: review.testimonial || '', display_name: review.display_name || '',
        portfolio_permission: !!Number(review.portfolio_permission), status: review.status || 'submitted',
        created_at: toIso(review.created_at), updated_at: toIso(review.updated_at)
      } : null,
      settings: { support_email: settings.support_email, support_whatsapp: settings.support_whatsapp, currency: project.currency || 'USD' }
    };
  }

  function clientSummary(user, project) {
    return {
      user_id: user.id, name: user.name || '', email: user.email || '', role: user.role || 'client', email_verified: !!user.email_verified_at,
      avatar_url: user.avatar_url || '', created_at: toIso(user.created_at), last_login: toIso(user.last_login), project_id: project.id,
      package_name: project.package_name || '', package_price_cents: Number(project.package_price_cents) || 0, currency: project.currency || 'USD',
      plan_key: project.plan_key || '', start_date: dateOnly(project.start_date), launch_date: dateOnly(project.launch_date), status: project.status || 'active',
      referral_code: project.referral_code || '', handover_completed_at: toIso(project.handover_completed_at)
    };
  }

  async function adminClientDetail(userId) {
    const user = await ensureUser(userId);
    if (!user) return null;
    const project = await ensureProject(userId);
    const settings = await getSettings();
    const stages = await db.prepare('SELECT * FROM workspace_stages WHERE project_id=? ORDER BY sort_order ASC, id ASC').all(project.id);
    const onboardingRow = await ensureOnboarding(project.id);
    const onboarding = parseJson(onboardingRow.data_json, {});
    const approvals = await db.prepare('SELECT * FROM workspace_approvals WHERE project_id=? ORDER BY id DESC').all(project.id);
    const files = await db.prepare('SELECT id,project_id,uploaded_by_role,category,name,mime,size,content_base64,url,description,created_at FROM workspace_files WHERE project_id=? ORDER BY id DESC').all(project.id);
    const timeline = await db.prepare('SELECT * FROM workspace_timeline WHERE project_id=? ORDER BY created_at DESC, id DESC LIMIT 300').all(project.id);
    const activity = await db.prepare('SELECT * FROM workspace_activity WHERE project_id=? ORDER BY created_at DESC, id DESC LIMIT 300').all(project.id);
    const invoices = await db.prepare('SELECT * FROM workspace_invoices WHERE project_id=? ORDER BY id DESC').all(project.id);
    const contract = await db.prepare('SELECT * FROM workspace_contracts WHERE project_id=?').get(project.id);
    const storeAccess = await db.prepare('SELECT * FROM workspace_store_access WHERE project_id=?').get(project.id);
    const handover = await db.prepare('SELECT * FROM workspace_handover_items WHERE project_id=? ORDER BY sort_order ASC, id ASC').all(project.id);
    const tickets = await loadTickets(project.id);
    const review = await db.prepare('SELECT * FROM workspace_reviews WHERE project_id=?').get(project.id);
    const support = supportState(project);
    const invoicePaidCents = invoices.filter((i) => i.status === 'paid').reduce((sum, i) => sum + (Number(i.amount_cents) || 0), 0);
    const invoiceInvoicedCents = invoices.filter((i) => i.status !== 'void' && i.status !== 'draft').reduce((sum, i) => sum + (Number(i.amount_cents) || 0), 0);
    const milestoneRows = await refreshMilestoneDue(db, project, { approvals });
    const invoiceMap = invoicesByMilestone(invoices);
    const milestoneList = milestoneRows.map((row) => milestoneOut(project, row, invoiceMap, { adminPdf: true }));
    const scheduled = milestoneRows.length > 0;
    const paySummary = scheduleSummary(milestoneRows, Number(project.package_price_cents) || invoiceInvoicedCents, invoicePaidCents);
    const totalCents = paySummary.total_cents;
    const paidCents = paySummary.paid_cents;
    let sourceLead = null;
    if (project.source_lead_id) {
      try { sourceLead = await db.prepare('SELECT id,name,email,whatsapp,preferredNiche,investmentRange,created_at FROM leads WHERE id=?').get(project.source_lead_id); }
      catch { sourceLead = null; }
    }
    let sourceOrder = null;
    if (project.source_order_id) {
      try { sourceOrder = await db.prepare('SELECT id,order_ref,item_name,amount_cents,currency,status,customer_email,created_at FROM orders WHERE id=?').get(project.source_order_id); }
      catch { sourceOrder = null; }
    }
    return {
      ok: true,
      user: publicWorkspaceUser(user) || { id: user.id, name: user.name, email: user.email, role: user.role },
      project: {
        id: project.id, user_id: project.user_id, package_name: project.package_name || '', package_price_cents: Number(project.package_price_cents) || 0,
        currency: project.currency || 'USD', plan_key: project.plan_key || '', start_date: dateOnly(project.start_date), launch_date: dateOnly(project.launch_date),
        support_days: intValue(project.support_days, 30, 0, 3650), revision_limit: intValue(project.revision_limit, 2, 0, 100),
        revisions_used: intValue(project.revisions_used, 0, 0, 100), contract_required: !!Number(project.contract_required), status: project.status || 'active',
        referral_code: project.referral_code || '', referral_link: project.referral_code ? `${publicSite}/?ref=${encodeURIComponent(project.referral_code)}` : '',
        source_lead_id: project.source_lead_id || null, source_order_id: project.source_order_id || null,
        handover_completed_at: toIso(project.handover_completed_at), days_remaining: daysRemaining(project),
        created_at: toIso(project.created_at), updated_at: toIso(project.updated_at)
      },
      summary: {
        total_cents: totalCents, paid_cents: paidCents, balance_cents: paySummary.balance_cents,
        payment_due: !!paySummary.payment_due, payment_due_cents: Number(paySummary.due_cents) || 0,
        handover_blocked: !!paySummary.handover_blocked, payment_scheduled: scheduled,
        pending_approvals: approvals.filter((a) => a.status === 'pending').length,
        open_tickets: tickets.filter((t) => !['resolved', 'closed'].includes(t.status)).length
      },
      payments: {
        scheduled, plan_key: project.plan_key || '', plan_name: project.package_name || '',
        currency: 'USD', total_cents: totalCents, paid_cents: paidCents, balance_cents: paySummary.balance_cents,
        due_cents: Number(paySummary.due_cents) || 0, payment_due: !!paySummary.payment_due,
        handover_blocked: !!paySummary.handover_blocked, milestones: milestoneList
      },
      stages: stages.map((s) => ({
        id: s.id, key: s.stage_key, title: s.title, description: s.description || '', status: s.status, admin_note: s.admin_note || '',
        sort_order: Number(s.sort_order) || 0, started_at: toIso(s.started_at), completed_at: toIso(s.completed_at), updated_at: toIso(s.updated_at)
      })),
      onboarding: { data: onboarding, complete: onboardingComplete(onboarding), completed_at: toIso(onboardingRow.completed_at), updated_at: toIso(onboardingRow.updated_at) },
      approvals: approvals.map((a) => ({
        id: a.id, kind: a.kind, title: a.title, description: a.description || '', preview_url: a.preview_url || '', meta: parseJson(a.meta_json, {}),
        status: a.status, client_comment: a.client_comment || '', admin_response: a.admin_response || '',
        created_at: toIso(a.created_at), updated_at: toIso(a.updated_at), decided_at: toIso(a.decided_at)
      })),
      files: files.map(fileOut),
      timeline: timeline.map((t) => ({ id: t.id, type: t.type, title: t.title, body: t.body || '', visible_to_client: !!Number(t.visible_to_client), created_by_id: t.created_by_id || null, created_at: toIso(t.created_at) })),
      activity: activity.map((a) => ({ id: a.id, actor_id: a.actor_id || null, action: a.action, detail: a.detail || '', created_at: toIso(a.created_at) })),
      invoices: invoices.map((inv) => ({
        id: inv.id, number: inv.number, description: inv.description || '', amount_cents: Number(inv.amount_cents) || 0, currency: inv.currency || 'USD',
        status: inv.status, due_date: dateOnly(inv.due_date), issued_at: toIso(inv.issued_at), paid_at: toIso(inv.paid_at),
        payment_method: inv.payment_method || '', notes: inv.notes || '', milestone_id: inv.milestone_id || null, created_at: toIso(inv.created_at), pdf_url: `/api/workspace/admin/invoices/${inv.id}/pdf`
      })),
      contract: contract ? {
        id: contract.id, title: contract.title || 'Client Services Agreement', scope: contract.scope || '', timeline: contract.timeline || '',
        refund_policy: contract.refund_policy || '', status: contract.status || 'draft', prepared_at: toIso(contract.prepared_at),
        signed_name: contract.signed_name || '', signed_email: contract.signed_email || '', signed_at: toIso(contract.signed_at),
        signed_ip: contract.signed_ip || '', signer_user_agent: contract.signer_user_agent || '', updated_at: toIso(contract.updated_at)
      } : null,
      store_access: storeAccess ? {
        id: storeAccess.id, store_url: storeAccess.store_url || '', platform: storeAccess.platform || '', collaborator_email: storeAccess.collaborator_email || '',
        status: storeAccess.status || 'requested', admin_note: storeAccess.admin_note || '', client_note: storeAccess.client_note || '',
        requested_at: toIso(storeAccess.requested_at), submitted_at: toIso(storeAccess.submitted_at), verified_at: toIso(storeAccess.verified_at), updated_at: toIso(storeAccess.updated_at)
      } : null,
      handover: handover.map((i) => ({
        id: i.id, title: i.title, description: i.description || '', category: i.category || 'launch', status: i.status,
        sort_order: Number(i.sort_order) || 0, completed_at: toIso(i.completed_at), updated_at: toIso(i.updated_at)
      })),
      support: { ...support, email: settings.support_email, whatsapp: settings.support_whatsapp, tickets },
      review: review ? {
        id: review.id, rating: Number(review.rating) || 0, testimonial: review.testimonial || '', display_name: review.display_name || '',
        portfolio_permission: !!Number(review.portfolio_permission), status: review.status || 'submitted',
        created_at: toIso(review.created_at), updated_at: toIso(review.updated_at)
      } : null,
      sources: { lead: sourceLead || null, order: sourceOrder || null },
      contract_templates: {
        title: 'Client Services Agreement',
        scope: settings.contract_scope_template || '',
        timeline: settings.contract_timeline_template || '',
        refund_policy: settings.contract_refund_template || ''
      }
    };
  }

  function adminInvoiceOut(inv) {
    return {
      id: inv.id, number: inv.number, description: inv.description || '', amount_cents: Number(inv.amount_cents) || 0, currency: inv.currency || 'USD',
      status: inv.status, due_date: dateOnly(inv.due_date), issued_at: toIso(inv.issued_at), paid_at: toIso(inv.paid_at),
      payment_method: inv.payment_method || '', notes: inv.notes || '', milestone_id: inv.milestone_id || null,
      created_at: toIso(inv.created_at), pdf_url: `/api/workspace/admin/invoices/${inv.id}/pdf`
    };
  }

  async function buildAdminPaymentsData() {
    const users = await db.prepare("SELECT id,name,email,role,email_verified_at,avatar_url,created_at,last_login FROM workspace_users WHERE role='client' ORDER BY id DESC LIMIT 500").all();
    const projects = await db.prepare('SELECT * FROM workspace_projects').all();
    const projectByUser = new Map();
    for (const project of projects) {
      const key = Number(project.user_id);
      if (!projectByUser.has(key)) projectByUser.set(key, project);
    }
    const clients = [];
    const milestones = [];
    const invoices = [];
    const totals = {
      total_value_cents: 0, collected_cents: 0, outstanding_cents: 0, due_cents: 0,
      clients_with_balance: 0, scheduled_clients: 0,
      paid_milestones: 0, open_milestones: 0, due_milestones: 0, upcoming_milestones: 0,
      draft_invoices: 0, sent_invoices: 0, paid_invoices: 0, void_invoices: 0,
      unpaid_invoice_count: 0, unpaid_invoice_cents: 0
    };
    for (const user of users) {
      const project = projectByUser.get(Number(user.id)) || null;
      let totalCents = 0;
      let paidCents = 0;
      let balanceCents = 0;
      let dueCents = 0;
      let paymentDue = false;
      let scheduled = false;
      let handoverBlocked = false;
      let nextDue = null;
      let unpaidInvoiceCount = 0;
      let unpaidInvoiceCents = 0;
      if (project) {
        const invoiceRows = await db.prepare('SELECT * FROM workspace_invoices WHERE project_id=? ORDER BY id DESC').all(project.id);
        const invoicePaidCents = invoiceRows.filter((inv) => inv.status === 'paid').reduce((sum, inv) => sum + (Number(inv.amount_cents) || 0), 0);
        const invoiceInvoicedCents = invoiceRows.filter((inv) => inv.status !== 'void' && inv.status !== 'draft').reduce((sum, inv) => sum + (Number(inv.amount_cents) || 0), 0);
        const milestoneRows = await refreshMilestoneDue(db, project);
        const invoiceMap = invoicesByMilestone(invoiceRows);
        const milestoneList = milestoneRows.map((row) => milestoneOut(project, row, invoiceMap, { adminPdf: true }));
        scheduled = milestoneRows.length > 0;
        const paySummary = scheduleSummary(milestoneRows, Number(project.package_price_cents) || invoiceInvoicedCents, invoicePaidCents);
        totalCents = Number(paySummary.total_cents) || 0;
        paidCents = Number(paySummary.paid_cents) || 0;
        balanceCents = Number(paySummary.balance_cents) || 0;
        dueCents = Number(paySummary.due_cents) || 0;
        paymentDue = !!paySummary.payment_due;
        handoverBlocked = !!paySummary.handover_blocked;
        nextDue = paySummary.next_due || null;
        if (scheduled) totals.scheduled_clients += 1;
        for (const inv of invoiceRows) {
          const status = String(inv.status || 'draft');
          if (status === 'draft') totals.draft_invoices += 1;
          else if (status === 'sent') totals.sent_invoices += 1;
          else if (status === 'paid') totals.paid_invoices += 1;
          else if (status === 'void') totals.void_invoices += 1;
          const amount = Number(inv.amount_cents) || 0;
          if (status === 'draft' || status === 'sent') {
            unpaidInvoiceCount += 1;
            unpaidInvoiceCents += amount;
            totals.unpaid_invoice_cents += amount;
          }
          invoices.push({
            ...adminInvoiceOut(inv),
            user_id: user.id, project_id: project.id, client_name: user.name || '', client_email: user.email || '',
            package_name: project.package_name || '', client_currency: project.currency || 'USD', plan_key: project.plan_key || ''
          });
        }
        for (const milestone of milestoneList) {
          const status = String(milestone.status || '');
          if (status === 'paid') totals.paid_milestones += 1;
          else if (status === 'due') { totals.open_milestones += 1; totals.due_milestones += 1; }
          else if (status === 'upcoming') { totals.open_milestones += 1; totals.upcoming_milestones += 1; }
          milestones.push({
            ...milestone,
            user_id: user.id, project_id: project.id, client_name: user.name || '', client_email: user.email || '',
            package_name: project.package_name || '', client_currency: project.currency || 'USD'
          });
        }
      }
      totals.total_value_cents += totalCents;
      totals.collected_cents += paidCents;
      totals.outstanding_cents += balanceCents;
      totals.due_cents += dueCents;
      if (balanceCents > 0) totals.clients_with_balance += 1;
      clients.push({
        user_id: user.id, name: user.name || '', email: user.email || '', avatar_url: user.avatar_url || '',
        email_verified: !!user.email_verified_at, project_id: project ? project.id : null,
        package_name: project ? (project.package_name || '') : '', package_price_cents: project ? (Number(project.package_price_cents) || 0) : 0,
        currency: project ? (project.currency || 'USD') : 'USD', plan_key: project ? (project.plan_key || '') : '',
        status: project ? (project.status || 'active') : '', handover_completed_at: project ? toIso(project.handover_completed_at) : null,
        total_cents: totalCents, paid_cents: paidCents, balance_cents: balanceCents,
        payment_due_cents: dueCents, payment_due: paymentDue, handover_blocked: handoverBlocked,
        payment_scheduled: scheduled, next_due: nextDue,
        unpaid_invoice_count: unpaidInvoiceCount, unpaid_invoice_cents: unpaidInvoiceCents
      });
    }
    const milestoneRank = { due: 0, upcoming: 1, paid: 2, void: 3 };
    milestones.sort((a, b) => (milestoneRank[a.status] ?? 9) - (milestoneRank[b.status] ?? 9)
      || String(a.due_date || '9999-12-31').localeCompare(String(b.due_date || '9999-12-31'))
      || Number(b.id) - Number(a.id));
    invoices.sort((a, b) => Number(b.id) - Number(a.id));
    totals.unpaid_invoice_count = totals.draft_invoices + totals.sent_invoices;
    totals.payments_due_count = totals.due_milestones + totals.sent_invoices;
    return { generated_at: nowIso(), summary: totals, clients, milestones, invoices };
  }

  async function buildAdminReviewQueues(paymentsData = null) {
    const payments = paymentsData || await buildAdminPaymentsData();
    const contracts = await db.prepare(
      `SELECT p.id AS project_id, p.user_id, p.package_name, p.plan_key, p.status AS project_status, p.updated_at AS project_updated_at,
              u.name AS client_name, u.email AS client_email,
              c.id AS contract_id, c.title AS contract_title, c.status AS contract_status,
              c.prepared_at AS contract_prepared_at, c.signed_at AS contract_signed_at
       FROM workspace_projects p
       JOIN workspace_users u ON u.id = p.user_id
       LEFT JOIN workspace_contracts c ON c.project_id = p.id
       WHERE p.contract_required = 1 AND (c.id IS NULL OR c.status <> 'signed')
       ORDER BY p.updated_at DESC, p.id DESC LIMIT 200`
    ).all();
    const storeAccess = await db.prepare(
      `SELECT sa.id, sa.project_id, p.user_id, p.package_name, sa.store_url, sa.platform, sa.collaborator_email,
              sa.status, sa.admin_note, sa.client_note, sa.requested_at, sa.submitted_at, sa.updated_at,
              u.name AS client_name, u.email AS client_email
       FROM workspace_store_access sa
       JOIN workspace_projects p ON p.id = sa.project_id
       JOIN workspace_users u ON u.id = p.user_id
       WHERE sa.status <> 'verified'
       ORDER BY sa.updated_at DESC, sa.id DESC LIMIT 200`
    ).all();
    const handover = await db.prepare(
      `SELECT p.id AS project_id, p.user_id, p.package_name, p.status AS project_status, p.updated_at AS project_updated_at,
              u.name AS client_name, u.email AS client_email,
              COUNT(h.id) AS total_items,
              SUM(CASE WHEN h.status = 'pending' THEN 1 ELSE 0 END) AS pending_items,
              SUM(CASE WHEN h.status = 'completed' THEN 1 ELSE 0 END) AS completed_items
       FROM workspace_projects p
       JOIN workspace_users u ON u.id = p.user_id
       JOIN workspace_handover_items h ON h.project_id = p.id
       WHERE p.handover_completed_at IS NULL
       GROUP BY p.id, p.user_id, p.package_name, p.status, p.updated_at, u.name, u.email
       HAVING SUM(CASE WHEN h.status = 'pending' THEN 1 ELSE 0 END) > 0
       ORDER BY pending_items DESC, p.updated_at DESC LIMIT 200`
    ).all();
    const tickets = await db.prepare(
      `SELECT t.id, t.project_id, p.user_id, t.subject, t.category, t.priority, t.status, t.created_at, t.updated_at,
              u.name AS client_name, u.email AS client_email
       FROM workspace_tickets t
       JOIN workspace_projects p ON p.id = t.project_id
       JOIN workspace_users u ON u.id = p.user_id
       WHERE t.status NOT IN ('resolved','closed')
       ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                COALESCE(t.updated_at, t.created_at) DESC, t.id DESC
       LIMIT 200`
    ).all();
    const paymentMilestones = payments.milestones
      .filter((m) => ['due', 'upcoming'].includes(String(m.status || '')))
      .map((m) => ({
        type: 'payment_milestone', id: m.id, user_id: m.user_id, project_id: m.project_id,
        client_name: m.client_name || '', client_email: m.client_email || '', package_name: m.package_name || '',
        label: m.label || m.key || 'Payment milestone', description: m.description || '',
        amount_cents: Number(m.amount_cents) || 0, currency: m.currency || 'USD',
        status: m.status, due_date: m.due_date || null, blocking: !!m.blocking, percent: Number(m.percent) || 0,
        paid_at: m.paid_at || null, payment_method: m.payment_method || '', order_ref: m.order_ref || ''
      }));
    const unpaidInvoices = payments.invoices
      .filter((inv) => ['draft', 'sent'].includes(String(inv.status || '')))
      .map((inv) => ({ ...inv, type: 'invoice' }));
    const contractRows = contracts.map((row) => ({
      type: 'contract', ...row, contract_status: row.contract_status || 'not_created',
      prepared_at: toIso(row.contract_prepared_at), signed_at: toIso(row.contract_signed_at),
      updated_at: toIso(row.project_updated_at)
    }));
    const accessRows = storeAccess.map((row) => ({
      type: 'store_access', ...row,
      requested_at: toIso(row.requested_at), submitted_at: toIso(row.submitted_at), updated_at: toIso(row.updated_at)
    }));
    const handoverRows = handover.map((row) => ({
      type: 'handover', ...row,
      total_items: Number(row.total_items) || 0, pending_items: Number(row.pending_items) || 0,
      completed_items: Number(row.completed_items) || 0, updated_at: toIso(row.project_updated_at)
    }));
    const ticketRows = tickets.map((row) => ({
      type: 'ticket', ...row, created_at: toIso(row.created_at), updated_at: toIso(row.updated_at)
    }));
    const counts = {
      contracts: contractRows.length,
      store_access: accessRows.length,
      handover_projects: handoverRows.length,
      handover_items: handoverRows.reduce((sum, row) => sum + row.pending_items, 0),
      payment_milestones: paymentMilestones.length,
      payment_milestone_due: paymentMilestones.filter((m) => m.status === 'due').length,
      payment_milestone_upcoming: paymentMilestones.filter((m) => m.status === 'upcoming').length,
      unpaid_invoices: unpaidInvoices.length,
      open_tickets: ticketRows.length
    };
    counts.total = counts.contracts + counts.store_access + counts.handover_projects + counts.payment_milestones + counts.unpaid_invoices + counts.open_tickets;
    return {
      generated_at: nowIso(),
      counts,
      queues: {
        contracts: contractRows,
        store_access: accessRows,
        handover: handoverRows,
        payment_milestones: paymentMilestones,
        invoices: unpaidInvoices,
        tickets: ticketRows
      }
    };
  }

  function invoiceLines(project, invoice, user, settings) {
    const cur = invoice.currency || project.currency || 'USD';
    const lines = [
      brandName,
      'INVOICE ' + invoice.number,
      '',
      `Billed to: ${user.name || 'Client'}`,
      `Email: ${user.email || ''}`,
      `Invoice date: ${invoice.issued_at ? toIso(invoice.issued_at).slice(0, 10) : ''}`,
      `Due date: ${invoice.due_date || 'On receipt'}`,
      `Status: ${String(invoice.status || 'draft').toUpperCase()}`,
      '',
      `Description: ${invoice.description || project.package_name || 'Client Workspace services'}`,
      `Amount: ${money(invoice.amount_cents, cur)}`,
      invoice.paid_at ? `Paid at: ${toIso(invoice.paid_at).slice(0, 10)}` : '',
      invoice.payment_method ? `Payment method: ${invoice.payment_method}` : '',
      '',
      invoice.notes ? `Notes: ${invoice.notes}` : '',
      '',
      `Questions? ${settings.support_email || 'support@nexatechds.com'}`,
      `${publicSite || 'https://nexatechds.com'}`
    ];
    return lines.filter((line, index) => line !== '' || (index > 0 && lines[index - 1] !== ''));
  }

  async function createInvoice(project, b = {}) {
    let milestone = null;
    let milestoneId = b.milestone_id != null && b.milestone_id !== '' ? intValue(b.milestone_id, 0, 0) : 0;
    if (!milestoneId && b.milestone_key) {
      milestone = await db.prepare('SELECT * FROM workspace_payment_milestones WHERE project_id=? AND milestone_key=?').get(project.id, String(b.milestone_key));
      if (milestone) milestoneId = milestone.id;
    }
    if (milestoneId && !milestone) milestone = await db.prepare('SELECT * FROM workspace_payment_milestones WHERE id=? AND project_id=?').get(milestoneId, project.id);
    if (milestoneId && !milestone) return { error: 'Selected payment milestone was not found.' };
    if (!milestone) milestoneId = 0;
    let amount = b.amount_cents != null && b.amount_cents !== '' ? intValue(b.amount_cents, 0, 0, 100000000) : moneyToCents(b.amount);
    if (milestone && b.amount_cents == null && b.amount == null) amount = Number(milestone.amount_cents) || 0;
    const description = text(b.description, 240) || (milestone ? `${project.package_name || 'Project'} - ${milestone.label}` : '');
    if (amount <= 0) return { error: 'Enter an invoice amount greater than zero.' };
    if (!description) return { error: 'Add a description for the invoice.' };
    const cr = String(milestone ? 'USD' : (b.currency || project.currency || 'USD')).toUpperCase();
    const currency = /^[A-Z]{3}$/.test(cr) ? cr : 'USD';
    const status = INVOICE_STATUSES.has(b.status) ? b.status : 'sent';
    const cnt = await db.prepare('SELECT COUNT(*) AS n FROM workspace_invoices WHERE project_id=?').get(project.id);
    const now = nowIso();
    const number = 'INV-' + now.slice(2, 7).replace('-', '') + '-' + String(project.id).padStart(3, '0') + '-' + String(Number(cnt?.n || 0) + 1).padStart(2, '0') + crypto.randomBytes(1).toString('hex').toUpperCase();
    const issued = ['sent', 'paid'].includes(status) ? now : null;
    const paid = status === 'paid' ? (toIso(b.paid_at) || now) : null;
    const info = await db.prepare('INSERT INTO workspace_invoices (project_id,number,description,amount_cents,currency,status,due_date,issued_at,paid_at,payment_method,notes,milestone_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(project.id, number, description, amount, currency, status, dateOnly(b.due_date), issued, paid, text(b.payment_method, 120), multiline(b.notes, 2000), milestoneId || null);
    const invoice = await db.prepare('SELECT * FROM workspace_invoices WHERE id=?').get(info.lastInsertRowid);
    if (milestone) {
      if (status === 'paid') {
        const res = await markMilestonePaid(db, milestone, { method: text(b.payment_method, 120) || 'manual', paidAt: paid });
        if (res.changed) {
          await refreshMilestoneStatusAfterPayment(db, project.id, milestone.label, milestone.amount_cents, text(b.payment_method, 120) || 'manual');
          await addActivity(project.id, null, 'milestone_paid', `${milestone.label}: ${formatUsd(milestone.amount_cents)} (invoice ${number})`);
        }
      } else if (status === 'sent' && milestone.status === 'upcoming') {
        await db.prepare("UPDATE workspace_payment_milestones SET status='due', updated_at=? WHERE id=?").run(now, milestone.id);
      }
    }
    return { invoice };
  }

  function sendPdf(res, buffer, filename) {
    res.set('Cache-Control', 'no-store');
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(buffer);
  }

  function reqIp(req) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return String(forwarded || req.ip || req.socket?.remoteAddress || '').slice(0, 100);
  }

  function dmMsgOut(row) {
    if (typeof dmBridge.messageOut === 'function') return dmBridge.messageOut(row);
    return { id: row.id, conversation_id: row.conversation_id, sender: row.sender, kind: row.kind || 'text', body: row.body || '', meta: parseJson(row.meta, {}), client_id: row.client_id || '', read_at: toIso(row.read_at), created_at: toIso(row.created_at) };
  }

  // ===================== CLIENT API =====================

  app.get('/api/workspace/data', requireUser, async (req, res) => {
    try {
      return res.json(await buildClientData(req.workspaceSession));
    } catch (error) {
      console.error('workspace data failed:', error.message);
      return res.status(500).json({ error: 'Could not load your Workspace. Please try again.' });
    }
  });

  // Create (or reuse) a pending checkout order for a milestone so the browser
  // can complete payment through the existing Flutterwave checkout flow.
  app.post('/api/workspace/payments/milestones/:id/checkout', requireUser, requireCsrf, async (req, res) => {
    try {
      const project = await ensureProject(req.workspaceSession.id);
      const id = intValue(req.params.id, 0, 1);
      const milestone = await db.prepare('SELECT * FROM workspace_payment_milestones WHERE id=? AND project_id=?').get(id, project.id);
      if (!milestone) return res.status(404).json({ error: 'Payment milestone not found.' });
      if (milestone.status === 'paid') return res.status(409).json({ error: 'This payment has already been received.', code: 'already_paid' });
      if (milestone.status === 'void') return res.status(409).json({ error: 'This payment milestone is no longer active. Contact Nexatech if you have a question.' });
      const itemRef = `${project.id}:${milestone.milestone_key}`;
      let order = await db.prepare("SELECT * FROM orders WHERE kind='plan_milestone' AND item_ref=? AND status='pending' ORDER BY id DESC LIMIT 1").get(itemRef);
      if (!order) {
        const orderRef = 'NXT-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
        const itemName = `${project.package_name || 'Project'} - ${milestone.label}`.slice(0, 160);
        const totalCents = Number(project.package_price_cents) || (await getProjectMilestones(db, project.id)).reduce((sum, m) => sum + (Number(m.amount_cents) || 0), 0);
        await db.prepare("INSERT INTO orders (order_ref,kind,item_ref,item_name,amount_cents,currency,customer_name,customer_email,customer_whatsapp,status,plan_key,milestone_key,plan_total_cents,plan_schedule_json) VALUES (?,?,?,?,?,?,?,?,?,'pending',?,?,?,'')")
          .run(orderRef, 'plan_milestone', itemRef, itemName, Number(milestone.amount_cents) || 0, 'USD',
            String(req.workspaceSession.name || '').slice(0, 120), String(req.workspaceSession.email || '').slice(0, 160), '',
            project.plan_key || '', milestone.milestone_key, totalCents);
        order = await db.prepare('SELECT * FROM orders WHERE order_ref=?').get(orderRef);
      }
      return res.json({ ok: true, order_ref: order.order_ref, checkout_url: `/checkout?kind=plan_milestone&ref=${encodeURIComponent(order.order_ref)}` });
    } catch (error) {
      console.error('workspace milestone checkout failed:', error.message);
      return res.status(500).json({ error: 'Could not start this payment. Please try again.' });
    }
  });

  app.put('/api/workspace/onboarding', requireUser, requireCsrf, async (req, res) => {
    try {
      const project = await ensureProject(req.workspaceSession.id);
      const row = await ensureOnboarding(project.id);
      const data = cleanOnboarding(req.body || {});
      const complete = onboardingComplete(data);
      const now = nowIso();
      const wasComplete = !!row.completed_at;
      await db.prepare('UPDATE workspace_onboarding SET data_json=?, completed_at=?, updated_at=? WHERE project_id=?')
        .run(JSON.stringify(data), complete ? (toIso(row.completed_at) || now) : null, now, project.id);
      if (complete && !wasComplete) {
        await addTimeline(project.id, { type: 'update', title: 'Onboarding questionnaire completed', body: 'Your project brief is with the Nexatech team.', actorId: req.workspaceSession.id });
      }
      return res.json({ ok: true, onboarding: { data, complete, completed_at: complete ? (toIso(row.completed_at) || now) : null, updated_at: now } });
    } catch (error) {
      console.error('workspace onboarding save failed:', error.message);
      return res.status(500).json({ error: 'Could not save your onboarding answers.' });
    }
  });

  app.post('/api/workspace/approvals/:id/decision', requireUser, requireCsrf, async (req, res) => {
    try {
      const project = await ensureProject(req.workspaceSession.id);
      const id = intValue(req.params.id, 0, 1);
      const decision = String(req.body?.decision || '').trim();
      const comment = text(req.body?.comment, 1500);
      if (!['approved', 'rejected', 'changes_requested'].includes(decision)) return res.status(400).json({ error: 'Choose approve, reject or request changes.' });
      if (decision !== 'approved' && comment.length < 3) return res.status(400).json({ error: 'Please add a short comment explaining your decision.' });
      const item = await db.prepare('SELECT * FROM workspace_approvals WHERE id=? AND project_id=?').get(id, project.id);
      if (!item) return res.status(404).json({ error: 'Approval item not found.' });
      if (item.status !== 'pending') return res.status(409).json({ error: 'This item has already been decided.' });
      if (decision === 'changes_requested' && Number(project.revisions_used) >= Number(project.revision_limit)) {
        return res.status(409).json({ error: 'Your package revision limit has been reached. Message the team if you need another round.' });
      }
      const now = nowIso();
      await db.prepare('UPDATE workspace_approvals SET status=?, client_comment=?, decided_at=?, updated_at=? WHERE id=? AND project_id=?')
        .run(decision, comment, now, now, id, project.id);
      if (decision === 'changes_requested') {
        await db.prepare('UPDATE workspace_projects SET revisions_used=revisions_used+1, updated_at=? WHERE id=?').run(now, project.id);
      }
      const label = decision === 'approved' ? 'approved' : decision === 'rejected' ? 'rejected' : 'requested changes to';
      await addTimeline(project.id, { type: 'approval', title: `You ${label} "${item.title}"`, body: comment, actorId: req.workspaceSession.id });
      await addActivity(project.id, req.workspaceSession.id, 'approval_decision', `${decision}: ${item.title}${comment ? ' - ' + comment : ''}`);
      await refreshMilestoneDue(db, project);
      return res.json({ ok: true });
    } catch (error) {
      console.error('workspace approval decision failed:', error.message);
      return res.status(500).json({ error: 'Could not save your decision. Please try again.' });
    }
  });

  app.post('/api/workspace/files', requireUser, requireCsrf, largeJson, async (req, res) => {
    try {
      const project = await ensureProject(req.workspaceSession.id);
      const parsed = parseFilePayload(req.body || {});
      if (parsed.error) return res.status(400).json({ error: parsed.error });
      const category = ['brand', 'document', 'product', 'other'].includes(req.body?.category) ? req.body.category : 'brand';
      const description = text(req.body?.description, 500);
      const info = await db.prepare('INSERT INTO workspace_files (project_id,uploaded_by_role,uploaded_by_id,category,name,mime,size,content_base64,description,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(project.id, 'client', req.workspaceSession.id, category, parsed.name, parsed.mime, parsed.size, parsed.content_base64, description, nowIso());
      await addTimeline(project.id, { type: 'file', title: `You uploaded ${parsed.name}`, body: description, actorId: req.workspaceSession.id });
      await addActivity(project.id, req.workspaceSession.id, 'file_uploaded', `${parsed.name} (${formatBytes(parsed.size)})`);
      const row = await db.prepare('SELECT id,project_id,uploaded_by_role,category,name,mime,size,content_base64,url,description,created_at FROM workspace_files WHERE id=?').get(info.lastInsertRowid);
      return res.status(201).json({ ok: true, file: fileOut(row) });
    } catch (error) {
      console.error('workspace file upload failed:', error.message);
      return res.status(500).json({ error: 'Could not upload your file. Please try again.' });
    }
  });

  app.get('/api/workspace/files/:id/download', async (req, res) => {
    try {
      const id = intValue(req.params.id, 0, 1);
      const exp = String(req.query.exp || '');
      const sig = String(req.query.sig || '');
      if (!/^\d{13}$/.test(exp) || Number(exp) < Date.now()) return res.status(403).type('text').send('This download link has expired. Refresh the page for a new link.');
      const expected = Buffer.from(fileSig(id, exp));
      const actual = Buffer.from(sig);
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return res.status(403).type('text').send('Invalid download link.');
      const file = await db.prepare('SELECT * FROM workspace_files WHERE id=?').get(id);
      if (!file || !file.content_base64) return res.status(404).type('text').send('File not found.');
      res.set('Cache-Control', 'private, no-store');
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Type', FILE_TYPES[fileExtension(file.name)] || 'application/octet-stream');
      res.set('Content-Disposition', `attachment; filename="${cleanFilename(file.name).replace(/"/g, '')}"`);
      return res.send(Buffer.from(file.content_base64, 'base64'));
    } catch (error) {
      console.error('workspace file download failed:', error.message);
      return res.status(500).type('text').send('Could not download this file.');
    }
  });

  app.post('/api/workspace/contract/sign', requireUser, requireCsrf, async (req, res) => {
    try {
      const project = await ensureProject(req.workspaceSession.id);
      const contract = await db.prepare('SELECT * FROM workspace_contracts WHERE project_id=?').get(project.id);
      if (!contract) return res.status(404).json({ error: 'Your agreement has not been prepared yet.' });
      if (contract.status === 'signed') return res.status(409).json({ error: 'This agreement is already signed.' });
      if (contract.status !== 'sent') return res.status(409).json({ error: 'This agreement is not ready for signature yet.' });
      const signedName = text(req.body?.name, 120);
      if (signedName.length < 2) return res.status(400).json({ error: 'Type your full name to sign the agreement.' });
      const now = nowIso();
      await db.prepare('UPDATE workspace_contracts SET status=?, signed_name=?, signed_email=?, signed_at=?, signed_ip=?, signer_user_agent=?, updated_at=? WHERE project_id=?')
        .run('signed', signedName, req.workspaceSession.email, now, reqIp(req), String(req.get('user-agent') || '').slice(0, 400), now, project.id);
      await addTimeline(project.id, { type: 'milestone', title: 'Agreement signed', body: `${signedName} signed the client services agreement. Project work is cleared to begin.`, actorId: req.workspaceSession.id });
      await addActivity(project.id, req.workspaceSession.id, 'contract_signed', `Signed by ${signedName} from ${reqIp(req)}`);
      return res.json({ ok: true, signed_at: now, signed_name: signedName });
    } catch (error) {
      console.error('workspace contract sign failed:', error.message);
      return res.status(500).json({ error: 'Could not sign the agreement. Please try again.' });
    }
  });

  app.post('/api/workspace/store-access', requireUser, requireCsrf, async (req, res) => {
    try {
      const project = await ensureProject(req.workspaceSession.id);
      const storeUrl = validHttpUrl(req.body?.store_url);
      const platform = text(req.body?.platform, 80);
      const collaboratorEmail = validEmail(req.body?.collaborator_email);
      const clientNote = multiline(req.body?.client_note, 1500);
      if (!storeUrl) return res.status(400).json({ error: 'Enter a valid store URL starting with https://.' });
      if (!collaboratorEmail) return res.status(400).json({ error: 'Enter the valid email address you invited Nexatech with.' });
      const now = nowIso();
      const existing = await db.prepare('SELECT * FROM workspace_store_access WHERE project_id=?').get(project.id);
      if (existing) {
        await db.prepare('UPDATE workspace_store_access SET store_url=?, platform=?, collaborator_email=?, client_note=?, status=?, submitted_at=?, updated_at=? WHERE project_id=?')
          .run(storeUrl, platform, collaboratorEmail, clientNote, 'submitted', now, now, project.id);
      } else {
        await db.prepare('INSERT INTO workspace_store_access (project_id,store_url,platform,collaborator_email,client_note,status,requested_at,submitted_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(project.id, storeUrl, platform, collaboratorEmail, clientNote, 'submitted', now, now, now);
      }
      await addTimeline(project.id, { type: 'update', title: 'Store access details submitted', body: `${storeUrl} - collaborator ${collaboratorEmail}`, actorId: req.workspaceSession.id });
      await addActivity(project.id, req.workspaceSession.id, 'store_access_submitted', `${storeUrl} / ${collaboratorEmail}`);
      return res.json({ ok: true });
    } catch (error) {
      console.error('workspace store access failed:', error.message);
      return res.status(500).json({ error: 'Could not save your store access details.' });
    }
  });

  app.post('/api/workspace/tickets', requireUser, requireCsrf, async (req, res) => {
    try {
      const project = await ensureProject(req.workspaceSession.id);
      if (!supportState(project).open) return res.status(403).json({ error: 'Support tickets open after handover and while your support period is active.', code: 'support_locked' });
      const subject = text(req.body?.subject, 160);
      const body = multiline(req.body?.body, 4000);
      const category = ['general', 'orders', 'payments', 'suppliers', 'technical', 'other'].includes(req.body?.category) ? req.body.category : 'general';
      const priority = ['low', 'normal', 'high'].includes(req.body?.priority) ? req.body.priority : 'normal';
      if (subject.length < 3) return res.status(400).json({ error: 'Add a short subject for your ticket.' });
      if (body.length < 5) return res.status(400).json({ error: 'Describe what you need help with.' });
      const now = nowIso();
      const info = await db.prepare('INSERT INTO workspace_tickets (project_id,subject,category,priority,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
        .run(project.id, subject, category, priority, 'open', now, now);
      const ticketId = info.lastInsertRowid;
      await db.prepare('INSERT INTO workspace_ticket_replies (ticket_id,project_id,author_role,author_id,body,created_at) VALUES (?,?,?,?,?,?)')
        .run(ticketId, project.id, 'client', req.workspaceSession.id, body, now);
      await addTimeline(project.id, { type: 'support', title: `Support ticket opened: ${subject}`, actorId: req.workspaceSession.id });
      await addActivity(project.id, req.workspaceSession.id, 'ticket_opened', subject);
      return res.status(201).json({ ok: true, ticket_id: ticketId });
    } catch (error) {
      console.error('workspace ticket create failed:', error.message);
      return res.status(500).json({ error: 'Could not open your support ticket.' });
    }
  });

  app.post('/api/workspace/tickets/:id/replies', requireUser, requireCsrf, async (req, res) => {
    try {
      const project = await ensureProject(req.workspaceSession.id);
      const ticketId = intValue(req.params.id, 0, 1);
      const body = multiline(req.body?.body, 4000);
      if (body.length < 1) return res.status(400).json({ error: 'Write a reply first.' });
      const ticket = await db.prepare('SELECT * FROM workspace_tickets WHERE id=? AND project_id=?').get(ticketId, project.id);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
      if (['resolved', 'closed'].includes(ticket.status)) return res.status(409).json({ error: 'This ticket is closed. Open a new ticket if you still need help.' });
      const now = nowIso();
      await db.prepare('INSERT INTO workspace_ticket_replies (ticket_id,project_id,author_role,author_id,body,created_at) VALUES (?,?,?,?,?,?)')
        .run(ticketId, project.id, 'client', req.workspaceSession.id, body, now);
      await db.prepare("UPDATE workspace_tickets SET status='open', updated_at=? WHERE id=?").run(now, ticketId);
      await addActivity(project.id, req.workspaceSession.id, 'ticket_reply', `Ticket #${ticketId}`);
      return res.json({ ok: true });
    } catch (error) {
      console.error('workspace ticket reply failed:', error.message);
      return res.status(500).json({ error: 'Could not send your reply.' });
    }
  });

  app.post('/api/workspace/review', requireUser, requireCsrf, async (req, res) => {
    try {
      const project = await ensureProject(req.workspaceSession.id);
      if (!project.handover_completed_at) return res.status(403).json({ error: 'Reviews open after your store has been handed over.', code: 'review_locked' });
      const rating = intValue(req.body?.rating, 0, 0, 5);
      const testimonial = multiline(req.body?.testimonial, 2500);
      const displayName = text(req.body?.display_name, 120) || req.workspaceSession.name || '';
      const portfolio = req.body?.portfolio_permission === true || req.body?.portfolio_permission === 1 || req.body?.portfolio_permission === '1' ? 1 : 0;
      if (rating < 1 || rating > 5) return res.status(400).json({ error: 'Choose a rating from 1 to 5 stars.' });
      if (testimonial.length < 5) return res.status(400).json({ error: 'Write a short testimonial.' });
      const now = nowIso();
      const existing = await db.prepare('SELECT id FROM workspace_reviews WHERE project_id=?').get(project.id);
      if (existing) {
        await db.prepare("UPDATE workspace_reviews SET rating=?, testimonial=?, display_name=?, portfolio_permission=?, status='submitted', updated_at=? WHERE project_id=?")
          .run(rating, testimonial, displayName, portfolio, now, project.id);
      } else {
        await db.prepare('INSERT INTO workspace_reviews (project_id,rating,testimonial,display_name,portfolio_permission,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(project.id, rating, testimonial, displayName, portfolio, 'submitted', now, now);
      }
      await addTimeline(project.id, { type: 'update', title: 'Review submitted', body: `${rating}/5 stars - thank you for your feedback.`, actorId: req.workspaceSession.id });
      await addActivity(project.id, req.workspaceSession.id, 'review_submitted', `${rating}/5 stars`);
      return res.json({ ok: true });
    } catch (error) {
      console.error('workspace review failed:', error.message);
      return res.status(500).json({ error: 'Could not save your review.' });
    }
  });

  app.get('/api/workspace/invoices/:id/pdf', requireUser, async (req, res) => {
    try {
      const project = await ensureProject(req.workspaceSession.id);
      const id = intValue(req.params.id, 0, 1);
      const invoice = await db.prepare('SELECT * FROM workspace_invoices WHERE id=? AND project_id=?').get(id, project.id);
      if (!invoice) return res.status(404).json({ error: 'Invoice not found.' });
      return sendPdf(res, buildPdf(invoiceLines(project, invoice, req.workspaceSession, await getSettings())), `${invoice.number}.pdf`);
    } catch (error) {
      console.error('workspace invoice pdf failed:', error.message);
      return res.status(500).json({ error: 'Could not generate this invoice.' });
    }
  });

  // ===================== ADMIN API =====================

  app.get('/api/workspace/admin/dashboard', requireUser, requireAdmin, async (req, res) => {
    try {
      const total = await db.prepare('SELECT COUNT(*) AS n FROM workspace_users').get();
      const verified = await db.prepare('SELECT COUNT(*) AS n FROM workspace_users WHERE email_verified_at IS NOT NULL').get();
      const admins = await db.prepare("SELECT COUNT(*) AS n FROM workspace_users WHERE role='admin'").get();
      const since = new Date(Date.now() - 7 * 86400000).toISOString();
      const recent = await db.prepare('SELECT COUNT(*) AS n FROM workspace_users WHERE created_at >= ?').get(since);
      const projects = await db.prepare('SELECT COUNT(*) AS n FROM workspace_projects').get();
      const pendingApprovals = await db.prepare("SELECT COUNT(*) AS n FROM workspace_approvals WHERE status='pending'").get();
      const openTickets = await db.prepare("SELECT COUNT(*) AS n FROM workspace_tickets WHERE status NOT IN ('resolved','closed')").get();
      const paid = await db.prepare("SELECT COALESCE(SUM(amount_cents),0) AS n FROM workspace_invoices WHERE status='paid' AND milestone_id IS NULL").get();
      let milestonePaid = { n: 0 };
      try { milestonePaid = await db.prepare("SELECT COALESCE(SUM(amount_cents),0) AS n FROM workspace_payment_milestones WHERE status='paid'").get() || { n: 0 }; }
      catch { milestonePaid = { n: 0 }; }
      const collectedCents = Number(paid?.n || 0) + Number(milestonePaid?.n || 0);
      const dueMilestones = await db.prepare("SELECT COUNT(*) AS n FROM workspace_payment_milestones WHERE status='due'").get();
      const sentInvoices = await db.prepare("SELECT COUNT(*) AS n FROM workspace_invoices WHERE status='sent'").get();
      const unsignedContracts = await db.prepare("SELECT COUNT(*) AS n FROM workspace_projects p LEFT JOIN workspace_contracts c ON c.project_id=p.id WHERE p.contract_required=1 AND (c.id IS NULL OR c.status<>'signed')").get();
      const openStoreAccess = await db.prepare("SELECT COUNT(*) AS n FROM workspace_store_access WHERE status<>'verified'").get();
      const handoverPending = await db.prepare("SELECT COUNT(DISTINCT h.project_id) AS n FROM workspace_handover_items h JOIN workspace_projects p ON p.id=h.project_id WHERE p.handover_completed_at IS NULL AND h.status='pending'").get();
      const unpaidInvoices = await db.prepare("SELECT COUNT(*) AS n FROM workspace_invoices WHERE status IN ('draft','sent')").get();
      const unpaidMilestones = await db.prepare("SELECT COUNT(*) AS n FROM workspace_payment_milestones WHERE status IN ('due','upcoming')").get();
      const reviewQueueCount = Number(unsignedContracts?.n || 0) + Number(openStoreAccess?.n || 0) + Number(handoverPending?.n || 0) + Number(unpaidInvoices?.n || 0) + Number(unpaidMilestones?.n || 0) + Number(openTickets?.n || 0);
      const users = await db.prepare('SELECT id,name,email,role,email_verified_at,google_id,avatar_url,created_at,last_login FROM workspace_users ORDER BY id DESC LIMIT 100').all();
      return res.json({
        ok: true,
        stats: {
          total_users: Number(total?.n || 0), verified_users: Number(verified?.n || 0),
          unverified_users: Math.max(0, Number(total?.n || 0) - Number(verified?.n || 0)),
          admin_users: Number(admins?.n || 0), new_users_7d: Number(recent?.n || 0),
          projects: Number(projects?.n || 0), pending_approvals: Number(pendingApprovals?.n || 0),
          open_tickets: Number(openTickets?.n || 0), collected_cents: collectedCents,
          due_milestones: Number(dueMilestones?.n || 0), sent_invoices: Number(sentInvoices?.n || 0),
          payments_due_count: Number(dueMilestones?.n || 0) + Number(sentInvoices?.n || 0),
          review_queue_count: reviewQueueCount
        },
        users: users.map(publicWorkspaceUser)
      });
    } catch (error) {
      console.error('workspace admin dashboard failed:', error.message);
      return res.status(500).json({ error: 'Could not load the Workspace dashboard.' });
    }
  });

  app.get('/api/workspace/admin/approvals', requireUser, requireAdmin, async (req, res) => {
    try {
      const rawStatus = text(req.query.status, 30).toLowerCase();
      const statusFilter = APPROVAL_STATUSES.has(rawStatus) ? rawStatus : 'all';
      const rawKind = text(req.query.kind, 30).toLowerCase();
      const kindFilter = ['niche', 'product', 'design', 'document'].includes(rawKind) ? rawKind : 'all';
      const q = text(req.query.q, 120).toLowerCase();
      const rows = await db.prepare(
        `SELECT a.*, p.user_id, p.package_name, p.plan_key, u.name AS client_name, u.email AS client_email
         FROM workspace_approvals a
         JOIN workspace_projects p ON p.id = a.project_id
         JOIN workspace_users u ON u.id = p.user_id
         ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'changes_requested' THEN 1 ELSE 2 END,
                  COALESCE(a.updated_at, a.created_at) DESC, a.id DESC
         LIMIT 500`
      ).all();
      const items = rows.map((a) => ({
        id: a.id, project_id: a.project_id, user_id: a.user_id,
        client_name: a.client_name || '', client_email: a.client_email || '',
        package_name: a.package_name || '', plan_key: a.plan_key || '',
        kind: a.kind || 'product', title: a.title || '', description: a.description || '',
        preview_url: a.preview_url || '', meta: parseJson(a.meta_json, {}),
        status: a.status || 'pending', client_comment: a.client_comment || '', admin_response: a.admin_response || '',
        created_at: toIso(a.created_at), updated_at: toIso(a.updated_at), decided_at: toIso(a.decided_at)
      }));
      const counts = {
        total: items.length,
        pending: items.filter((a) => a.status === 'pending').length,
        approved: items.filter((a) => a.status === 'approved').length,
        rejected: items.filter((a) => a.status === 'rejected').length,
        changes_requested: items.filter((a) => a.status === 'changes_requested').length
      };
      let filtered = items;
      if (statusFilter !== 'all') filtered = filtered.filter((a) => a.status === statusFilter);
      if (kindFilter !== 'all') filtered = filtered.filter((a) => a.kind === kindFilter);
      if (q) filtered = filtered.filter((a) => `${a.title} ${a.description} ${a.client_name} ${a.client_email} ${a.package_name}`.toLowerCase().includes(q));
      return res.json({
        ok: true,
        counts,
        filtered_total: filtered.length,
        filters: { status: statusFilter, kind: kindFilter, q },
        items: filtered.slice(0, 300)
      });
    } catch (error) {
      console.error('workspace admin approvals failed:', error.message);
      return res.status(500).json({ error: 'Could not load approvals.' });
    }
  });

  app.get('/api/workspace/admin/review-queues', requireUser, requireAdmin, async (req, res) => {
    try {
      return res.json({ ok: true, ...await buildAdminReviewQueues() });
    } catch (error) {
      console.error('workspace admin review queues failed:', error.message);
      return res.status(500).json({ error: 'Could not load review queues.' });
    }
  });

  app.get('/api/workspace/admin/payments', requireUser, requireAdmin, async (req, res) => {
    try {
      return res.json({ ok: true, ...await buildAdminPaymentsData() });
    } catch (error) {
      console.error('workspace admin payments failed:', error.message);
      return res.status(500).json({ error: 'Could not load payments.' });
    }
  });

  app.get('/api/workspace/admin/clients', requireUser, requireAdmin, async (req, res) => {
    try {
      const q = text(req.query.q, 120).toLowerCase();
      const users = await db.prepare("SELECT * FROM workspace_users WHERE role='client' ORDER BY id DESC LIMIT 500").all();
      const filtered = q ? users.filter((u) => `${u.name || ''} ${u.email || ''}`.toLowerCase().includes(q)) : users;
      const clients = [];
      for (const user of filtered.slice(0, 200)) {
        const project = await ensureProject(user.id);
        const pendingApprovals = await db.prepare("SELECT COUNT(*) AS n FROM workspace_approvals WHERE project_id=? AND status='pending'").get(project.id);
        const openTickets = await db.prepare("SELECT COUNT(*) AS n FROM workspace_tickets WHERE project_id=? AND status NOT IN ('resolved','closed')").get(project.id);
        const paid = await db.prepare("SELECT COALESCE(SUM(amount_cents),0) AS n FROM workspace_invoices WHERE project_id=? AND status='paid'").get(project.id);
        const milestones = await getProjectMilestones(db, project.id);
        const support = supportState(project);
        const paySummary = scheduleSummary(milestones, Number(project.package_price_cents) || 0, Number(paid?.n || 0));
        const totalCents = paySummary.total_cents;
        const paidCents = paySummary.paid_cents;
        clients.push({
          ...clientSummary(user, project), total_cents: totalCents, paid_cents: paidCents,
          balance_cents: Math.max(0, totalCents - paidCents), payment_due_cents: Number(paySummary.due_cents) || 0,
          payment_due: !!paySummary.payment_due, handover_blocked: !!paySummary.handover_blocked,
          pending_approvals: Number(pendingApprovals?.n || 0),
          open_tickets: Number(openTickets?.n || 0), support_open: support.open, support_remaining_days: support.remaining_days
        });
      }
      return res.json({ ok: true, clients });
    } catch (error) {
      console.error('workspace admin clients failed:', error.message);
      return res.status(500).json({ error: 'Could not load Workspace clients.' });
    }
  });

  app.get('/api/workspace/admin/sources', requireUser, requireAdmin, async (req, res) => {
    try {
      const q = text(req.query.q, 120).toLowerCase();
      let leads = [];
      let orders = [];
      try {
        leads = await db.prepare('SELECT id,name,email,whatsapp,preferredNiche,investmentRange,pipeline_stage,created_at FROM leads ORDER BY id DESC LIMIT 100').all();
        orders = await db.prepare('SELECT id,order_ref,item_name,amount_cents,currency,status,customer_name,customer_email,created_at FROM orders ORDER BY id DESC LIMIT 100').all();
      } catch {}
      const match = (value) => !q || String(value || '').toLowerCase().includes(q);
      leads = leads.filter((l) => match(`${l.name || ''} ${l.email || ''} ${l.whatsapp || ''}`)).slice(0, 40).map((l) => ({ ...l, created_at: toIso(l.created_at) }));
      orders = orders.filter((o) => match(`${o.customer_name || ''} ${o.customer_email || ''} ${o.order_ref || ''} ${o.item_name || ''}`)).slice(0, 40).map((o) => ({ ...o, created_at: toIso(o.created_at) }));
      return res.json({ ok: true, leads, orders });
    } catch (error) {
      console.error('workspace admin sources failed:', error.message);
      return res.status(500).json({ error: 'Could not load leads and orders.' });
    }
  });

  app.post('/api/workspace/admin/clients', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const body = req.body || {};
      let lead = null;
      let order = null;
      if (body.lead_id) {
        try { lead = await db.prepare('SELECT * FROM leads WHERE id=?').get(intValue(body.lead_id, 0, 1)); }
        catch { lead = null; }
        if (!lead) return res.status(404).json({ error: 'Selected lead was not found.' });
      }
      if (body.order_id) {
        try { order = await db.prepare('SELECT * FROM orders WHERE id=?').get(intValue(body.order_id, 0, 1)); }
        catch { order = null; }
        if (!order) return res.status(404).json({ error: 'Selected order was not found.' });
      }
      const rawEmail = body.email || order?.customer_email || lead?.email || '';
      const email = normalizeEmail(rawEmail) || validEmail(rawEmail);
      if (!email) return res.status(400).json({ error: 'Enter a valid client email address, or pick a lead/order with an email.' });
      const name = text(body.name || order?.customer_name || lead?.name || email.split('@')[0], 120);
      if (name.length < 2) return res.status(400).json({ error: 'Enter the client name.' });
      const password = String(body.password || '');
      if (password) {
        const pwError = validatePassword(password);
        if (pwError) return res.status(400).json({ error: pwError });
      }
      let user = body.user_id ? await ensureUser(intValue(body.user_id, 0, 1)) : await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(email);
      if (body.user_id && !user) return res.status(404).json({ error: 'Workspace account not found.' });
      let inviteUrl = '';
      let inviteSent = false;
      let inviteError = '';
      if (!user) {
        const passwordHash = password ? await hashPassword(password) : '';
        const verifiedAt = password ? nowIso() : null;
        try {
          const info = await db.prepare('INSERT INTO workspace_users (name,email,password_hash,role,email_verified_at,created_at) VALUES (?,?,?,?,?,?)')
            .run(name, email, passwordHash, 'client', verifiedAt, nowIso());
          user = await ensureUser(info.lastInsertRowid) || await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(email);
        } catch (error) {
          if (!/unique|duplicate/i.test(error.message || '')) throw error;
          user = await db.prepare('SELECT * FROM workspace_users WHERE email=?').get(email);
        }
      } else if (password) {
        await db.prepare('UPDATE workspace_users SET password_hash=?, email_verified_at=COALESCE(email_verified_at, ?) WHERE id=?')
          .run(await hashPassword(password), nowIso(), user.id);
      }
      if (!user) throw new Error('Could not create Workspace account');
      if (!user.email_verified_at && !password) {
        const raw = await issueToken(user.id, 'password_reset', 7 * 24 * 60 * 60 * 1000);
        inviteUrl = `${publicSite}/workspace/reset/${encodeURIComponent(raw)}`;
        try {
          await sendWorkspaceEmail({
            to: user.email,
            subject: `Your ${brandName} Client Workspace is ready`,
            html: `<div style="font-family:Inter,Arial,sans-serif;line-height:1.6;color:#101a3a"><h2>Welcome to your Client Workspace</h2><p>Hi ${esc(name)}, your ${esc(brandName)} Client Workspace has been created. Set your password to sign in and view your project.</p><p><a href="${esc(inviteUrl)}" style="display:inline-block;background:#c8323e;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none;font-weight:700">Set your password</a></p><p>This link expires in 7 days.</p></div>`,
            text: `Welcome to your ${brandName} Client Workspace. Set your password: ${inviteUrl}`,
            brandName, sendGmailRaw, env
          });
          inviteSent = true;
        } catch (error) {
          inviteError = error.message;
          console.error('workspace client invite email failed:', error.message);
        }
      }
      const now = nowIso();
      let project = await ensureProject(user.id);
      const orderSnap = snapshotFromOrder(order);
      const packageName = text(body.package_name || orderSnap?.plan_name || order?.item_name || '', 160);
      const priceFromOrder = orderSnap ? orderSnap.total_cents : (order ? Number(order.amount_cents) || 0 : 0);
      const packagePrice = body.package_price_cents != null && body.package_price_cents !== ''
        ? intValue(body.package_price_cents, 0, 0, 100000000)
        : (body.package_price != null && body.package_price !== '' ? moneyToCents(body.package_price) : (priceFromOrder || Number(project.package_price_cents) || 0));
      const currencyRaw = String(body.currency || (orderSnap ? 'USD' : order?.currency) || project.currency || 'USD').toUpperCase();
      const currency = /^[A-Z]{3}$/.test(currencyRaw) ? currencyRaw : 'USD';
      const startDate = dateOnly(body.start_date) || dateOnly(project.start_date);
      const launchDate = dateOnly(body.launch_date) || dateOnly(project.launch_date);
      const supportDays = body.support_days != null && body.support_days !== '' ? intValue(body.support_days, 30, 0, 3650) : intValue(project.support_days, 30, 0, 3650);
      const revisionLimit = body.revision_limit != null && body.revision_limit !== '' ? intValue(body.revision_limit, 2, 0, 100) : intValue(project.revision_limit, 2, 0, 100);
      const sourceLeadId = lead ? lead.id : (project.source_lead_id || null);
      const sourceOrderId = order ? order.id : (project.source_order_id || null);
      const status = PROJECT_STATUSES.has(body.status) ? body.status : (project.status || 'active');
      const newlyLinked = (lead && project.source_lead_id !== lead.id) || (order && project.source_order_id !== order.id);
      await db.prepare('UPDATE workspace_projects SET package_name=?, package_price_cents=?, currency=?, start_date=?, launch_date=?, support_days=?, revision_limit=?, status=?, source_lead_id=?, source_order_id=?, updated_at=? WHERE id=?')
        .run(packageName || project.package_name || '', packagePrice, currency, startDate, launchDate, supportDays, revisionLimit, status, sourceLeadId, sourceOrderId, now, project.id);
      if (newlyLinked) {
        await addTimeline(project.id, { type: 'milestone', title: order ? 'Project created from your order' : 'Project created from your enquiry', body: packageName || '', actorId: req.workspaceSession.id });
      }
      if (orderSnap) await applyOrderScheduleToProject(user.id, order);
      await addActivity(project.id, req.workspaceSession.id, 'client_saved', `${user.email} - ${packageName || 'project setup'}`);
      const created = await adminClientDetail(user.id);
      return res.status(body.user_id ? 200 : 201).json({ ok: true, client: created, invite_sent: inviteSent, invite_error: inviteError, ...(devTokens && inviteUrl ? { invite_url: inviteUrl } : {}) });
    } catch (error) {
      console.error('workspace admin create client failed:', error.message);
      return res.status(500).json({ error: 'Could not create the Workspace client.' });
    }
  });

  app.get('/api/workspace/admin/clients/:userId', requireUser, requireAdmin, async (req, res) => {
    try {
      const detail = await adminClientDetail(intValue(req.params.userId, 0, 1));
      if (!detail) return res.status(404).json({ error: 'Client not found.' });
      return res.json(detail);
    } catch (error) {
      console.error('workspace admin client detail failed:', error.message);
      return res.status(500).json({ error: 'Could not load this client.' });
    }
  });

  app.post('/api/workspace/admin/clients/:userId/payments/schedule', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const existing = await getProjectMilestones(db, project.id);
      if (existing.length) return res.status(409).json({ error: 'This project already has a payment schedule.' });
      const body = req.body || {};
      const planKey = normalizePlanKey(body.plan_key);
      if (!planKey) return res.status(400).json({ error: 'Choose Starter, Pro or Elite.' });
      const total = body.total_cents != null && body.total_cents !== ''
        ? intValue(body.total_cents, 0, 0, 100000000)
        : (body.total != null && body.total !== '' ? moneyToCents(body.total) : Number(project.package_price_cents) || 0);
      if (total <= 0) return res.status(400).json({ error: 'Set a package total greater than zero before creating the payment schedule.' });
      const planName = text(body.plan_name, 160) || (PLAN_NAMES[planKey] + ' Plan');
      const snapshot = buildScheduleSnapshot(planKey, planName, total);
      if (!snapshot) return res.status(400).json({ error: 'Could not build a schedule for that plan total.' });
      const now = nowIso();
      await db.prepare('UPDATE workspace_projects SET package_name=?, package_price_cents=?, currency=?, plan_key=?, updated_at=? WHERE id=?')
        .run(project.package_name || planName, total, 'USD', planKey, now, project.id);
      await ensureProjectMilestones(db, { ...project, plan_key: planKey }, { snapshot, paidOrder: null });
      await addTimeline(project.id, { type: 'payment', title: 'Payment schedule set', body: `${planName}: ${snapshot.milestones.map((m) => `${m.label} ${m.percent}%`).join(' · ')}`, actorId: req.workspaceSession.id });
      await addActivity(project.id, req.workspaceSession.id, 'payment_schedule_created', `${planName} (${formatUsd(total)})`);
      return res.status(201).json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin payment schedule failed:', error.message);
      return res.status(500).json({ error: 'Could not create the payment schedule.' });
    }
  });

  app.patch('/api/workspace/admin/clients/:userId/payments/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const id = intValue(req.params.id, 0, 1);
      const milestone = await db.prepare('SELECT * FROM workspace_payment_milestones WHERE id=? AND project_id=?').get(id, project.id);
      if (!milestone) return res.status(404).json({ error: 'Payment milestone not found.' });
      const b = req.body || {};
      const action = String(b.action || '').trim();
      const now = nowIso();
      if (action === 'mark_paid') {
        if (milestone.status === 'void') return res.status(409).json({ error: 'Void milestones cannot be marked paid. Restore the milestone first.' });
        const method = text(b.method, 120) || 'manual';
        const paidResult = await markMilestonePaid(db, milestone, { method, paidAt: b.paid_at || now, notes: multiline(b.notes, 1000) });
        if (paidResult.changed) {
          await refreshMilestoneStatusAfterPayment(db, project.id, milestone.label, milestone.amount_cents, method);
          await addActivity(project.id, req.workspaceSession.id, 'milestone_paid', `${milestone.label}: ${formatUsd(milestone.amount_cents)} (${method})`);
        }
        await db.prepare('UPDATE workspace_payment_milestones SET due_date=?, updated_at=? WHERE id=?')
          .run(b.due_date !== undefined ? dateOnly(b.due_date) : milestone.due_date, now, milestone.id);
      } else if (['mark_due', 'restore', 'void'].includes(action)) {
        if (milestone.status === 'paid') return res.status(409).json({ error: 'Paid milestones cannot be changed.' });
        const nextStatus = action === 'mark_due' ? 'due' : action === 'restore' ? 'upcoming' : 'void';
        await db.prepare('UPDATE workspace_payment_milestones SET status=?, due_date=?, updated_at=? WHERE id=?')
          .run(nextStatus, b.due_date !== undefined ? dateOnly(b.due_date) : milestone.due_date, now, milestone.id);
        await addActivity(project.id, req.workspaceSession.id, 'payment_milestone_updated', `${milestone.label}: ${milestone.status} -> ${nextStatus}`);
      } else if (b.due_date !== undefined) {
        await db.prepare('UPDATE workspace_payment_milestones SET due_date=?, updated_at=? WHERE id=?').run(dateOnly(b.due_date), now, milestone.id);
      } else {
        return res.status(400).json({ error: 'Choose an action for this payment milestone.' });
      }
      return res.json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin payment milestone update failed:', error.message);
      return res.status(500).json({ error: 'Could not update the payment milestone.' });
    }
  });

  app.patch('/api/workspace/admin/clients/:userId/project', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const body = req.body || {};
      const now = nowIso();
      const packageName = body.package_name !== undefined ? text(body.package_name, 160) : project.package_name;
      const packagePrice = body.package_price_cents !== undefined ? intValue(body.package_price_cents, 0, 0, 100000000) : (body.package_price !== undefined ? moneyToCents(body.package_price) : Number(project.package_price_cents) || 0);
      const currency = body.currency !== undefined && /^[A-Z]{3}$/.test(String(body.currency).toUpperCase()) ? String(body.currency).toUpperCase() : project.currency;
      const startDate = body.start_date !== undefined ? dateOnly(body.start_date) : dateOnly(project.start_date);
      const launchDate = body.launch_date !== undefined ? dateOnly(body.launch_date) : dateOnly(project.launch_date);
      const supportDays = body.support_days !== undefined ? intValue(body.support_days, 30, 0, 3650) : intValue(project.support_days, 30, 0, 3650);
      const revisionLimit = body.revision_limit !== undefined ? intValue(body.revision_limit, 2, 0, 100) : intValue(project.revision_limit, 2, 0, 100);
      const contractRequired = body.contract_required !== undefined ? (body.contract_required ? 1 : 0) : Number(project.contract_required) || 0;
      const status = body.status !== undefined && PROJECT_STATUSES.has(body.status) ? body.status : project.status;
      let handoverAt = project.handover_completed_at;
      let handoverChanged = false;
      if (body.handover_completed_at !== undefined) {
        if (body.handover_completed_at === true || body.handover_completed_at === 'now') {
          if (!project.handover_completed_at) { handoverAt = now; handoverChanged = true; }
        } else if (body.handover_completed_at === false || body.handover_completed_at === null || body.handover_completed_at === '') {
          handoverAt = null; handoverChanged = !!project.handover_completed_at;
        } else {
          const parsed = toIso(body.handover_completed_at);
          if (parsed && parsed !== toIso(project.handover_completed_at)) { handoverAt = parsed; handoverChanged = true; }
        }
      }
      if (handoverAt && !project.handover_completed_at) {
        const block = await blockingMilestoneUnpaid(db, project.id);
        if (block) {
          return res.status(409).json({
            error: `The final payment of ${formatUsd(block.amount_cents)} (${block.label}) must be paid before handover can be completed.`,
            code: 'payment_due', milestone: serializeMilestone(block, project)
          });
        }
      }
      await db.prepare('UPDATE workspace_projects SET package_name=?, package_price_cents=?, currency=?, start_date=?, launch_date=?, support_days=?, revision_limit=?, contract_required=?, status=?, handover_completed_at=?, updated_at=? WHERE id=?')
        .run(packageName, packagePrice, currency, startDate, launchDate, supportDays, revisionLimit, contractRequired, status, handoverAt, now, project.id);
      if (handoverAt) await refreshMilestoneDue(db, { ...project, handover_completed_at: handoverAt, status });
      await addActivity(project.id, req.workspaceSession.id, 'project_updated', `Package: ${packageName || '-'}; price: ${money(packagePrice, currency)}; launch: ${launchDate || '-'}; status: ${status}`);
      if (handoverChanged) {
        if (handoverAt) {
          await addTimeline(project.id, { type: 'milestone', title: 'Handover completed - support and training are now open', body: `Support period: ${supportDays} days. Training resources and your referral link are unlocked.`, actorId: req.workspaceSession.id });
          await addActivity(project.id, req.workspaceSession.id, 'handover_completed', `Support days: ${supportDays}`);
        } else {
          await addTimeline(project.id, { type: 'update', title: 'Handover reopened', body: 'Nexatech reopened the project handover.', actorId: req.workspaceSession.id });
        }
      }
      return res.json(await adminClientDetail(userId));
    } catch (error) {
      console.error('workspace admin project update failed:', error.message);
      return res.status(500).json({ error: 'Could not update this project.' });
    }
  });

  app.patch('/api/workspace/admin/clients/:userId/stages/:key', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const stage = await db.prepare('SELECT * FROM workspace_stages WHERE project_id=? AND stage_key=?').get(project.id, String(req.params.key || '').trim());
      if (!stage) return res.status(404).json({ error: 'Stage not found.' });
      const status = req.body?.status !== undefined ? String(req.body.status) : stage.status;
      if (!STAGE_STATUSES.has(status)) return res.status(400).json({ error: 'Invalid stage status.' });
      if (['in_progress', 'completed'].includes(status) && status !== stage.status && await contractBlocks(project)) {
        return res.status(409).json({ error: 'Work cannot start before the client accepts the agreement. Send the contract and wait for signature, or turn off the contract requirement.', code: 'contract_required' });
      }
      if (String(stage.stage_key) === 'launch' && status === 'completed' && stage.status !== 'completed') {
        const block = await blockingMilestoneUnpaid(db, project.id);
        if (block) {
          return res.status(409).json({
            error: `The final payment of ${formatUsd(block.amount_cents)} (${block.label}) must be paid before launch can be completed.`,
            code: 'payment_due', milestone: serializeMilestone(block, project)
          });
        }
      }
      const now = nowIso();
      const title = req.body?.title !== undefined ? text(req.body.title, 120) || stage.title : stage.title;
      const description = req.body?.description !== undefined ? multiline(req.body.description, 1000) : (stage.description || '');
      const adminNote = req.body?.admin_note !== undefined ? multiline(req.body.admin_note, 2000) : (stage.admin_note || '');
      let startedAt = stage.started_at;
      let completedAt = stage.completed_at;
      if (status === 'in_progress' && !startedAt) startedAt = now;
      if (status === 'completed') { if (!startedAt) startedAt = now; if (!completedAt) completedAt = now; }
      if (status !== 'completed') completedAt = null;
      await db.prepare('UPDATE workspace_stages SET title=?, description=?, status=?, admin_note=?, started_at=?, completed_at=?, updated_at=? WHERE id=?')
        .run(title, description, status, adminNote, startedAt, completedAt, now, stage.id);
      const statusChanged = status !== stage.status;
      const noteChanged = adminNote !== (stage.admin_note || '');
      if (statusChanged) {
        const label = status === 'in_progress' ? 'in progress' : status;
        await addTimeline(project.id, { type: 'stage', title: `${title} is now ${label}`, body: adminNote, actorId: req.workspaceSession.id });
        await addActivity(project.id, req.workspaceSession.id, 'stage_updated', `${title}: ${stage.status} -> ${status}`);
      } else if (noteChanged) {
        await addTimeline(project.id, { type: 'stage', title: `Update on ${title}`, body: adminNote, actorId: req.workspaceSession.id });
        await addActivity(project.id, req.workspaceSession.id, 'stage_note_updated', title);
      }
      await refreshMilestoneDue(db, project);
      return res.json(await adminClientDetail(userId));
    } catch (error) {
      console.error('workspace admin stage update failed:', error.message);
      return res.status(500).json({ error: 'Could not update the project stage.' });
    }
  });

  app.post('/api/workspace/admin/clients/:userId/approvals', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const kind = ['niche', 'product', 'design', 'document'].includes(req.body?.kind) ? req.body.kind : 'product';
      const title = text(req.body?.title, 160);
      const description = multiline(req.body?.description, 3000);
      const previewUrl = validHttpUrl(req.body?.preview_url);
      const meta = req.body?.meta && typeof req.body.meta === 'object' ? JSON.stringify(req.body.meta).slice(0, 4000) : '{}';
      if (title.length < 2) return res.status(400).json({ error: 'Add a title for this approval item.' });
      const now = nowIso();
      const info = await db.prepare('INSERT INTO workspace_approvals (project_id,kind,title,description,preview_url,meta_json,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(project.id, kind, title, description, previewUrl, meta, 'pending', now, now);
      await addTimeline(project.id, { type: 'approval', title: `New ${kind} ready for your approval: ${title}`, body: 'Open Build to review and respond.', actorId: req.workspaceSession.id });
      await addActivity(project.id, req.workspaceSession.id, 'approval_created', `${kind}: ${title}`);
      return res.status(201).json({ ok: true, approval_id: info.lastInsertRowid, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin approval create failed:', error.message);
      return res.status(500).json({ error: 'Could not create the approval item.' });
    }
  });

  app.patch('/api/workspace/admin/clients/:userId/approvals/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const id = intValue(req.params.id, 0, 1);
      const item = await db.prepare('SELECT * FROM workspace_approvals WHERE id=? AND project_id=?').get(id, project.id);
      if (!item) return res.status(404).json({ error: 'Approval item not found.' });
      const body = req.body || {};
      const title = body.title !== undefined ? text(body.title, 160) : item.title;
      const description = body.description !== undefined ? multiline(body.description, 3000) : (item.description || '');
      const previewUrl = body.preview_url !== undefined ? validHttpUrl(body.preview_url) : (item.preview_url || '');
      const adminResponse = body.admin_response !== undefined ? multiline(body.admin_response, 2000) : (item.admin_response || '');
      const now = nowIso();
      let status = item.status;
      if (body.status !== undefined) {
        if (!APPROVAL_STATUSES.has(body.status)) return res.status(400).json({ error: 'Invalid approval status.' });
        status = body.status;
      }
      if (body.reset === true) {
        await db.prepare('UPDATE workspace_approvals SET title=?, description=?, preview_url=?, admin_response=?, status=?, client_comment=?, decided_at=NULL, updated_at=? WHERE id=?')
          .run(title, description, previewUrl, adminResponse, 'pending', '', now, id);
        await addTimeline(project.id, { type: 'approval', title: `Updated item ready for approval: ${title}`, body: adminResponse, actorId: req.workspaceSession.id });
        await addActivity(project.id, req.workspaceSession.id, 'approval_reopened', title);
      } else {
        await db.prepare('UPDATE workspace_approvals SET title=?, description=?, preview_url=?, admin_response=?, status=?, updated_at=? WHERE id=?')
          .run(title, description, previewUrl, adminResponse, status, now, id);
        await addActivity(project.id, req.workspaceSession.id, 'approval_updated', title);
      }
      await refreshMilestoneDue(db, project);
      return res.json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin approval update failed:', error.message);
      return res.status(500).json({ error: 'Could not update the approval item.' });
    }
  });

  app.delete('/api/workspace/admin/clients/:userId/approvals/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const id = intValue(req.params.id, 0, 1);
      const item = await db.prepare('SELECT * FROM workspace_approvals WHERE id=? AND project_id=?').get(id, project.id);
      if (!item) return res.status(404).json({ error: 'Approval item not found.' });
      await db.prepare('DELETE FROM workspace_approvals WHERE id=? AND project_id=?').run(id, project.id);
      await addActivity(project.id, req.workspaceSession.id, 'approval_deleted', item.title);
      await refreshMilestoneDue(db, project);
      return res.json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin approval delete failed:', error.message);
      return res.status(500).json({ error: 'Could not delete the approval item.' });
    }
  });

  app.post('/api/workspace/admin/clients/:userId/files', requireUser, requireAdmin, requireCsrf, largeJson, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const body = req.body || {};
      const category = ['deliverable', 'brand', 'document', 'report', 'other'].includes(body.category) ? body.category : 'deliverable';
      const description = text(body.description, 600);
      if (body.url && !body.data_base64 && !body.data) {
        const url = validHttpUrl(body.url);
        if (!url) return res.status(400).json({ error: 'Enter a valid link starting with http:// or https://.' });
        const name = text(body.name, 180) || 'Shared link';
        await db.prepare('INSERT INTO workspace_files (project_id,uploaded_by_role,uploaded_by_id,category,name,mime,size,url,description,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(project.id, 'admin', req.workspaceSession.id, category, name, 'text/uri-list', 0, url, description, nowIso());
        await addTimeline(project.id, { type: 'file', title: `New file shared: ${name}`, body: description, actorId: req.workspaceSession.id });
        await addActivity(project.id, req.workspaceSession.id, 'file_link_added', name);
        return res.status(201).json({ ok: true, client: await adminClientDetail(userId) });
      }
      const parsed = parseFilePayload(body);
      if (parsed.error) return res.status(400).json({ error: parsed.error });
      await db.prepare('INSERT INTO workspace_files (project_id,uploaded_by_role,uploaded_by_id,category,name,mime,size,content_base64,description,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(project.id, 'admin', req.workspaceSession.id, category, parsed.name, parsed.mime, parsed.size, parsed.content_base64, description, nowIso());
      await addTimeline(project.id, { type: 'file', title: `New file shared: ${parsed.name}`, body: description, actorId: req.workspaceSession.id });
      await addActivity(project.id, req.workspaceSession.id, 'file_uploaded', `${parsed.name} (${formatBytes(parsed.size)})`);
      return res.status(201).json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin file create failed:', error.message);
      return res.status(500).json({ error: 'Could not add the file.' });
    }
  });

  app.delete('/api/workspace/admin/clients/:userId/files/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const id = intValue(req.params.id, 0, 1);
      const file = await db.prepare('SELECT * FROM workspace_files WHERE id=? AND project_id=?').get(id, project.id);
      if (!file) return res.status(404).json({ error: 'File not found.' });
      await db.prepare('DELETE FROM workspace_files WHERE id=? AND project_id=?').run(id, project.id);
      await addActivity(project.id, req.workspaceSession.id, 'file_deleted', file.name);
      return res.json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin file delete failed:', error.message);
      return res.status(500).json({ error: 'Could not delete the file.' });
    }
  });

  app.post('/api/workspace/admin/clients/:userId/timeline', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const title = text(req.body?.title, 240);
      const body = multiline(req.body?.body, 4000);
      const type = ['update', 'milestone', 'stage', 'payment', 'approval', 'file', 'support'].includes(req.body?.type) ? req.body.type : 'update';
      const visible = req.body?.visible_to_client === false || req.body?.visible_to_client === 0 ? 0 : 1;
      if (title.length < 2) return res.status(400).json({ error: 'Add a title for the timeline update.' });
      await addTimeline(project.id, { type, title, body, visible, actorId: req.workspaceSession.id });
      await addActivity(project.id, req.workspaceSession.id, 'timeline_added', `${visible ? 'Client-visible' : 'Internal'}: ${title}`);
      return res.status(201).json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin timeline add failed:', error.message);
      return res.status(500).json({ error: 'Could not add the timeline update.' });
    }
  });

  app.put('/api/workspace/admin/clients/:userId/contract', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const existing = await db.prepare('SELECT * FROM workspace_contracts WHERE project_id=?').get(project.id);
      const body = req.body || {};
      const reset = body.reset === true;
      if (existing && existing.status === 'signed' && !reset) return res.status(409).json({ error: 'This contract is already signed. Use reset to prepare a new version.', code: 'contract_signed' });
      const settings = existing ? null : await getSettings();
      const title = text(body.title, 180) || existing?.title || 'Client Services Agreement';
      const scope = multiline(body.scope, 12000) || existing?.scope || settings?.contract_scope_template || '';
      const timeline = multiline(body.timeline, 6000) || existing?.timeline || settings?.contract_timeline_template || '';
      const refundPolicy = multiline(body.refund_policy, 6000) || existing?.refund_policy || settings?.contract_refund_template || '';
      const requested = ['draft', 'sent'].includes(body.status) ? body.status : 'sent';
      if (scope.length < 10) return res.status(400).json({ error: 'Add the project scope to the contract.' });
      const now = nowIso();
      if (existing) {
        if (reset) {
          await db.prepare("UPDATE workspace_contracts SET title=?, scope=?, timeline=?, refund_policy=?, status=?, prepared_at=?, signed_name='', signed_email='', signed_at=NULL, signed_ip='', signer_user_agent='', updated_at=? WHERE project_id=?")
            .run(title, scope, timeline, refundPolicy, requested, now, now, project.id);
        } else {
          await db.prepare('UPDATE workspace_contracts SET title=?, scope=?, timeline=?, refund_policy=?, status=?, prepared_at=COALESCE(prepared_at, ?), updated_at=? WHERE project_id=?')
            .run(title, scope, timeline, refundPolicy, requested, now, now, project.id);
        }
      } else {
        await db.prepare('INSERT INTO workspace_contracts (project_id,title,scope,timeline,refund_policy,status,prepared_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(project.id, title, scope, timeline, refundPolicy, requested, now, now);
      }
      await db.prepare('UPDATE workspace_projects SET contract_required=1, updated_at=? WHERE id=?').run(now, project.id);
      if (requested === 'sent') {
        const wasSent = existing && existing.status === 'sent' && !reset;
        if (!wasSent) {
          await addTimeline(project.id, { type: 'milestone', title: 'Your agreement is ready to review and sign', body: 'Open Contract to read the scope, timeline and refund policy, then sign to start work.', actorId: req.workspaceSession.id });
          await addActivity(project.id, req.workspaceSession.id, 'contract_sent', title);
        }
      } else {
        await addActivity(project.id, req.workspaceSession.id, 'contract_saved', `${title} (draft)`);
      }
      return res.json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin contract save failed:', error.message);
      return res.status(500).json({ error: 'Could not save the contract.' });
    }
  });

  app.post('/api/workspace/admin/clients/:userId/invoices', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const b = req.body || {};
      const out = await createInvoice(await ensureProject(userId), b);
      if (out.error) return res.status(out.status || 400).json({ error: out.error });
      await addTimeline((await ensureProject(userId)).id, { type: 'payment', title: `New invoice: ${out.invoice.number} - ${money(out.invoice.amount_cents, out.invoice.currency)}`, body: out.invoice.description, actorId: req.workspaceSession.id });
      await addActivity((await ensureProject(userId)).id, req.workspaceSession.id, 'invoice_created', `${out.invoice.number} ${money(out.invoice.amount_cents, out.invoice.currency)}`);
      return res.status(201).json({ ok: true, invoice_id: out.invoice.id, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin invoice create failed:', error.message);
      return res.status(500).json({ error: 'Could not create the invoice.' });
    }
  });

  app.patch('/api/workspace/admin/clients/:userId/invoices/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const inv = await db.prepare('SELECT * FROM workspace_invoices WHERE id=? AND project_id=?').get(intValue(req.params.id, 0, 1), project.id);
      if (!inv) return res.status(404).json({ error: 'Invoice not found.' });
      const b = req.body || {};
      const status = b.status !== undefined ? b.status : inv.status;
      if (!INVOICE_STATUSES.has(status)) return res.status(400).json({ error: 'Invalid invoice status.' });
      const amount = b.amount_cents != null && b.amount_cents !== '' ? intValue(b.amount_cents, 0, 0, 100000000) : (b.amount != null && b.amount !== '' ? moneyToCents(b.amount) : Number(inv.amount_cents));
      const description = b.description !== undefined ? text(b.description, 240) : inv.description;
      if (amount <= 0) return res.status(400).json({ error: 'Enter an invoice amount greater than zero.' });
      if (!description) return res.status(400).json({ error: 'Add a description for the invoice.' });
      const cur = String(b.currency || inv.currency || 'USD').toUpperCase();
      const currency = /^[A-Z]{3}$/.test(cur) ? cur : 'USD';
      const now = nowIso();
      const issued = b.issued_at !== undefined ? toIso(b.issued_at) : inv.issued_at;
      const paid = status === 'paid' ? (toIso(b.paid_at) || toIso(inv.paid_at) || now) : null;
      await db.prepare('UPDATE workspace_invoices SET description=?, amount_cents=?, currency=?, status=?, due_date=?, issued_at=?, paid_at=?, payment_method=?, notes=?, updated_at=? WHERE id=?')
        .run(description, amount, currency, status, b.due_date !== undefined ? dateOnly(b.due_date) : inv.due_date, issued, paid, b.payment_method !== undefined ? text(b.payment_method, 120) : inv.payment_method, b.notes !== undefined ? multiline(b.notes, 2000) : inv.notes, now, inv.id);
      if (inv.milestone_id) {
        const milestone = await db.prepare('SELECT * FROM workspace_payment_milestones WHERE id=? AND project_id=?').get(inv.milestone_id, project.id);
        if (milestone) {
          if (status === 'paid' && milestone.status !== 'paid') {
            const method = (b.payment_method !== undefined ? text(b.payment_method, 120) : inv.payment_method) || 'manual';
            const res = await markMilestonePaid(db, milestone, { method, paidAt: paid });
            if (res.changed) {
              await refreshMilestoneStatusAfterPayment(db, project.id, milestone.label, milestone.amount_cents, method);
              await addActivity(project.id, req.workspaceSession.id, 'milestone_paid', `${milestone.label}: ${formatUsd(milestone.amount_cents)} (invoice ${inv.number})`);
            }
          } else if (status === 'sent' && milestone.status === 'upcoming') {
            await db.prepare("UPDATE workspace_payment_milestones SET status='due', updated_at=? WHERE id=?").run(now, milestone.id);
          }
        }
      }
      await addActivity(project.id, req.workspaceSession.id, 'invoice_updated', `${inv.number}: ${inv.status} -> ${status}, ${money(amount, currency)}`);
      return res.json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin invoice update failed:', error.message);
      return res.status(500).json({ error: 'Could not update the invoice.' });
    }
  });

  app.delete('/api/workspace/admin/clients/:userId/invoices/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const inv = await db.prepare('SELECT * FROM workspace_invoices WHERE id=? AND project_id=?').get(intValue(req.params.id, 0, 1), project.id);
      if (!inv) return res.status(404).json({ error: 'Invoice not found.' });
      await db.prepare('DELETE FROM workspace_invoices WHERE id=?').run(inv.id);
      await addActivity(project.id, req.workspaceSession.id, 'invoice_deleted', `${inv.number} ${money(inv.amount_cents, inv.currency)}`);
      return res.json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin invoice delete failed:', error.message);
      return res.status(500).json({ error: 'Could not delete the invoice.' });
    }
  });

  app.get('/api/workspace/admin/invoices/:id/pdf', requireUser, requireAdmin, async (req, res) => {
    try {
      const inv = await db.prepare('SELECT * FROM workspace_invoices WHERE id=?').get(intValue(req.params.id, 0, 1));
      if (!inv) return res.status(404).json({ error: 'Invoice not found.' });
      const project = await db.prepare('SELECT * FROM workspace_projects WHERE id=?').get(inv.project_id);
      const user = project ? await ensureUser(project.user_id) : null;
      if (!project || !user) return res.status(404).json({ error: 'Invoice client not found.' });
      const settings = await getSettings();
      return sendPdf(res, buildPdf(invoiceLines(project, inv, user, settings)), `${String(inv.number).replace(/[^A-Za-z0-9._-]/g, '')}.pdf`);
    } catch (error) {
      console.error('workspace admin invoice pdf failed:', error.message);
      return res.status(500).json({ error: 'Could not generate the invoice PDF.' });
    }
  });

  app.patch('/api/workspace/admin/clients/:userId/store-access', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const ex = await db.prepare('SELECT * FROM workspace_store_access WHERE project_id=?').get(project.id);
      const b = req.body || {};
      const status = b.status !== undefined ? b.status : (ex?.status || 'requested');
      if (!STORE_STATUSES.has(status)) return res.status(400).json({ error: 'Invalid store access status.' });
      const storeUrl = b.store_url !== undefined ? validHttpUrl(b.store_url) : (ex?.store_url || '');
      const platform = b.platform !== undefined ? text(b.platform, 60) : (ex?.platform || '');
      const collab = b.collaborator_email !== undefined ? validEmail(b.collaborator_email) : (ex?.collaborator_email || '');
      if (b.collaborator_email && !collab) return res.status(400).json({ error: 'Enter a valid collaborator email address.' });
      if (b.store_url && !storeUrl) return res.status(400).json({ error: 'Store URL must start with http:// or https://.' });
      const note = b.admin_note !== undefined ? multiline(b.admin_note, 1500) : (ex?.admin_note || '');
      const now = nowIso();
      const submitted = ex?.submitted_at || (storeUrl || collab ? now : null);
      const verified = status === 'verified' ? (ex?.verified_at || now) : null;
      if (ex) {
        await db.prepare('UPDATE workspace_store_access SET store_url=?, platform=?, collaborator_email=?, status=?, admin_note=?, submitted_at=?, verified_at=?, updated_at=? WHERE project_id=?')
          .run(storeUrl, platform, collab, status, note, submitted, verified, now, project.id);
      } else {
        await db.prepare('INSERT INTO workspace_store_access (project_id,store_url,platform,collaborator_email,status,admin_note,submitted_at,verified_at,requested_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(project.id, storeUrl, platform, collab, status, note, submitted, verified, now, now);
      }
      await addActivity(project.id, req.workspaceSession.id, 'store_access_updated', `${status}${storeUrl ? ' - ' + storeUrl : ''}`);
      if (status === 'verified' && ex?.status !== 'verified') {
        await addTimeline(project.id, { type: 'milestone', title: 'Store access verified', body: 'Collaborator access to your store is confirmed. No passwords are ever requested or stored.', actorId: req.workspaceSession.id });
      }
      return res.json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin store access failed:', error.message);
      return res.status(500).json({ error: 'Could not update store access.' });
    }
  });

  app.post('/api/workspace/admin/clients/:userId/handover', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const b = req.body || {};
      const title = text(b.title, 220);
      if (title.length < 2) return res.status(400).json({ error: 'Add a title for the handover item.' });
      const maxOrder = await db.prepare('SELECT COALESCE(MAX(sort_order),0) AS n FROM workspace_handover_items WHERE project_id=?').get(project.id);
      const info = await db.prepare('INSERT INTO workspace_handover_items (project_id,title,description,category,status,sort_order,updated_at) VALUES (?,?,?,?,?,?,?)')
        .run(project.id, title, multiline(b.description, 1000), text(b.category, 40) || 'launch', 'pending', intValue(b.sort_order, Number(maxOrder?.n || 0) + 1, 0, 9999), nowIso());
      await addActivity(project.id, req.workspaceSession.id, 'handover_item_added', title);
      return res.status(201).json({ ok: true, item_id: info.lastInsertRowid, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin handover add failed:', error.message);
      return res.status(500).json({ error: 'Could not add the handover item.' });
    }
  });

  app.patch('/api/workspace/admin/clients/:userId/handover/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const item = await db.prepare('SELECT * FROM workspace_handover_items WHERE id=? AND project_id=?').get(intValue(req.params.id, 0, 1), project.id);
      if (!item) return res.status(404).json({ error: 'Handover item not found.' });
      const b = req.body || {};
      const status = b.status !== undefined ? b.status : item.status;
      if (!['pending', 'completed'].includes(status)) return res.status(400).json({ error: 'Handover status must be pending or completed.' });
      const title = b.title !== undefined ? text(b.title, 220) : item.title;
      if (title.length < 2) return res.status(400).json({ error: 'Add a title for the handover item.' });
      const now = nowIso();
      const doneAt = status === 'completed' ? (item.completed_at || now) : null;
      await db.prepare('UPDATE workspace_handover_items SET title=?, description=?, category=?, sort_order=?, status=?, completed_at=?, updated_at=? WHERE id=?')
        .run(title, b.description !== undefined ? multiline(b.description, 1000) : (item.description || ''), b.category !== undefined ? text(b.category, 40) || 'launch' : (item.category || 'launch'), b.sort_order !== undefined ? intValue(b.sort_order, item.sort_order, 0, 9999) : item.sort_order, status, doneAt, now, item.id);
      await addActivity(project.id, req.workspaceSession.id, 'handover_item_updated', `${title}: ${status}`);
      if (status === 'completed' && item.status !== 'completed') {
        await addTimeline(project.id, { type: 'milestone', title: `Handover checked: ${title}`, body: 'This handover item is complete.', actorId: req.workspaceSession.id });
      }
      return res.json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin handover update failed:', error.message);
      return res.status(500).json({ error: 'Could not update the handover item.' });
    }
  });

  app.delete('/api/workspace/admin/clients/:userId/handover/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const userId = intValue(req.params.userId, 0, 1);
      if (!await ensureUser(userId)) return res.status(404).json({ error: 'Client not found.' });
      const project = await ensureProject(userId);
      const item = await db.prepare('SELECT * FROM workspace_handover_items WHERE id=? AND project_id=?').get(intValue(req.params.id, 0, 1), project.id);
      if (!item) return res.status(404).json({ error: 'Handover item not found.' });
      await db.prepare('DELETE FROM workspace_handover_items WHERE id=? AND project_id=?').run(item.id, project.id);
      await addActivity(project.id, req.workspaceSession.id, 'handover_item_deleted', item.title);
      return res.json({ ok: true, client: await adminClientDetail(userId) });
    } catch (error) {
      console.error('workspace admin handover delete failed:', error.message);
      return res.status(500).json({ error: 'Could not delete the handover item.' });
    }
  });

  app.get('/api/workspace/admin/tickets', requireUser, requireAdmin, async (req, res) => {
    try {
      const status = text(req.query.status, 30);
      const q = text(req.query.q, 120).toLowerCase();
      let rows = await db.prepare('SELECT t.*, p.user_id, u.name AS client_name, u.email AS client_email FROM workspace_tickets t JOIN workspace_projects p ON p.id=t.project_id JOIN workspace_users u ON u.id=p.user_id ORDER BY t.updated_at DESC, t.id DESC LIMIT 500').all();
      if (status && status !== 'all') rows = rows.filter((t) => t.status === status);
      if (q) rows = rows.filter((t) => `${t.subject} ${t.client_name || ''} ${t.client_email || ''}`.toLowerCase().includes(q));
      rows = rows.slice(0, 200);
      const replies = await db.prepare('SELECT * FROM workspace_ticket_replies ORDER BY id ASC').all();
      const byTicket = new Map();
      for (const r of replies) {
        if (!byTicket.has(r.ticket_id)) byTicket.set(r.ticket_id, []);
        byTicket.get(r.ticket_id).push({ id: r.id, author_role: r.author_role, body: r.body, created_at: toIso(r.created_at) });
      }
      const tickets = rows.map((t) => ({
        id: t.id, project_id: t.project_id, user_id: t.user_id, client_name: t.client_name || '', client_email: t.client_email || '',
        subject: t.subject, category: t.category || 'general', priority: t.priority || 'normal', status: t.status,
        created_at: toIso(t.created_at), updated_at: toIso(t.updated_at), closed_at: toIso(t.closed_at), replies: byTicket.get(t.id) || []
      }));
      return res.json({ ok: true, tickets });
    } catch (error) {
      console.error('workspace admin tickets failed:', error.message);
      return res.status(500).json({ error: 'Could not load support tickets.' });
    }
  });

  app.patch('/api/workspace/admin/tickets/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const ticket = await db.prepare('SELECT * FROM workspace_tickets WHERE id=?').get(intValue(req.params.id, 0, 1));
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
      const b = req.body || {};
      const status = b.status !== undefined ? b.status : ticket.status;
      if (!TICKET_STATUSES.has(status)) return res.status(400).json({ error: 'Invalid ticket status.' });
      const priority = b.priority !== undefined ? b.priority : ticket.priority;
      if (!['low', 'normal', 'high', 'urgent'].includes(priority)) return res.status(400).json({ error: 'Invalid ticket priority.' });
      const now = nowIso();
      const closed = ['resolved', 'closed'].includes(status) ? (ticket.closed_at || now) : null;
      await db.prepare('UPDATE workspace_tickets SET status=?, priority=?, closed_at=?, updated_at=? WHERE id=?').run(status, priority, closed, now, ticket.id);
      if (status !== ticket.status) {
        const label = status.replace(/_/g, ' ');
        await addTimeline(ticket.project_id, { type: 'support', title: `Support ticket ${label}: ${ticket.subject}`, body: multiline(b.note, 1000), actorId: req.workspaceSession.id });
        await addActivity(ticket.project_id, req.workspaceSession.id, 'ticket_status', `${ticket.subject}: ${ticket.status} -> ${status}`);
      }
      const tickets = await loadTickets(ticket.project_id);
      return res.json({ ok: true, ticket: tickets.find((t) => t.id === ticket.id) });
    } catch (error) {
      console.error('workspace admin ticket update failed:', error.message);
      return res.status(500).json({ error: 'Could not update the ticket.' });
    }
  });

  app.post('/api/workspace/admin/tickets/:id/replies', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const ticket = await db.prepare('SELECT * FROM workspace_tickets WHERE id=?').get(intValue(req.params.id, 0, 1));
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
      const body = multiline(req.body?.body, 3000);
      if (body.length < 2) return res.status(400).json({ error: 'Write a reply before sending.' });
      const status = req.body?.status !== undefined ? req.body.status : 'waiting_client';
      if (!TICKET_STATUSES.has(status)) return res.status(400).json({ error: 'Invalid ticket status.' });
      const now = nowIso();
      const info = await db.prepare('INSERT INTO workspace_ticket_replies (ticket_id,project_id,author_role,author_id,body,created_at) VALUES (?,?,?,?,?,?)')
        .run(ticket.id, ticket.project_id, 'admin', req.workspaceSession.id, body, now);
      const closed = ['resolved', 'closed'].includes(status) ? (ticket.closed_at || now) : null;
      await db.prepare('UPDATE workspace_tickets SET status=?, closed_at=?, updated_at=? WHERE id=?').run(status, closed, now, ticket.id);
      await addTimeline(ticket.project_id, { type: 'support', title: `Support replied: ${ticket.subject}`, body: body.slice(0, 500), actorId: req.workspaceSession.id });
      await addActivity(ticket.project_id, req.workspaceSession.id, 'ticket_reply', `${ticket.subject} (${status})`);
      const tickets = await loadTickets(ticket.project_id);
      return res.status(201).json({ ok: true, reply_id: info.lastInsertRowid, ticket: tickets.find((t) => t.id === ticket.id) });
    } catch (error) {
      console.error('workspace admin ticket reply failed:', error.message);
      return res.status(500).json({ error: 'Could not send the reply.' });
    }
  });

  app.get('/api/workspace/admin/learn', requireUser, requireAdmin, async (req, res) => {
    try {
      const rows = await db.prepare('SELECT * FROM workspace_learn_resources ORDER BY sort_order ASC, id ASC').all();
      return res.json({ ok: true, resources: rows.map((r) => ({ id: r.id, title: r.title, description: r.description || '', category: r.category || 'getting-started', kind: r.kind || 'guide', url: r.url || '', content: r.content || '', sort_order: Number(r.sort_order) || 0, published: !!Number(r.published), created_at: toIso(r.created_at), updated_at: toIso(r.updated_at) })) });
    } catch (error) {
      console.error('workspace admin learn list failed:', error.message);
      return res.status(500).json({ error: 'Could not load learning resources.' });
    }
  });

  app.post('/api/workspace/admin/learn', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const b = req.body || {};
      const title = text(b.title, 180);
      if (title.length < 2) return res.status(400).json({ error: 'Add a title for the resource.' });
      const now = nowIso();
      const info = await db.prepare('INSERT INTO workspace_learn_resources (title,description,category,kind,url,content,sort_order,published,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(title, text(b.description, 600), text(b.category, 60) || 'getting-started', ['guide', 'video', 'checklist', 'link'].includes(b.kind) ? b.kind : 'guide', validHttpUrl(b.url), multiline(b.content, 20000), intValue(b.sort_order, 0, 0, 9999), b.published === false || b.published === 0 ? 0 : 1, now, now);
      return res.status(201).json({ ok: true, resource_id: info.lastInsertRowid });
    } catch (error) {
      console.error('workspace admin learn create failed:', error.message);
      return res.status(500).json({ error: 'Could not create the resource.' });
    }
  });

  app.patch('/api/workspace/admin/learn/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const row = await db.prepare('SELECT * FROM workspace_learn_resources WHERE id=?').get(intValue(req.params.id, 0, 1));
      if (!row) return res.status(404).json({ error: 'Resource not found.' });
      const b = req.body || {};
      const title = b.title !== undefined ? text(b.title, 180) : row.title;
      if (title.length < 2) return res.status(400).json({ error: 'Add a title for the resource.' });
      await db.prepare('UPDATE workspace_learn_resources SET title=?, description=?, category=?, kind=?, url=?, content=?, sort_order=?, published=?, updated_at=? WHERE id=?')
        .run(title, b.description !== undefined ? text(b.description, 600) : (row.description || ''), b.category !== undefined ? text(b.category, 60) || 'getting-started' : (row.category || 'getting-started'), b.kind !== undefined && ['guide', 'video', 'checklist', 'link'].includes(b.kind) ? b.kind : (row.kind || 'guide'), b.url !== undefined ? validHttpUrl(b.url) : (row.url || ''), b.content !== undefined ? multiline(b.content, 20000) : (row.content || ''), b.sort_order !== undefined ? intValue(b.sort_order, row.sort_order, 0, 9999) : row.sort_order, b.published !== undefined ? (b.published && b.published !== 0 ? 1 : 0) : row.published, nowIso(), row.id);
      return res.json({ ok: true });
    } catch (error) {
      console.error('workspace admin learn update failed:', error.message);
      return res.status(500).json({ error: 'Could not update the resource.' });
    }
  });

  app.delete('/api/workspace/admin/learn/:id', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const row = await db.prepare('SELECT * FROM workspace_learn_resources WHERE id=?').get(intValue(req.params.id, 0, 1));
      if (!row) return res.status(404).json({ error: 'Resource not found.' });
      await db.prepare('DELETE FROM workspace_learn_resources WHERE id=?').run(row.id);
      return res.json({ ok: true });
    } catch (error) {
      console.error('workspace admin learn delete failed:', error.message);
      return res.status(500).json({ error: 'Could not delete the resource.' });
    }
  });

  app.get('/api/workspace/admin/settings', requireUser, requireAdmin, async (req, res) => {
    try {
      return res.json({ ok: true, settings: await getSettings() });
    } catch (error) {
      console.error('workspace admin settings load failed:', error.message);
      return res.status(500).json({ error: 'Could not load Workspace settings.' });
    }
  });

  app.put('/api/workspace/admin/settings', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const b = req.body || {};
      const next = { ...await getSettings() };
      if (b.support_email !== undefined) {
        const email = validEmail(b.support_email);
        if (!email) return res.status(400).json({ error: 'Enter a valid support email address.' });
        next.support_email = email;
      }
      if (b.support_whatsapp !== undefined) {
        const digits = String(b.support_whatsapp).replace(/[^0-9]/g, '').slice(0, 15);
        if (digits.length < 7) return res.status(400).json({ error: 'Enter a valid WhatsApp number with country code.' });
        next.support_whatsapp = digits;
      }
      if (b.referral_reward !== undefined) next.referral_reward = text(b.referral_reward, 240) || SETTINGS_DEFAULTS.referral_reward;
      if (b.default_support_days !== undefined) next.default_support_days = String(intValue(b.default_support_days, 30, 0, 3650));
      if (b.default_revision_limit !== undefined) next.default_revision_limit = String(intValue(b.default_revision_limit, 2, 0, 100));
      for (const key of ['contract_scope_template', 'contract_timeline_template', 'contract_refund_template']) {
        if (b[key] !== undefined) next[key] = multiline(b[key], 12000) || SETTINGS_DEFAULTS[key];
      }
      const now = nowIso();
      for (const key of Object.keys(SETTINGS_DEFAULTS)) {
        const r = await db.prepare('UPDATE workspace_settings SET value=?, updated_at=? WHERE key=?').run(String(next[key]), now, key);
        if (!r || !r.changes) await db.prepare('INSERT INTO workspace_settings (key,value,updated_at) VALUES (?,?,?)').run(key, String(next[key]), now);
      }
      return res.json({ ok: true, settings: next });
    } catch (error) {
      console.error('workspace admin settings save failed:', error.message);
      return res.status(500).json({ error: 'Could not save Workspace settings.' });
    }
  });

  app.get('/api/workspace/admin/conversations', requireUser, requireAdmin, async (req, res) => {
    try {
      const q = text(req.query.q, 120).toLowerCase();
      const rows = await db.prepare(`SELECT c.id,c.status,c.last_message_at,c.last_message_preview,c.last_sender,c.owner_unread,c.user_unread,c.created_at,
          u.id AS user_id,u.name,u.email,u.whatsapp,u.avatar_url,w.id AS workspace_user_id
        FROM dm_conversations c JOIN dm_users u ON u.id=c.user_id
        LEFT JOIN workspace_users w ON LOWER(w.email)=LOWER(u.email)
        ORDER BY COALESCE(c.last_message_at,c.created_at) DESC LIMIT 300`).all();
      const conversations = rows
        .filter((r) => !q || `${r.name || ''} ${r.email || ''} ${r.whatsapp || ''} ${r.last_message_preview || ''}`.toLowerCase().includes(q))
        .map((r) => ({
          id: r.id, status: r.status || 'open', user_id: r.user_id, workspace_user_id: r.workspace_user_id || null,
          name: r.name || '', email: r.email || '', whatsapp: r.whatsapp || '', avatar_url: r.avatar_url || '',
          last_message_at: toIso(r.last_message_at), last_message_preview: r.last_message_preview || '', last_sender: r.last_sender || '',
          owner_unread: Number(r.owner_unread) || 0, user_unread: Number(r.user_unread) || 0, created_at: toIso(r.created_at)
        }));
      return res.json({ ok: true, conversations, unread: conversations.reduce((n, c) => n + c.owner_unread, 0) });
    } catch (error) {
      console.error('workspace admin conversations failed:', error.message);
      return res.status(500).json({ error: 'Could not load conversations.' });
    }
  });

  app.get('/api/workspace/admin/conversations/:id/messages', requireUser, requireAdmin, async (req, res) => {
    try {
      const conv = await db.prepare('SELECT * FROM dm_conversations WHERE id=?').get(intValue(req.params.id, 0, 1));
      if (!conv) return res.status(404).json({ error: 'Conversation not found.' });
      const user = await db.prepare('SELECT id,name,email,whatsapp,avatar_url FROM dm_users WHERE id=?').get(conv.user_id);
      const rows = await db.prepare('SELECT * FROM (SELECT * FROM dm_messages WHERE conversation_id=? ORDER BY id DESC LIMIT 300) t ORDER BY id ASC').all(conv.id);
      await db.prepare('UPDATE dm_conversations SET owner_unread=0 WHERE id=?').run(conv.id);
      const read = await db.prepare("UPDATE dm_messages SET read_at=? WHERE conversation_id=? AND sender='user' AND read_at IS NULL").run(nowIso(), conv.id);
      if (read && read.changes && typeof dmBridge.broadcastUser === 'function') dmBridge.broadcastUser(conv.id, 'read', { conversation_id: conv.id, read_at: new Date().toISOString() });
      const messages = typeof dmBridge.attachOffers === 'function' ? await dmBridge.attachOffers(rows) : rows.map(dmMsgOut);
      const offers = typeof dmBridge.offers === 'function' ? await dmBridge.offers(conv.id) : [];
      return res.json({
        ok: true,
        conversation: { id: conv.id, status: conv.status, user_id: conv.user_id, user: user || null, created_at: toIso(conv.created_at), last_message_at: toIso(conv.last_message_at), last_message_preview: conv.last_message_preview || '', user_unread: Number(conv.user_unread) || 0 },
        messages, offers
      });
    } catch (error) {
      console.error('workspace admin conversation thread failed:', error.message);
      return res.status(500).json({ error: 'Could not load this conversation.' });
    }
  });

  app.post('/api/workspace/admin/conversations/:id/messages', requireUser, requireAdmin, requireCsrf, async (req, res) => {
    try {
      const conv = await db.prepare('SELECT * FROM dm_conversations WHERE id=?').get(intValue(req.params.id, 0, 1));
      if (!conv) return res.status(404).json({ error: 'Conversation not found.' });
      if (conv.status !== 'open') return res.status(403).json({ error: 'This conversation is closed.' });
      const body = String(req.body?.body || '').replace(/\u0000/g, '').trim();
      const clientId = text(req.body?.client_id, 80);
      if (!body) return res.status(400).json({ error: 'Type a message first.' });
      if (body.length > 2000) return res.status(400).json({ error: 'Message is too long (max 2000 characters).' });
      if (clientId) {
        const existing = await db.prepare('SELECT * FROM dm_messages WHERE conversation_id=? AND sender=? AND client_id=? LIMIT 1').get(conv.id, 'owner', clientId);
        if (existing) return res.json({ ok: true, message: dmMsgOut(existing), duplicate: true });
      }
      const now = nowIso();
      const info = await db.prepare('INSERT INTO dm_messages (conversation_id,sender,kind,body,client_id,created_at) VALUES (?,?,?,?,?,?)').run(conv.id, 'owner', 'text', body, clientId, now);
      const msg = dmMsgOut(await db.prepare('SELECT * FROM dm_messages WHERE id=?').get(info.lastInsertRowid));
      if (typeof dmBridge.touch === 'function') await dmBridge.touch(conv.id, 'owner', body, 'user');
      else await db.prepare('UPDATE dm_conversations SET last_message_at=?, last_message_preview=?, last_sender=?, user_unread=COALESCE(user_unread,0)+1 WHERE id=?').run(now, body.replace(/\s+/g, ' ').slice(0, 140), 'owner', conv.id);
      if (typeof dmBridge.broadcastUser === 'function') dmBridge.broadcastUser(conv.id, 'message', { conversation_id: conv.id, message: msg });
      if (typeof dmBridge.pushUser === 'function') dmBridge.pushUser(conv.user_id, { title: 'New message from ' + brandName, body, url: '/workspace/messages', tag: 'dm-' + conv.id });
      if (typeof dmBridge.broadcastOwner === 'function') dmBridge.summary(conv.id).then((summary) => dmBridge.broadcastOwner('message', { conversation_id: conv.id, message: msg, conversation: summary })).catch(() => {});
      return res.json({ ok: true, message: msg });
    } catch (error) {
      console.error('workspace admin conversation send failed:', error.message);
      return res.status(500).json({ error: 'Could not send the reply.' });
    }
  });

  return { applyOrderScheduleToProject, markMilestonePaidFromOrder };
}
