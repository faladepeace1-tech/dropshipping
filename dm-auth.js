const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';
export const DM_GOOGLE_SCOPES = ['openid', 'email', 'profile'];

function authError(code, message){
  const error = new Error(message);
  error.code = code;
  return error;
}

export function dmGoogleConfig(env = process.env, fallbackRedirectUri = ''){
  const clientId = String(env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET || '').trim();
  const redirectUri = String(env.GOOGLE_REDIRECT_URI || fallbackRedirectUri || '').trim();
  return { clientId, clientSecret, redirectUri, configured: !!(clientId && clientSecret && redirectUri) };
}

export function buildGoogleAuthUrl({ clientId, redirectUri, state, scopes = DM_GOOGLE_SCOPES }){
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', scopes.join(' '));
  url.searchParams.set('state', state);
  url.searchParams.set('access_type', 'online');
  url.searchParams.set('prompt', 'select_account');
  url.searchParams.set('include_granted_scopes', 'true');
  return url.toString();
}

export function safeAvatarUrl(value){
  const raw = String(value || '').trim();
  if(!raw || raw.length > 1000) return '';
  try{
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.toString() : '';
  }catch{
    return '';
  }
}

export function validateGoogleProfile(profile){
  const googleId = String(profile?.sub || '').trim().slice(0, 255);
  const email = String(profile?.email || '').trim().toLowerCase().slice(0, 254);
  const verified = profile?.email_verified === true || profile?.email_verified === 'true';
  if(!googleId) throw authError('google_profile_invalid', 'Google account ID missing');
  if(!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw authError('google_profile_invalid', 'Google email missing');
  if(!verified) throw authError('google_email_unverified', 'Google email is not verified');
  const fallbackName = email.split('@')[0].replace(/[._-]+/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase()).slice(0, 120) || 'Client';
  const name = String(profile?.name || fallbackName).trim().slice(0, 120) || fallbackName;
  return { googleId, email, name, avatarUrl: safeAvatarUrl(profile?.picture) };
}

export async function exchangeGoogleCode({ code, clientId, clientSecret, redirectUri, fetchImpl = fetch, timeoutMs = 12000 }){
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try{
    const body = new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code'
    });
    const tokenResponse = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
      signal: controller.signal
    });
    const tokens = await tokenResponse.json().catch(() => ({}));
    if(!tokenResponse.ok || !tokens.access_token){
      throw authError('google_token_failed', tokens.error_description || tokens.error || 'Google token exchange failed');
    }
    const profileResponse = await fetchImpl(GOOGLE_USERINFO_ENDPOINT, {
      headers: { Authorization: 'Bearer ' + tokens.access_token, Accept: 'application/json' },
      signal: controller.signal
    });
    const profile = await profileResponse.json().catch(() => ({}));
    if(!profileResponse.ok) throw authError('google_profile_failed', 'Google profile fetch failed');
    return profile;
  }finally{
    clearTimeout(timer);
  }
}
