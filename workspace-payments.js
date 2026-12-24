// Shared plan payment-milestone definitions, schedule math and DB helpers.
// Canonical milestone amounts are always stored in USD cents. Foreign-currency
// conversion happens only at the payment edge (Flutterwave checkout).

export const PLAN_KEYS = ['starter', 'pro', 'elite'];
export const PLAN_NAMES = { starter: 'Starter', pro: 'Pro', elite: 'Elite' };

export const PLAN_SCHEDULES = {
  starter: [
    { key: 'deposit', label: 'Deposit', percent: 50, trigger: 'checkout', due_text: 'Due today to start your build' },
    { key: 'launch', label: 'Before launch', percent: 50, trigger: 'before_launch', blocking: true, due_text: 'Due before launch and handover' }
  ],
  pro: [
    { key: 'deposit', label: 'Deposit', percent: 40, trigger: 'checkout', due_text: 'Due today to start your build' },
    { key: 'products_design', label: 'Products & design approved', percent: 30, trigger: 'products_design_approved', due_text: 'Due when products and design are approved' },
    { key: 'launch', label: 'Before launch', percent: 30, trigger: 'before_launch', blocking: true, due_text: 'Due before launch and handover' }
  ],
  elite: [
    { key: 'deposit', label: 'Deposit', percent: 30, trigger: 'checkout', due_text: 'Due today to start your build' },
    { key: 'products', label: 'Products approved', percent: 25, trigger: 'products_approved', due_text: 'Due when products are approved' },
    { key: 'design', label: 'Design approved', percent: 25, trigger: 'design_approved', due_text: 'Due when design is approved' },
    { key: 'handover', label: 'Before handover', percent: 20, trigger: 'before_launch', blocking: true, due_text: 'Due before launch and handover' }
  ]
};

export function normalizePlanKey(value) {
  const raw = String(value == null ? '' : value).trim().toLowerCase();
  if (PLAN_KEYS.includes(raw)) return raw;
  if (/\bstarter\b/.test(raw)) return 'starter';
  if (/\bpro\b/.test(raw)) return 'pro';
  if (/\belite\b/.test(raw)) return 'elite';
  return '';
}

export function formatUsd(cents) {
  const value = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
  } catch { return '$' + value.toFixed(2); }
}

// Split total USD cents according to the plan percentages. The final
// milestone absorbs rounding so the schedule always sums to the exact total.
export function buildSchedule(planKey, totalCents) {
  const key = normalizePlanKey(planKey);
  const total = Math.max(0, Math.round(Number(totalCents) || 0));
  const defs = PLAN_SCHEDULES[key];
  if (!defs || total <= 0) return [];
  let allocated = 0;
  return defs.map((def, index) => {
    const last = index === defs.length - 1;
    const amount = last ? total - allocated : Math.round((total * def.percent) / 100);
    allocated += amount;
    return {
      key: def.key,
      label: def.label,
      percent: def.percent,
      trigger: def.trigger,
      blocking: !!def.blocking,
      due_text: def.due_text,
      amount_cents: amount,
      currency: 'USD',
      amount_text: formatUsd(amount),
      sort_order: index
    };
  });
}

export function buildScheduleSnapshot(planKey, planName, totalCents) {
  const key = normalizePlanKey(planKey);
  const total = Math.max(0, Math.round(Number(totalCents) || 0));
  if (!key || total <= 0) return null;
  return {
    plan_key: key,
    plan_name: String(planName || '').trim() || (PLAN_NAMES[key] + ' Plan'),
    total_cents: total,
    currency: 'USD',
    milestones: buildSchedule(key, total)
  };
}

export function parseScheduleSnapshot(value) {
  let raw = value;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return null; }
  }
  if (!raw || typeof raw !== 'object') return null;
  const key = normalizePlanKey(raw.plan_key);
  const total = Math.max(0, Math.round(Number(raw.total_cents) || 0));
  if (!key || total <= 0) return null;
  const planName = String(raw.plan_name || '').trim().slice(0, 160) || (PLAN_NAMES[key] + ' Plan');
  // Recompute from the trusted server schedule so stored/incoming arrays can
  // never alter the agreed percentages, only the locked plan total.
  return buildScheduleSnapshot(key, planName, total);
}

export function snapshotFromOrder(order) {
  if (!order) return null;
  const kind = String(order.kind || '').toLowerCase();
  if (kind !== 'plan') return null;
  if (String(order.milestone_key || '') !== 'deposit') return null;
  const snap = parseScheduleSnapshot(order.plan_schedule_json);
  if (!snap) return null;
  return { ...snap, plan_key: snap.plan_key || normalizePlanKey(order.plan_key) };
}

function toIso(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  let text = String(value);
  if (/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/.test(text)) text = text.replace(' ', 'T') + 'Z';
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function getProjectMilestones(db, projectId) {
  return db.prepare('SELECT * FROM workspace_payment_milestones WHERE project_id=? ORDER BY sort_order ASC, id ASC').all(projectId);
}

export function serializeMilestone(row, project = {}) {
  const currency = row.currency || 'USD';
  return {
    id: row.id,
    key: row.milestone_key,
    label: row.label || row.milestone_key,
    description: row.description || '',
    percent: Number(row.percent) || 0,
    amount_cents: Number(row.amount_cents) || 0,
    amount_text: formatUsd(row.amount_cents),
    currency,
    trigger: row.trigger || '',
    blocking: !!Number(row.blocking),
    status: row.status || 'upcoming',
    due_date: row.due_date || null,
    paid_at: toIso(row.paid_at),
    payment_method: row.payment_method || '',
    order_ref: row.order_ref || '',
    notes: row.notes || '',
    sort_order: Number(row.sort_order) || 0,
    payable: ['due', 'upcoming'].includes(String(row.status || '')),
    plan_key: project.plan_key || ''
  };
}

export function scheduleSummary(milestones, fallbackTotal = 0, fallbackPaid = 0) {
  const active = (milestones || []).filter((m) => m.status !== 'void');
  if (!active.length) {
    const total = Number(fallbackTotal) || 0;
    const paid = Number(fallbackPaid) || 0;
    return {
      scheduled: false, total_cents: total, paid_cents: paid, balance_cents: Math.max(0, total - paid),
      due_cents: 0, payment_due: false, handover_blocked: false, next_due: null, blocking_due: null
    };
  }
  const total = active.reduce((sum, m) => sum + (Number(m.amount_cents) || 0), 0);
  const paid = active.filter((m) => m.status === 'paid').reduce((sum, m) => sum + (Number(m.amount_cents) || 0), 0);
  const due = active.filter((m) => m.status === 'due');
  const dueCents = due.reduce((sum, m) => sum + (Number(m.amount_cents) || 0), 0);
  const blockingDue = active.find((m) => Number(m.blocking) && ['due', 'upcoming'].includes(m.status)) || null;
  const nextDue = due[0] || active.find((m) => m.status === 'upcoming') || null;
  return {
    scheduled: true,
    total_cents: total,
    paid_cents: paid,
    balance_cents: Math.max(0, total - paid),
    due_cents: dueCents,
    payment_due: dueCents > 0,
    handover_blocked: !!blockingDue,
    next_due: nextDue ? serializeMilestone(nextDue) : null,
    blocking_due: blockingDue ? serializeMilestone(blockingDue) : null
  };
}

function approvalsState(approvals) {
  const list = (approvals || []).map((a) => ({
    kind: String(a.kind || '').toLowerCase(),
    status: String(a.status || '').toLowerCase()
  }));
  const productKinds = ['product', 'products'];
  const designKinds = ['design', 'designs'];
  const hasPending = (kinds) => list.some((a) => kinds.includes(a.kind) && a.status === 'pending');
  const hasApproved = (kinds) => list.some((a) => kinds.includes(a.kind) && a.status === 'approved');
  return {
    products: hasApproved(productKinds) && !hasPending(productKinds),
    designs: hasApproved(designKinds) && !hasPending(designKinds)
  };
}

function triggerSatisfied(trigger, project, stageLaunchStarted, approvals) {
  switch (trigger) {
    case 'products_approved': return approvals.products;
    case 'design_approved': return approvals.designs;
    case 'products_design_approved': return approvals.products && approvals.designs;
    case 'before_launch': return !!(stageLaunchStarted || project.handover_completed_at || ['launched', 'completed'].includes(String(project.status || '')));
    default: return false;
  }
}

async function insertMilestoneTimeline(db, projectId, title, body) {
  try {
    await db.prepare('INSERT INTO workspace_timeline (project_id,type,title,body,visible_to_client,created_by_id,created_at) VALUES (?,?,?,?,1,?,?)')
      .run(projectId, 'payment', title, body || '', null, new Date().toISOString());
  } catch {}
}

// Move 'upcoming' milestones to 'due' when their trigger condition is met.
// Never moves a milestone backwards; paying/voiding is handled by admins/orders.
export async function refreshMilestoneDue(db, project, opts = {}) {
  if (!project?.id) return [];
  let rows = await getProjectMilestones(db, project.id);
  if (!rows.length) return rows;
  let approvals = opts.approvals;
  if (!approvals) {
    try { approvals = await db.prepare('SELECT kind,status FROM workspace_approvals WHERE project_id=?').all(project.id); }
    catch { approvals = []; }
  }
  let launchStage = null;
  try {
    launchStage = await db.prepare("SELECT status FROM workspace_stages WHERE project_id=? AND stage_key='launch'").get(project.id);
  } catch { launchStage = null; }
  const launchStarted = !!launchStage && ['in_progress', 'completed'].includes(String(launchStage.status || ''));
  const state = approvalsState(approvals);
  const now = new Date().toISOString();
  let changed = false;
  for (const row of rows) {
    if (row.status !== 'upcoming') continue;
    if (!triggerSatisfied(row.trigger, project, launchStarted, state)) continue;
    await db.prepare("UPDATE workspace_payment_milestones SET status='due', updated_at=? WHERE id=? AND status='upcoming'").run(now, row.id);
    await insertMilestoneTimeline(db, project.id, `Payment due: ${row.label}`, `${row.description || ('Amount due: ' + formatUsd(row.amount_cents))} Pay online in Payments or use the invoice from Nexatech.`);
    changed = true;
  }
  if (changed) rows = await getProjectMilestones(db, project.id);
  return rows;
}

export async function ensureProjectMilestones(db, project, { snapshot, paidOrder = null } = {}) {
  if (!project?.id) return [];
  const existing = await getProjectMilestones(db, project.id);
  if (existing.length) return existing;
  const snap = snapshot ? parseScheduleSnapshot(snapshot) : null;
  if (!snap) return [];
  const now = new Date().toISOString();
  const paid = paidOrder && String(paidOrder.status || '') === 'paid';
  for (const m of snap.milestones) {
    const isDeposit = m.key === 'deposit';
    let status = 'upcoming';
    if (isDeposit && paid) status = 'paid';
    else if (isDeposit) status = 'due';
    const paidAt = status === 'paid' ? (toIso(paidOrder.paid_at) || now) : null;
    const method = status === 'paid' ? 'flutterwave' : '';
    const orderRef = status === 'paid' ? String(paidOrder.order_ref || '') : '';
    try {
      await db.prepare('INSERT INTO workspace_payment_milestones (project_id,milestone_key,label,description,percent,amount_cents,currency,trigger,blocking,status,paid_at,payment_method,order_ref,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(project.id, m.key, m.label, m.due_text || '', m.percent, m.amount_cents, 'USD', m.trigger, m.blocking ? 1 : 0, status, paidAt, method, orderRef, m.sort_order, now, now);
    } catch (error) {
      if (!/unique|duplicate/i.test(error.message || '')) throw error;
    }
  }
  await db.prepare('UPDATE workspace_projects SET plan_key=?, updated_at=? WHERE id=?').run(snap.plan_key, now, project.id);
  if (paid) {
    await insertMilestoneTimeline(db, project.id, 'Deposit received', `Your deposit of ${formatUsd(snap.milestones.find((m) => m.key === 'deposit')?.amount_cents || 0)} has been received. Your build is cleared to start.`);
  }
  return getProjectMilestones(db, project.id);
}

export async function markMilestonePaid(db, milestone, { orderRef = '', method = 'manual', paidAt = null, notes = '' } = {}) {
  if (!milestone) return { changed: false, milestone: null };
  if (milestone.status === 'paid') return { changed: false, milestone };
  const now = new Date().toISOString();
  const when = toIso(paidAt) || now;
  const existingNotes = String(milestone.notes || '');
  const nextNotes = notes ? (existingNotes ? existingNotes + '\n' + notes : notes).slice(0, 2000) : existingNotes;
  const ref = orderRef || milestone.order_ref || '';
  await db.prepare("UPDATE workspace_payment_milestones SET status='paid', paid_at=?, payment_method=?, order_ref=?, notes=?, updated_at=? WHERE id=? AND status<>'paid'")
    .run(when, String(method || 'manual').slice(0, 120), String(ref || ''), nextNotes, now, milestone.id);
  const fresh = await db.prepare('SELECT * FROM workspace_payment_milestones WHERE id=?').get(milestone.id);
  return { changed: fresh?.status === 'paid', milestone: fresh || milestone };
}

export async function refreshMilestoneStatusAfterPayment(db, projectId, label, amountCents, method = 'flutterwave') {
  await insertMilestoneTimeline(db, projectId, `Payment received: ${label}`, `${formatUsd(amountCents)} received via ${method}. Thank you.`);
}

export async function blockingMilestoneUnpaid(db, projectId) {
  try {
    return await db.prepare("SELECT * FROM workspace_payment_milestones WHERE project_id=? AND blocking=1 AND status IN ('due','upcoming') ORDER BY sort_order ASC, id ASC").get(projectId) || null;
  } catch {
    return null;
  }
}
