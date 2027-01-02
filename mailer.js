import nodemailer from 'nodemailer';

const DEFAULT_BRAND = 'Nexatech Dropshipping';
export const DEFAULT_MAILBOX = 'akinyemi.nexatech@nexatechds.com';
const FALSE_VALUES = new Set(['0', 'false', 'no', 'off']);

function envText(env, key){
  return String(env?.[key] ?? '').trim();
}

function extractEmail(value){
  const raw = String(value || '').trim();
  const match = raw.match(/<([^<>@\s]+@[^<>\s]+)>/);
  return (match ? match[1] : raw).trim();
}

function resolveFrom(cfg, message = {}){
  if(message.from) return message.from;
  const name = String(message.fromName || cfg.fromName || DEFAULT_BRAND).trim();
  const email = String(message.fromEmail || cfg.fromEmail || '').trim();
  if(email && name) return `${name} <${email}>`;
  if(email) return email;
  return cfg.from || '';
}

function normalizeAttachments(attachments){
  if(!Array.isArray(attachments)) return [];
  return attachments
    .filter(item => item && (item.content !== undefined || item.path))
    .map(item => ({
      filename: String(item.filename || 'attachment'),
      content: item.content,
      path: item.path,
      contentType: item.contentType || item.content_type || undefined
    }));
}

export function getSmtpSettings(env = process.env){
  const host = envText(env, 'SMTP_HOST');
  const port = Number.parseInt(envText(env, 'SMTP_PORT') || '465', 10) || 465;
  const secureRaw = envText(env, 'SMTP_SECURE');
  const secure = secureRaw ? !FALSE_VALUES.has(secureRaw.toLowerCase()) : port === 465;
  const user = envText(env, 'SMTP_USER');
  const pass = envText(env, 'SMTP_PASS');
  const configuredFrom = envText(env, 'SMTP_FROM');
  const fromEmail = extractEmail(configuredFrom) || extractEmail(user);
  const fromName = envText(env, 'SMTP_FROM_NAME') || DEFAULT_BRAND;
  const from = configuredFrom && /<[^>]+>/.test(configuredFrom)
    ? configuredFrom
    : (fromEmail ? `${fromName} <${fromEmail}>` : '');
  const replyTo = envText(env, 'SMTP_REPLY_TO') || fromEmail || DEFAULT_MAILBOX;
  const configured = !!(host && fromEmail && (!user || pass));
  return { host, port, secure, user, pass, from, fromEmail, fromName, replyTo, configured };
}

export function isSmtpConfigured(env = process.env){
  return getSmtpSettings(env).configured;
}

let smtpCache = { key: '', transport: null };

export function getSmtpTransport(env = process.env){
  const settings = getSmtpSettings(env);
  if(!settings.configured) return null;
  const key = [settings.host, settings.port, settings.secure, settings.user, settings.pass].join('\u0000');
  if(!smtpCache.transport || smtpCache.key !== key){
    smtpCache = {
      key,
      transport: nodemailer.createTransport({
        host: settings.host,
        port: settings.port,
        secure: settings.secure,
        auth: settings.user ? { user: settings.user, pass: settings.pass } : undefined,
        connectionTimeout: 15000,
        greetingTimeout: 10000,
        socketTimeout: 30000
      })
    };
  }
  return { settings, transport: smtpCache.transport };
}

export async function sendSmtpMail(message, options = {}){
  const env = options.env || process.env;
  const settings = options.settings || getSmtpSettings(env);
  if(!settings.configured) throw new Error('SMTP is not configured');
  const transport = options.transport || getSmtpTransport(env)?.transport;
  if(!transport) throw new Error('SMTP transport is unavailable');
  const attachments = normalizeAttachments(message.attachments);
  const from = resolveFrom(settings, message);
  if(!from) throw new Error('SMTP sender address is not configured');
  const recipients = Array.isArray(message.to) ? message.to.join(', ') : String(message.to || '').trim();
  if(!recipients) throw new Error('Email recipient is required');
  const info = await transport.sendMail({
    from,
    to: recipients,
    bcc: message.bcc || undefined,
    replyTo: message.replyTo || settings.replyTo || undefined,
    subject: String(message.subject || ''),
    text: message.text || undefined,
    html: message.html || undefined,
    attachments: attachments.length ? attachments : undefined
  });
  return {
    provider: 'smtp',
    messageId: info?.messageId || '',
    from,
    accepted: info?.accepted || []
  };
}

export async function sendResendMail(message, options = {}){
  const env = options.env || process.env;
  const apiKey = envText(env, 'RESEND_API_KEY');
  if(!apiKey) throw new Error('RESEND_API_KEY is not configured');
  const fetchImpl = options.fetchImpl || fetch;
  const recipients = Array.isArray(message.to)
    ? message.to.map(value => String(value).trim()).filter(Boolean)
    : [String(message.to || '').trim()].filter(Boolean);
  if(!recipients.length) throw new Error('Email recipient is required');
  const fromName = String(message.fromName || DEFAULT_BRAND).trim();
  const from = message.from || envText(env, 'RESEND_FROM') || `${fromName} <${DEFAULT_MAILBOX}>`;
  const replyTo = message.replyTo || envText(env, 'SMTP_REPLY_TO') || DEFAULT_MAILBOX;
  const attachments = normalizeAttachments(message.attachments).map(item => {
    const attachment = { filename: item.filename };
    if(item.content !== undefined) attachment.content = Buffer.from(item.content).toString('base64');
    if(item.path) attachment.path = item.path;
    if(item.contentType) attachment.content_type = item.contentType;
    return attachment;
  });
  const payload = {
    from,
    to: recipients,
    subject: String(message.subject || ''),
    html: message.html || undefined,
    text: message.text || undefined
  };
  if(message.bcc) payload.bcc = Array.isArray(message.bcc) ? message.bcc : [message.bcc];
  if(replyTo) payload.reply_to = replyTo;
  if(attachments.length) payload.attachments = attachments;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try{
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    const body = await response.json().catch(() => ({}));
    if(!response.ok){
      throw new Error(`Resend email failed (${response.status})${body?.message ? ': ' + body.message : ''}`);
    }
    return { provider: 'resend', messageId: body?.id || '', from };
  }finally{
    clearTimeout(timer);
  }
}
