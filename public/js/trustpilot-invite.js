const SERVICE_REVIEW_KINDS = new Set(['plan', 'offer', 'dm']);

export function buildTrustpilotServiceInvitation(order) {
  if (!order || order.status !== 'paid') return null;
  if (!SERVICE_REVIEW_KINDS.has(String(order.kind || ''))) return null;
  if (!(Number(order.amount_cents) > 0)) return null;
  const recipientEmail = String(order.email || '').trim();
  const referenceId = String(order.order_ref || '').trim();
  if (!recipientEmail || !referenceId) return null;
  const invitation = {
    recipientEmail,
    referenceId,
    source: 'InvitationScript',
  };
  const recipientName = String(order.name || '').trim();
  if (recipientName) invitation.recipientName = recipientName;
  return invitation;
}

export function sendTrustpilotServiceInvitation(order, options = {}) {
  const invitation = buildTrustpilotServiceInvitation(order);
  if (!invitation) return false;
  const tp = options.tp || globalThis.tp;
  if (typeof tp !== 'function') return false;
  const storage = options.storage || globalThis.localStorage;
  const key = 'nx_trustpilot_invited:' + invitation.referenceId;
  try {
    if (storage && storage.getItem(key) === '1') return false;
  } catch {}
  tp('createInvitation', invitation);
  try {
    if (storage) storage.setItem(key, '1');
  } catch {}
  return true;
}
