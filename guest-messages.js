const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d][\d\s\-()./]{5,30}$/;

export const GUEST_NAME_MAX = 120;
export const GUEST_BODY_MAX = 2000;

export function normalizeGuestPhone(value) {
  const raw = String(value == null ? '' : value).trim();
  if (!raw) return '';
  if (!PHONE_RE.test(raw)) return null;
  const digits = raw.replace(/\D/g, '').replace(/^00/, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return raw.slice(0, 40);
}

export function validateGuestInquiry(input = {}) {
  if (String(input.website || '').trim()) return { ok: true, spam: true };
  const name = String(input.name || '').replace(/\s+/g, ' ').trim();
  if (name.length < 2) return { ok: false, error: 'Please enter your name.' };
  if (name.length > GUEST_NAME_MAX) return { ok: false, error: 'Your name is too long.' };
  const body = String(input.body == null ? '' : input.body).replace(/\r\n/g, '\n').trim();
  if (body.length < 2) return { ok: false, error: 'Type your first question.' };
  if (body.length > GUEST_BODY_MAX) return { ok: false, error: `Questions are limited to ${GUEST_BODY_MAX} characters.` };
  const rawPhone = String(input.whatsapp || '').trim();
  const whatsapp = normalizeGuestPhone(rawPhone);
  if (whatsapp === null) return { ok: false, error: 'Enter a valid WhatsApp number with country code, or leave it blank.' };
  const email = String(input.email || '').trim().toLowerCase();
  if (email && (email.length > 254 || !EMAIL_RE.test(email))) return { ok: false, error: 'Enter a valid email address, or leave it blank.' };
  return { ok: true, spam: false, value: { name, body, whatsapp, email } };
}
