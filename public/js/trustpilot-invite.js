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

async function claimOrderInvitation(orderRef, options) {
  if (typeof options.claim === 'function') return options.claim(orderRef);
  const fetchFn = options.fetch || globalThis.fetch;
  if (typeof fetchFn !== 'function') return { allowed: false };
  const res = await fetchFn('/api/checkout/order/' + encodeURIComponent(orderRef) + '/trustpilot-invitation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'claim' }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.allowed) return { allowed: false };
  return { allowed: true, invitation: data.invitation };
}

async function releaseOrderInvitation(orderRef, options) {
  if (typeof options.release === 'function') return options.release(orderRef);
  const fetchFn = options.fetch || globalThis.fetch;
  if (typeof fetchFn !== 'function') return;
  await fetchFn('/api/checkout/order/' + encodeURIComponent(orderRef) + '/trustpilot-invitation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'release' }),
  });
}

export async function sendTrustpilotServiceInvitation(order, options = {}) {
  const invitation = buildTrustpilotServiceInvitation(order);
  if (!invitation) return false;
  const tp = options.tp || globalThis.tp;
  if (typeof tp !== 'function') return false;
  const storage = options.storage || globalThis.localStorage;
  const key = 'nx_trustpilot_invited:' + invitation.referenceId;
  try {
    if (storage && storage.getItem(key) === '1') return false;
  } catch {}
  let claimed = false;
  try {
    const claim = await claimOrderInvitation(invitation.referenceId, options);
    if (!claim || !claim.allowed) return false;
    claimed = true;
    const finalInvitation = claim.invitation && typeof claim.invitation === 'object' ? claim.invitation : invitation;
    tp('createInvitation', finalInvitation);
    try {
      if (storage) storage.setItem(key, '1');
    } catch {}
    return true;
  } catch {
    if (claimed) {
      try { await releaseOrderInvitation(invitation.referenceId, options); } catch {}
    }
    return false;
  }
}
