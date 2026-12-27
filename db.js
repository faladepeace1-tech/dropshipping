import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// DATA_DIR lets Render disk persist SQLite + backups across deploys (render.yaml sets DATA_DIR=/opt/render/project/src/data).
// Local dev: unset DATA_DIR → uses project dir as before.
const DATA_DIR = process.env.DATA_DIR && process.env.DATA_DIR.trim() ? process.env.DATA_DIR.trim() : __dirname;
try { if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true }); } catch {}
const DB_PATH = path.join(DATA_DIR, 'data.sqlite');

// Detect Postgres via env
const PG_URL = process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.PG_URI || process.env.AIVEN_POSTGRES_URI || '';

let usePg = false;
let pgPool = null;
let sqliteDb = null;
let sqliteWrapper = null;

if (PG_URL) {
  try {
    const { default: pg } = await import('pg');
    // Strip sslmode query for pg (it overrides our ssl config and fails on self-signed)
    const cleanUrl = PG_URL.split('?')[0];
    const needsSsl = PG_URL.includes('sslmode=require') || PG_URL.includes('aivencloud') || PG_URL.includes('sslmode');
    pgPool = new pg.Pool({
      connectionString: cleanUrl,
      ssl: needsSsl ? { rejectUnauthorized: false } : false
    });
    usePg = true;
    console.log('Using PostgreSQL (Aiven) data will persist on Render');
  } catch (e) {
    console.error('Failed to init pg, falling back to SQLite', e);
    usePg = false;
  }
}

if (!usePg) {
  const { DatabaseSync } = await import('node:sqlite');
  const dbRaw = new DatabaseSync(DB_PATH);
  try { dbRaw.exec('PRAGMA journal_mode = WAL'); } catch {}
  sqliteDb = dbRaw;
  sqliteWrapper = {
    exec: (sql) => dbRaw.exec(sql),
    prepare: (sql) => {
      const stmt = dbRaw.prepare(sql);
      return {
        get: (...params) => stmt.get(...params),
        all: (...params) => stmt.all(...params),
        run: (...params) => stmt.run(...params)
      };
    },
    pragma: () => {},
    transaction: (fn) => {
      return (...args) => {
        try { dbRaw.exec('BEGIN'); const r = fn(...args); dbRaw.exec('COMMIT'); return r; } catch (e) { try{ dbRaw.exec('ROLLBACK'); }catch{} throw e; }
      };
    }
  };
}

// Helpers for PG SQL conversion
function convertSqlForPg(sql){
  let s = sql;
  // datetime('now') / datetime("now") -> NOW()
  s = s.replace(/datetime\s*\(\s*['\"]now['\"]\s*\)/gi, 'NOW()');
  s = s.replace(/datetime\s*\(\s*now\s*\)/gi, 'NOW()');
  // date('now','start of month') -> date_trunc('month', NOW())
  s = s.replace(/date\s*\(\s*['\"]now['\"]\s*,\s*['\"]start of month['\"]\s*\)/gi, "date_trunc('month', NOW())");
  // date('now','-7 days') / date('now','-30 days') -> NOW() - INTERVAL '7 days'
  s = s.replace(/date\s*\(\s*['\"]now['\"]\s*,\s*['\"]-(\d+)\s*days['\"]\s*\)/gi, "NOW() - INTERVAL '$1 days'");
  s = s.replace(/date\s*\(\s*['\"]now['\"]\s*,\s*['\"]-(\d+)\s*day['\"]\s*\)/gi, "NOW() - INTERVAL '$1 day'");
  // date('now') -> CURRENT_DATE
  s = s.replace(/date\s*\(\s*['\"]now['\"]\s*\)/gi, 'CURRENT_DATE');
  // date(col) where col is timestamp/created_at -> col::date for PG (SQLite date() vs PG)
  s = s.replace(/\bdate\s*\(\s*timestamp\s*\)/gi, "timestamp::date");
  s = s.replace(/\bdate\s*\(\s*created_at\s*\)/gi, "created_at::date");
  s = s.replace(/\bdate\s*\(\s*([a-z_][a-z0-9_\.]*)\s*\)/gi, (m, col) => {
    const lower = col.toLowerCase();
    if (lower === 'now' || lower.includes('interval') || lower.includes('trunc')) return m;
    // avoid double-converting already handled cases
    if (col.includes('::')) return m;
    return `${col}::date`;
  });
  // SQLite auto-increment primary keys -> Postgres identity columns
  s = s.replace(/\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b/gi, 'BIGSERIAL PRIMARY KEY');
  s = s.replace(/\bAUTOINCREMENT\b/gi, '');
  // SQLite TEXT timestamp columns with datetime('now') defaults -> real timestamps
  s = s.replace(/\bTEXT(\s+DEFAULT\s*\(\s*NOW\(\)\s*\))/gi, 'TIMESTAMP$1');
  s = s.replace(/\bTEXT(\s+DEFAULT\s+NOW\(\))/gi, 'TIMESTAMP$1');
  // ON CONFLICT(key) -> ON CONFLICT (key)
  s = s.replace(/ON CONFLICT\s*\(\s*([a-zA-Z_0-9]+)\s*\)/gi, 'ON CONFLICT ($1)');
  s = s.replace(/ON CONFLICT\s*([a-zA-Z_0-9]+)\s+DO/gi, 'ON CONFLICT ($1) DO');
  // Convert ? to $n outside quotes
  let out = '';
  let n = 1;
  let inSingle = false, inDouble = false;
  for(let i=0;i<s.length;i++){
    const ch=s[i];
    if(ch==="'" && s[i-1]!=='\\' && !inDouble) inSingle=!inSingle;
    else if(ch==='"' && s[i-1]!=='\\' && !inSingle) inDouble=!inDouble;
    if(ch==='?' && !inSingle && !inDouble){
      out += '$'+n; n++;
    } else out+=ch;
  }
  return out;
}

function pgWrapper(pool){
  return {
    exec: async (sql) => {
      // split by ; and execute each
      const stmts = sql.split(';').map(s=>s.trim()).filter(s=>s);
      for(const st of stmts){
        if(!st) continue;
        if(/^PRAGMA/i.test(st)) continue;
        const conv = convertSqlForPg(st);
        try{ await pool.query(conv); }catch(e){ if(!/already exists/i.test(e.message)) console.error('pg exec error', e.message, conv.slice(0,120)); }
      }
    },
    prepare: (sql) => {
      const conv = convertSqlForPg(sql);
      const isInsert = /^\s*INSERT/i.test(conv);
      const needsReturning = isInsert && !/RETURNING/i.test(conv) && !/INSERT INTO\s+(content|stats_cache|sections)/i.test(conv);
      const convWithReturning = needsReturning ? conv + ' RETURNING id' : conv;
      return {
        get: async (...params) => {
          const res = await pool.query(conv, params);
          return res.rows[0] || null;
        },
        all: async (...params) => {
          const res = await pool.query(conv, params);
          return res.rows;
        },
        run: async (...params) => {
          const q = isInsert ? convWithReturning : conv;
          try {
            const res = await pool.query(q, params);
            const lastId = res.rows && res.rows[0] ? res.rows[0].id : null;
            return { lastInsertRowid: lastId, changes: res.rowCount, rows: res.rows };
          } catch(e){
            // Fallback if RETURNING id fails (e.g., content table has no id)
            if(needsReturning && /column \"id\" does not exist/i.test(e.message)){
              const res = await pool.query(conv, params);
              return { lastInsertRowid: null, changes: res.rowCount, rows: res.rows };
            }
            throw e;
          }
        }
      };
    },
    pragma: () => {},
    transaction: (fn) => {
      return async (...args) => {
        const client = await pool.connect();
        try{
          await client.query('BEGIN');
          // Need to run fn with client-bound queries? For simplicity we run fn and it will use pool (not client) not ideal but okay for our simple transactions (just loop)
          // Instead we execute fn; if it does queries via pool, they will be outside transaction. So we need to provide a transaction-aware wrapper.
          // We'll just execute fn; for our use (batch inserts) it's okay without strict transaction.
          const r = await fn(...args);
          await client.query('COMMIT');
          return r;
        }catch(e){
          try{ await client.query('ROLLBACK'); }catch{}
          throw e;
        } finally{ client.release(); }
      };
    }
  };
}

const db = usePg ? pgWrapper(pgPool) : sqliteWrapper;

export async function initDb() {
  if (usePg) {
    // PG table creation
    await db.exec(`
      CREATE TABLE IF NOT EXISTS content (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        type TEXT DEFAULT 'text',
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS media (
        id SERIAL PRIMARY KEY,
        type TEXT NOT NULL,
        category TEXT DEFAULT '',
        url TEXT NOT NULL,
        demo_url TEXT DEFAULT '',
        caption TEXT DEFAULT '',
        alt_text TEXT DEFAULT '',
        tags TEXT DEFAULT '',
        result_stat TEXT DEFAULT '',
        case_study_text TEXT DEFAULT '',
        display_order INTEGER DEFAULT 0,
        published INTEGER DEFAULT 1,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS team (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        role TEXT DEFAULT '',
        credibility_note TEXT DEFAULT '',
        photo_url TEXT DEFAULT '',
        social_url TEXT DEFAULT '',
        tiktok_url TEXT DEFAULT '',
        instagram_url TEXT DEFAULT '',
        display_order INTEGER DEFAULT 0,
        published INTEGER DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS sections (
        key TEXT PRIMARY KEY,
        visible INTEGER DEFAULT 1,
        display_order INTEGER DEFAULT 0,
        animation_enabled INTEGER DEFAULT 1
      );
      CREATE TABLE IF NOT EXISTS leads (
        id SERIAL PRIMARY KEY,
        name TEXT,
        storeName TEXT,
        preferredNiche TEXT,
        preferredNicheOther TEXT,
        investmentRange TEXT,
        storeStatus TEXT,
        wasScammed TEXT,
        scamDetails TEXT,
        whatsapp TEXT,
        email TEXT,
        preferredContactTime TEXT,
        source TEXT,
        trafficPlan TEXT,
        consent INTEGER DEFAULT 0,
        submittedAt TEXT,
        pageUrl TEXT,
        sessionId TEXT,
        utm_source TEXT,
        utm_medium TEXT,
        utm_campaign TEXT,
        webhook_status TEXT DEFAULT 'pending_retry',
        webhook_attempts INTEGER DEFAULT 0,
        pipeline_stage TEXT DEFAULT 'new',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS events (
        id SERIAL PRIMARY KEY,
        event_type TEXT,
        element_id TEXT,
        session_id TEXT,
        timestamp TIMESTAMP DEFAULT NOW(),
        page_url TEXT,
        utm_source TEXT,
        utm_medium TEXT,
        utm_campaign TEXT,
        metadata TEXT
      );
      CREATE TABLE IF NOT EXISTS admin_users (
        id SERIAL PRIMARY KEY,
        username TEXT UNIQUE,
        password_hash TEXT,
        last_login TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS stats_cache (
        metric TEXT PRIMARY KEY,
        value TEXT,
        computed_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS campaigns (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        subject TEXT NOT NULL,
        body_html TEXT DEFAULT '',
        body_text TEXT DEFAULT '',
        from_name TEXT DEFAULT '',
        from_email TEXT DEFAULT '',
        reply_to TEXT DEFAULT '',
        status TEXT DEFAULT 'draft',
        created_by TEXT DEFAULT 'admin',
        total_recipients INTEGER DEFAULT 0,
        sent_count INTEGER DEFAULT 0,
        failed_count INTEGER DEFAULT 0,
        open_count INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW(),
        sent_at TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS campaign_sends (
        id SERIAL PRIMARY KEY,
        campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
        lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
        email TEXT NOT NULL,
        name TEXT DEFAULT '',
        status TEXT DEFAULT 'pending',
        error TEXT DEFAULT '',
        message_id TEXT DEFAULT '',
        sent_at TIMESTAMP,
        opened_at TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS email_templates (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        subject TEXT NOT NULL,
        body_html TEXT DEFAULT '',
        body_text TEXT DEFAULT '',
        category TEXT DEFAULT 'general',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS chat_messages (
        id SERIAL PRIMARY KEY,
        session_id TEXT NOT NULL,
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        page_url TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_chat_session ON chat_messages(session_id);
      CREATE TABLE IF NOT EXISTS content_revisions (
        id SERIAL PRIMARY KEY,
        snapshot TEXT NOT NULL,
        label TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS chat_sessions (
        session_id TEXT PRIMARY KEY,
        name TEXT DEFAULT '',
        email TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS followup_logs (
        id SERIAL PRIMARY KEY,
        email TEXT NOT NULL,
        lead_id INTEGER,
        session_id TEXT DEFAULT '',
        kind TEXT DEFAULT 'form_instant',
        day_number INTEGER DEFAULT 0,
        subject TEXT DEFAULT '',
        body_html TEXT DEFAULT '',
        body_text TEXT DEFAULT '',
        status TEXT DEFAULT 'pending',
        error TEXT DEFAULT '',
        message_id TEXT DEFAULT '',
        send_id INTEGER DEFAULT 0,
        sent_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_followup_email ON followup_logs(email);
      CREATE TABLE IF NOT EXISTS email_unsubscribes (
        id SERIAL PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        reason TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS media_blobs (
        id SERIAL PRIMARY KEY,
        filename TEXT UNIQUE NOT NULL,
        mime TEXT DEFAULT '',
        data BYTEA NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS backup_snapshots (
        id SERIAL PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        dump TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS page_overrides (
        page TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS page_revisions (
        id SERIAL PRIMARY KEY,
        page TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS themes (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        description TEXT DEFAULT '',
        price_cents INTEGER NOT NULL DEFAULT 0,
        currency TEXT DEFAULT 'USD',
        preview_url TEXT DEFAULT '',
        demo_url TEXT DEFAULT '',
        demo_password TEXT DEFAULT '',
        zip_filename TEXT DEFAULT '',
        zip_size INTEGER DEFAULT 0,
        published INTEGER DEFAULT 1,
        display_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS custom_offers (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        description TEXT DEFAULT '',
        price_cents INTEGER NOT NULL DEFAULT 0,
        currency TEXT DEFAULT 'USD',
        delivery_label TEXT DEFAULT '',
        image_url TEXT DEFAULT '',
        published INTEGER DEFAULT 1,
        display_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS orders (
        id SERIAL PRIMARY KEY,
        order_ref TEXT UNIQUE NOT NULL,
        kind TEXT NOT NULL,
        item_ref TEXT NOT NULL,
        item_name TEXT DEFAULT '',
        amount_cents INTEGER NOT NULL DEFAULT 0,
        currency TEXT DEFAULT 'USD',
        customer_name TEXT DEFAULT '',
        customer_email TEXT DEFAULT '',
        customer_whatsapp TEXT DEFAULT '',
        status TEXT DEFAULT 'pending',
        cryptomus_uuid TEXT DEFAULT '',
        cryptomus_order_id TEXT DEFAULT '',
        payment_url TEXT DEFAULT '',
        download_token TEXT DEFAULT '',
        plan_key TEXT DEFAULT '',
        milestone_key TEXT DEFAULT '',
        plan_total_cents INTEGER DEFAULT 0,
        plan_schedule_json TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW(),
        paid_at TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
      CREATE INDEX IF NOT EXISTS idx_orders_ref ON orders(order_ref);

      -- Private messaging (website clients <-> owner inbox app)
      CREATE TABLE IF NOT EXISTS dm_users (
        id SERIAL PRIMARY KEY,
        name TEXT DEFAULT '',
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        whatsapp TEXT DEFAULT '',
        google_id TEXT,
        avatar_url TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW(),
        last_login TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS dm_conversations (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        status TEXT DEFAULT 'open',
        room_token TEXT DEFAULT '',
        last_message_at TIMESTAMP,
        last_message_preview TEXT DEFAULT '',
        last_sender TEXT DEFAULT '',
        owner_unread INTEGER DEFAULT 0,
        user_unread INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_dm_conversations_user ON dm_conversations(user_id);
      CREATE INDEX IF NOT EXISTS idx_dm_conversations_activity ON dm_conversations(last_message_at);
      CREATE TABLE IF NOT EXISTS dm_messages (
        id SERIAL PRIMARY KEY,
        conversation_id INTEGER NOT NULL,
        sender TEXT NOT NULL,
        kind TEXT DEFAULT 'text',
        body TEXT DEFAULT '',
        meta TEXT DEFAULT '{}',
        client_id TEXT DEFAULT '',
        read_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_dm_messages_conv ON dm_messages(conversation_id, id);
      CREATE TABLE IF NOT EXISTS dm_attachments (
        id SERIAL PRIMARY KEY,
        token TEXT NOT NULL UNIQUE,
        conversation_id INTEGER NOT NULL,
        uploader TEXT NOT NULL,
        filename TEXT DEFAULT '',
        mime TEXT DEFAULT 'application/octet-stream',
        size INTEGER DEFAULT 0,
        kind TEXT DEFAULT 'document',
        data BYTEA NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_dm_attachments_conv ON dm_attachments(conversation_id);
      CREATE TABLE IF NOT EXISTS dm_offers (
        id SERIAL PRIMARY KEY,
        conversation_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        checkout_ref TEXT NOT NULL UNIQUE,
        description TEXT DEFAULT '',
        amount_cents INTEGER DEFAULT 0,
        currency TEXT DEFAULT 'USD',
        delivery_days INTEGER DEFAULT 0,
        revisions TEXT DEFAULT '',
        extras TEXT DEFAULT '[]',
        selected_extras TEXT DEFAULT '[]',
        requirements_requested INTEGER DEFAULT 0,
        requirements_text TEXT DEFAULT '',
        expires_at TIMESTAMP,
        status TEXT DEFAULT 'pending',
        order_ref TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW(),
        responded_at TIMESTAMP,
        paid_at TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_dm_offers_conv ON dm_offers(conversation_id);
      CREATE INDEX IF NOT EXISTS idx_dm_offers_status ON dm_offers(status);
      CREATE TABLE IF NOT EXISTS dm_offer_templates (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        amount_cents INTEGER DEFAULT 0,
        currency TEXT DEFAULT 'USD',
        delivery_days INTEGER DEFAULT 0,
        revisions TEXT DEFAULT '',
        extras TEXT DEFAULT '[]',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS dm_push_subscriptions (
        id SERIAL PRIMARY KEY,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT DEFAULT '',
        auth TEXT DEFAULT '',
        role TEXT DEFAULT 'user',
        user_id INTEGER,
        user_agent TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW(),
        last_seen TIMESTAMP
      );
      CREATE TABLE IF NOT EXISTS dm_device_tokens (
        id SERIAL PRIMARY KEY,
        token TEXT NOT NULL UNIQUE,
        role TEXT DEFAULT 'user',
        user_id INTEGER,
        platform TEXT DEFAULT 'android',
        user_agent TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW(),
        last_seen TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_dm_device_tokens_role ON dm_device_tokens(role, user_id);
      CREATE TABLE IF NOT EXISTS dm_login_codes (
        email TEXT PRIMARY KEY,
        code_hash TEXT NOT NULL,
        expires_at BIGINT NOT NULL,
        attempts INTEGER DEFAULT 0,
        sent_at BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS dm_login_handoffs (
        id SERIAL PRIMARY KEY,
        code_hash TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        expires_at BIGINT NOT NULL,
        used_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_dm_login_handoffs_expires ON dm_login_handoffs(expires_at);
      CREATE TABLE IF NOT EXISTS dm_ai_followups (
        id SERIAL PRIMARY KEY,
        conversation_id INTEGER NOT NULL,
        user_id INTEGER,
        message_id INTEGER,
        day_key TEXT NOT NULL,
        status TEXT DEFAULT 'sent',
        model TEXT DEFAULT '',
        error TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_dm_ai_followups_day ON dm_ai_followups(conversation_id, day_key);
      CREATE INDEX IF NOT EXISTS idx_dm_ai_followups_created ON dm_ai_followups(created_at);
      CREATE TABLE IF NOT EXISTS gmail_ai_followups (
        id SERIAL PRIMARY KEY,
        inbound_message_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        email TEXT NOT NULL,
        subject TEXT DEFAULT '',
        outbound_message_id TEXT DEFAULT '',
        status TEXT DEFAULT 'sent',
        model TEXT DEFAULT '',
        error TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_gmail_ai_followups_message ON gmail_ai_followups(inbound_message_id);
      CREATE INDEX IF NOT EXISTS idx_gmail_ai_followups_thread ON gmail_ai_followups(thread_id);
      CREATE INDEX IF NOT EXISTS idx_gmail_ai_followups_created ON gmail_ai_followups(created_at);
      CREATE TABLE IF NOT EXISTS dm_guest_inquiries (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        body TEXT NOT NULL,
        whatsapp TEXT DEFAULT '',
        email TEXT DEFAULT '',
        status TEXT DEFAULT 'new',
        source TEXT DEFAULT 'messages',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_dm_guest_inquiries_status ON dm_guest_inquiries(status);
      CREATE INDEX IF NOT EXISTS idx_dm_guest_inquiries_created ON dm_guest_inquiries(created_at);
      CREATE TABLE IF NOT EXISTS workspace_users (
        id SERIAL PRIMARY KEY,
        name TEXT DEFAULT '',
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT DEFAULT '',
        role TEXT DEFAULT 'client',
        email_verified_at TIMESTAMP,
        google_id TEXT,
        avatar_url TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW(),
        last_login TIMESTAMP
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_users_google_id ON workspace_users(google_id);
      CREATE INDEX IF NOT EXISTS idx_workspace_users_role ON workspace_users(role);
      CREATE TABLE IF NOT EXISTS workspace_sessions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        csrf_hash TEXT NOT NULL,
        expires_at BIGINT NOT NULL,
        user_agent TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_sessions_user ON workspace_sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_workspace_sessions_expires ON workspace_sessions(expires_at);
      CREATE TABLE IF NOT EXISTS workspace_tokens (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at BIGINT NOT NULL,
        used_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_tokens_user_kind ON workspace_tokens(user_id, kind);
      CREATE INDEX IF NOT EXISTS idx_workspace_tokens_expires ON workspace_tokens(expires_at);
      CREATE TABLE IF NOT EXISTS workspace_otps (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL,
        purpose TEXT NOT NULL,
        code_hash TEXT NOT NULL UNIQUE,
        expires_at BIGINT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        consumed_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_otps_user_purpose ON workspace_otps(user_id, purpose);
      CREATE INDEX IF NOT EXISTS idx_workspace_otps_expires ON workspace_otps(expires_at);
      CREATE TABLE IF NOT EXISTS workspace_projects (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL UNIQUE,
        package_name TEXT DEFAULT '',
        package_price_cents INTEGER DEFAULT 0,
        currency TEXT DEFAULT 'USD',
        start_date TEXT,
        launch_date TEXT,
        support_days INTEGER DEFAULT 30,
        revision_limit INTEGER DEFAULT 2,
        revisions_used INTEGER DEFAULT 0,
        contract_required INTEGER DEFAULT 0,
        status TEXT DEFAULT 'active',
        source_lead_id INTEGER,
        source_order_id INTEGER,
        plan_key TEXT DEFAULT '',
        referral_code TEXT,
        handover_completed_at TIMESTAMP,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_projects_referral ON workspace_projects(referral_code);
      CREATE INDEX IF NOT EXISTS idx_workspace_projects_user ON workspace_projects(user_id);
      CREATE TABLE IF NOT EXISTS workspace_stages (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL,
        stage_key TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT DEFAULT '',
        status TEXT DEFAULT 'pending',
        admin_note TEXT DEFAULT '',
        sort_order INTEGER DEFAULT 0,
        started_at TIMESTAMP,
        completed_at TIMESTAMP,
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_stages_project_key ON workspace_stages(project_id, stage_key);
      CREATE TABLE IF NOT EXISTS workspace_onboarding (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL UNIQUE,
        data_json TEXT DEFAULT '{}',
        completed_at TIMESTAMP,
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS workspace_approvals (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL,
        kind TEXT DEFAULT 'product',
        title TEXT NOT NULL,
        description TEXT DEFAULT '',
        preview_url TEXT DEFAULT '',
        meta_json TEXT DEFAULT '{}',
        status TEXT DEFAULT 'pending',
        client_comment TEXT DEFAULT '',
        admin_response TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW(),
        decided_at TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_approvals_project ON workspace_approvals(project_id);
      CREATE TABLE IF NOT EXISTS workspace_files (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL,
        uploaded_by_role TEXT DEFAULT 'admin',
        uploaded_by_id INTEGER,
        category TEXT DEFAULT 'document',
        name TEXT NOT NULL,
        mime TEXT DEFAULT 'application/octet-stream',
        size INTEGER DEFAULT 0,
        content_base64 TEXT,
        url TEXT DEFAULT '',
        description TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_files_project ON workspace_files(project_id);
      CREATE TABLE IF NOT EXISTS workspace_timeline (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL,
        type TEXT DEFAULT 'update',
        title TEXT NOT NULL,
        body TEXT DEFAULT '',
        visible_to_client INTEGER DEFAULT 1,
        created_by_id INTEGER,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_timeline_project ON workspace_timeline(project_id);
      CREATE TABLE IF NOT EXISTS workspace_activity (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL,
        actor_id INTEGER,
        action TEXT NOT NULL,
        detail TEXT DEFAULT '',
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_activity_project ON workspace_activity(project_id);
      CREATE TABLE IF NOT EXISTS workspace_invoices (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL,
        number TEXT NOT NULL UNIQUE,
        description TEXT DEFAULT '',
        amount_cents INTEGER NOT NULL DEFAULT 0,
        currency TEXT DEFAULT 'USD',
        status TEXT DEFAULT 'draft',
        due_date TEXT,
        issued_at TIMESTAMP,
        paid_at TIMESTAMP,
        payment_method TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        milestone_id INTEGER,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_invoices_project ON workspace_invoices(project_id);
      CREATE TABLE IF NOT EXISTS workspace_payment_milestones (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL,
        milestone_key TEXT NOT NULL,
        label TEXT DEFAULT '',
        description TEXT DEFAULT '',
        percent INTEGER DEFAULT 0,
        amount_cents INTEGER NOT NULL DEFAULT 0,
        currency TEXT DEFAULT 'USD',
        trigger TEXT DEFAULT '',
        blocking INTEGER DEFAULT 0,
        status TEXT DEFAULT 'upcoming',
        due_date TEXT,
        paid_at TIMESTAMP,
        payment_method TEXT DEFAULT '',
        order_ref TEXT DEFAULT '',
        notes TEXT DEFAULT '',
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_milestones_project_key ON workspace_payment_milestones(project_id, milestone_key);
      CREATE INDEX IF NOT EXISTS idx_workspace_milestones_project ON workspace_payment_milestones(project_id);
      CREATE TABLE IF NOT EXISTS workspace_contracts (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL UNIQUE,
        title TEXT DEFAULT 'Client Services Agreement',
        scope TEXT DEFAULT '',
        timeline TEXT DEFAULT '',
        refund_policy TEXT DEFAULT '',
        status TEXT DEFAULT 'draft',
        prepared_at TIMESTAMP,
        signed_name TEXT DEFAULT '',
        signed_email TEXT DEFAULT '',
        signed_at TIMESTAMP,
        signed_ip TEXT DEFAULT '',
        signer_user_agent TEXT DEFAULT '',
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS workspace_store_access (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL UNIQUE,
        store_url TEXT DEFAULT '',
        platform TEXT DEFAULT '',
        collaborator_email TEXT DEFAULT '',
        status TEXT DEFAULT 'requested',
        admin_note TEXT DEFAULT '',
        client_note TEXT DEFAULT '',
        requested_at TIMESTAMP DEFAULT NOW(),
        submitted_at TIMESTAMP,
        verified_at TIMESTAMP,
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS workspace_handover_items (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT DEFAULT '',
        category TEXT DEFAULT 'launch',
        status TEXT DEFAULT 'pending',
        sort_order INTEGER DEFAULT 0,
        completed_at TIMESTAMP,
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_handover_project ON workspace_handover_items(project_id);
      CREATE TABLE IF NOT EXISTS workspace_tickets (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL,
        subject TEXT NOT NULL,
        category TEXT DEFAULT 'general',
        priority TEXT DEFAULT 'normal',
        status TEXT DEFAULT 'open',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW(),
        closed_at TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_tickets_project ON workspace_tickets(project_id);
      CREATE TABLE IF NOT EXISTS workspace_ticket_replies (
        id SERIAL PRIMARY KEY,
        ticket_id INTEGER NOT NULL,
        project_id INTEGER NOT NULL,
        author_role TEXT DEFAULT 'client',
        author_id INTEGER,
        body TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_workspace_ticket_replies_ticket ON workspace_ticket_replies(ticket_id);
      CREATE TABLE IF NOT EXISTS workspace_learn_resources (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT DEFAULT '',
        category TEXT DEFAULT 'getting-started',
        kind TEXT DEFAULT 'guide',
        url TEXT DEFAULT '',
        content TEXT DEFAULT '',
        sort_order INTEGER DEFAULT 0,
        published INTEGER DEFAULT 1,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS workspace_reviews (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL UNIQUE,
        rating INTEGER DEFAULT 0,
        testimonial TEXT DEFAULT '',
        display_name TEXT DEFAULT '',
        portfolio_permission INTEGER DEFAULT 0,
        status TEXT DEFAULT 'submitted',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS workspace_settings (
        key TEXT PRIMARY KEY,
        value TEXT DEFAULT '',
        updated_at TIMESTAMP DEFAULT NOW()
      );
    `);
  } else {
    db.exec(`
    CREATE TABLE IF NOT EXISTS content (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      type TEXT DEFAULT 'text',
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      category TEXT DEFAULT '',
      url TEXT NOT NULL,
      demo_url TEXT DEFAULT '',
      caption TEXT DEFAULT '',
      alt_text TEXT DEFAULT '',
      tags TEXT DEFAULT '',
      result_stat TEXT DEFAULT '',
      case_study_text TEXT DEFAULT '',
      display_order INTEGER DEFAULT 0,
      published INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS team (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      role TEXT DEFAULT '',
      credibility_note TEXT DEFAULT '',
      photo_url TEXT DEFAULT '',
      social_url TEXT DEFAULT '',
      tiktok_url TEXT DEFAULT '',
      instagram_url TEXT DEFAULT '',
      display_order INTEGER DEFAULT 0,
      published INTEGER DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS sections (
      key TEXT PRIMARY KEY,
      visible INTEGER DEFAULT 1,
      display_order INTEGER DEFAULT 0,
      animation_enabled INTEGER DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT,
      storeName TEXT,
      preferredNiche TEXT,
      preferredNicheOther TEXT,
      investmentRange TEXT,
      storeStatus TEXT,
      wasScammed TEXT,
      scamDetails TEXT,
      whatsapp TEXT,
      email TEXT,
      preferredContactTime TEXT,
      source TEXT,
      trafficPlan TEXT,
      consent INTEGER DEFAULT 0,
      submittedAt TEXT,
      pageUrl TEXT,
      sessionId TEXT,
      utm_source TEXT,
      utm_medium TEXT,
      utm_campaign TEXT,
      webhook_status TEXT DEFAULT 'pending_retry',
      webhook_attempts INTEGER DEFAULT 0,
      pipeline_stage TEXT DEFAULT 'new',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT,
      element_id TEXT,
      session_id TEXT,
      timestamp TEXT DEFAULT (datetime('now')),
      page_url TEXT,
      utm_source TEXT,
      utm_medium TEXT,
      utm_campaign TEXT,
      metadata TEXT
    );
    CREATE TABLE IF NOT EXISTS admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE,
      password_hash TEXT,
      last_login TEXT
    );
    CREATE TABLE IF NOT EXISTS stats_cache (
      metric TEXT PRIMARY KEY,
      value TEXT,
      computed_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_html TEXT DEFAULT '',
      body_text TEXT DEFAULT '',
      from_name TEXT DEFAULT '',
      from_email TEXT DEFAULT '',
      reply_to TEXT DEFAULT '',
      status TEXT DEFAULT 'draft',
      created_by TEXT DEFAULT 'admin',
      total_recipients INTEGER DEFAULT 0,
      sent_count INTEGER DEFAULT 0,
      failed_count INTEGER DEFAULT 0,
      open_count INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      sent_at TEXT
    );
    CREATE TABLE IF NOT EXISTS campaign_sends (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER REFERENCES campaigns(id) ON DELETE CASCADE,
      lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
      email TEXT NOT NULL,
      name TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      error TEXT DEFAULT '',
      message_id TEXT DEFAULT '',
      sent_at TEXT,
      opened_at TEXT
    );
    CREATE TABLE IF NOT EXISTS email_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_html TEXT DEFAULT '',
      body_text TEXT DEFAULT '',
      category TEXT DEFAULT 'general',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      page_url TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_chat_session ON chat_messages(session_id);
    CREATE TABLE IF NOT EXISTS content_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      snapshot TEXT NOT NULL,
      label TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS chat_sessions (
      session_id TEXT PRIMARY KEY,
      name TEXT DEFAULT '',
      email TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS followup_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL,
      lead_id INTEGER,
      session_id TEXT DEFAULT '',
      kind TEXT DEFAULT 'form_instant',
      day_number INTEGER DEFAULT 0,
      subject TEXT DEFAULT '',
      body_html TEXT DEFAULT '',
      body_text TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      error TEXT DEFAULT '',
      message_id TEXT DEFAULT '',
      send_id INTEGER DEFAULT 0,
      sent_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_followup_email ON followup_logs(email);
    CREATE TABLE IF NOT EXISTS email_unsubscribes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT UNIQUE NOT NULL,
      reason TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS media_blobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT UNIQUE NOT NULL,
      mime TEXT DEFAULT '',
      data BLOB NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS backup_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE NOT NULL,
      dump TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS page_overrides (
      page TEXT PRIMARY KEY,
      content TEXT NOT NULL,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS page_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      page TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS themes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      price_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT DEFAULT 'USD',
      preview_url TEXT DEFAULT '',
      demo_url TEXT DEFAULT '',
      demo_password TEXT DEFAULT '',
      zip_filename TEXT DEFAULT '',
      zip_size INTEGER DEFAULT 0,
      published INTEGER DEFAULT 1,
      display_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS custom_offers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      description TEXT DEFAULT '',
      price_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT DEFAULT 'USD',
      delivery_label TEXT DEFAULT '',
      image_url TEXT DEFAULT '',
      published INTEGER DEFAULT 1,
      display_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_ref TEXT UNIQUE NOT NULL,
      kind TEXT NOT NULL,
      item_ref TEXT NOT NULL,
      item_name TEXT DEFAULT '',
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT DEFAULT 'USD',
      customer_name TEXT DEFAULT '',
      customer_email TEXT DEFAULT '',
      customer_whatsapp TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      cryptomus_uuid TEXT DEFAULT '',
      cryptomus_order_id TEXT DEFAULT '',
      payment_url TEXT DEFAULT '',
      download_token TEXT DEFAULT '',
      plan_key TEXT DEFAULT '',
      milestone_key TEXT DEFAULT '',
      plan_total_cents INTEGER DEFAULT 0,
      plan_schedule_json TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      paid_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_orders_ref ON orders(order_ref);

    -- Private messaging (website clients <-> owner inbox app)
    CREATE TABLE IF NOT EXISTS dm_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT DEFAULT '',
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      whatsapp TEXT DEFAULT '',
      google_id TEXT,
      avatar_url TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      last_login TEXT
    );
    CREATE TABLE IF NOT EXISTS dm_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      status TEXT DEFAULT 'open',
      room_token TEXT DEFAULT '',
      last_message_at TEXT,
      last_message_preview TEXT DEFAULT '',
      last_sender TEXT DEFAULT '',
      owner_unread INTEGER DEFAULT 0,
      user_unread INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_dm_conversations_user ON dm_conversations(user_id);
    CREATE INDEX IF NOT EXISTS idx_dm_conversations_activity ON dm_conversations(last_message_at);
    CREATE TABLE IF NOT EXISTS dm_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      sender TEXT NOT NULL,
      kind TEXT DEFAULT 'text',
      body TEXT DEFAULT '',
      meta TEXT DEFAULT '{}',
      client_id TEXT DEFAULT '',
      read_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_dm_messages_conv ON dm_messages(conversation_id, id);
    CREATE TABLE IF NOT EXISTS dm_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL UNIQUE,
      conversation_id INTEGER NOT NULL,
      uploader TEXT NOT NULL,
      filename TEXT DEFAULT '',
      mime TEXT DEFAULT 'application/octet-stream',
      size INTEGER DEFAULT 0,
      kind TEXT DEFAULT 'document',
      data BLOB NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_dm_attachments_conv ON dm_attachments(conversation_id);
    CREATE TABLE IF NOT EXISTS dm_offers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      checkout_ref TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      amount_cents INTEGER DEFAULT 0,
      currency TEXT DEFAULT 'USD',
      delivery_days INTEGER DEFAULT 0,
      revisions TEXT DEFAULT '',
      extras TEXT DEFAULT '[]',
      selected_extras TEXT DEFAULT '[]',
      requirements_requested INTEGER DEFAULT 0,
      requirements_text TEXT DEFAULT '',
      expires_at TEXT,
      status TEXT DEFAULT 'pending',
      order_ref TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      responded_at TEXT,
      paid_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dm_offers_conv ON dm_offers(conversation_id);
    CREATE INDEX IF NOT EXISTS idx_dm_offers_status ON dm_offers(status);
    CREATE TABLE IF NOT EXISTS dm_offer_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      amount_cents INTEGER DEFAULT 0,
      currency TEXT DEFAULT 'USD',
      delivery_days INTEGER DEFAULT 0,
      revisions TEXT DEFAULT '',
      extras TEXT DEFAULT '[]',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS dm_push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT DEFAULT '',
      auth TEXT DEFAULT '',
      role TEXT DEFAULT 'user',
      user_id INTEGER,
      user_agent TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      last_seen TEXT
    );
    CREATE TABLE IF NOT EXISTS dm_device_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL UNIQUE,
      role TEXT DEFAULT 'user',
      user_id INTEGER,
      platform TEXT DEFAULT 'android',
      user_agent TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      last_seen TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_dm_device_tokens_role ON dm_device_tokens(role, user_id);
    CREATE TABLE IF NOT EXISTS dm_login_codes (
      email TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      attempts INTEGER DEFAULT 0,
      sent_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dm_login_handoffs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_dm_login_handoffs_expires ON dm_login_handoffs(expires_at);
    CREATE TABLE IF NOT EXISTS dm_ai_followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      user_id INTEGER,
      message_id INTEGER,
      day_key TEXT NOT NULL,
      status TEXT DEFAULT 'sent',
      model TEXT DEFAULT '',
      error TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_dm_ai_followups_day ON dm_ai_followups(conversation_id, day_key);
    CREATE INDEX IF NOT EXISTS idx_dm_ai_followups_created ON dm_ai_followups(created_at);
    CREATE TABLE IF NOT EXISTS gmail_ai_followups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inbound_message_id TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT DEFAULT '',
      outbound_message_id TEXT DEFAULT '',
      status TEXT DEFAULT 'sent',
      model TEXT DEFAULT '',
      error TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_gmail_ai_followups_message ON gmail_ai_followups(inbound_message_id);
    CREATE INDEX IF NOT EXISTS idx_gmail_ai_followups_thread ON gmail_ai_followups(thread_id);
    CREATE INDEX IF NOT EXISTS idx_gmail_ai_followups_created ON gmail_ai_followups(created_at);
    CREATE TABLE IF NOT EXISTS dm_guest_inquiries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      body TEXT NOT NULL,
      whatsapp TEXT DEFAULT '',
      email TEXT DEFAULT '',
      status TEXT DEFAULT 'new',
      source TEXT DEFAULT 'messages',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_dm_guest_inquiries_status ON dm_guest_inquiries(status);
    CREATE INDEX IF NOT EXISTS idx_dm_guest_inquiries_created ON dm_guest_inquiries(created_at);
    CREATE TABLE IF NOT EXISTS workspace_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT DEFAULT '',
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT DEFAULT '',
      role TEXT DEFAULT 'client',
      email_verified_at TEXT,
      google_id TEXT,
      avatar_url TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      last_login TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_users_google_id ON workspace_users(google_id);
    CREATE INDEX IF NOT EXISTS idx_workspace_users_role ON workspace_users(role);
    CREATE TABLE IF NOT EXISTS workspace_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      csrf_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      user_agent TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_sessions_user ON workspace_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_workspace_sessions_expires ON workspace_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS workspace_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at INTEGER NOT NULL,
      used_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_tokens_user_kind ON workspace_tokens(user_id, kind);
    CREATE INDEX IF NOT EXISTS idx_workspace_tokens_expires ON workspace_tokens(expires_at);
    CREATE TABLE IF NOT EXISTS workspace_otps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      purpose TEXT NOT NULL,
      code_hash TEXT NOT NULL UNIQUE,
      expires_at BIGINT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      consumed_at TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_otps_user_purpose ON workspace_otps(user_id, purpose);
    CREATE INDEX IF NOT EXISTS idx_workspace_otps_expires ON workspace_otps(expires_at);
    CREATE TABLE IF NOT EXISTS workspace_projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE,
      package_name TEXT DEFAULT '',
      package_price_cents INTEGER DEFAULT 0,
      currency TEXT DEFAULT 'USD',
      start_date TEXT,
      launch_date TEXT,
      support_days INTEGER DEFAULT 30,
      revision_limit INTEGER DEFAULT 2,
      revisions_used INTEGER DEFAULT 0,
      contract_required INTEGER DEFAULT 0,
      status TEXT DEFAULT 'active',
      source_lead_id INTEGER,
      source_order_id INTEGER,
      plan_key TEXT DEFAULT '',
      referral_code TEXT,
      handover_completed_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_projects_referral ON workspace_projects(referral_code);
    CREATE INDEX IF NOT EXISTS idx_workspace_projects_user ON workspace_projects(user_id);
    CREATE TABLE IF NOT EXISTS workspace_stages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      stage_key TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      admin_note TEXT DEFAULT '',
      sort_order INTEGER DEFAULT 0,
      started_at TEXT,
      completed_at TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_stages_project_key ON workspace_stages(project_id, stage_key);
    CREATE TABLE IF NOT EXISTS workspace_onboarding (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL UNIQUE,
      data_json TEXT DEFAULT '{}',
      completed_at TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS workspace_approvals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      kind TEXT DEFAULT 'product',
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      preview_url TEXT DEFAULT '',
      meta_json TEXT DEFAULT '{}',
      status TEXT DEFAULT 'pending',
      client_comment TEXT DEFAULT '',
      admin_response TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      decided_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_approvals_project ON workspace_approvals(project_id);
    CREATE TABLE IF NOT EXISTS workspace_files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      uploaded_by_role TEXT DEFAULT 'admin',
      uploaded_by_id INTEGER,
      category TEXT DEFAULT 'document',
      name TEXT NOT NULL,
      mime TEXT DEFAULT 'application/octet-stream',
      size INTEGER DEFAULT 0,
      content_base64 TEXT,
      url TEXT DEFAULT '',
      description TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_files_project ON workspace_files(project_id);
    CREATE TABLE IF NOT EXISTS workspace_timeline (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      type TEXT DEFAULT 'update',
      title TEXT NOT NULL,
      body TEXT DEFAULT '',
      visible_to_client INTEGER DEFAULT 1,
      created_by_id INTEGER,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_timeline_project ON workspace_timeline(project_id);
    CREATE TABLE IF NOT EXISTS workspace_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      actor_id INTEGER,
      action TEXT NOT NULL,
      detail TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_activity_project ON workspace_activity(project_id);
    CREATE TABLE IF NOT EXISTS workspace_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      number TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT '',
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT DEFAULT 'USD',
      status TEXT DEFAULT 'draft',
      due_date TEXT,
      issued_at TEXT,
      paid_at TEXT,
      payment_method TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      milestone_id INTEGER,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_invoices_project ON workspace_invoices(project_id);
    CREATE TABLE IF NOT EXISTS workspace_payment_milestones (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      milestone_key TEXT NOT NULL,
      label TEXT DEFAULT '',
      description TEXT DEFAULT '',
      percent INTEGER DEFAULT 0,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT DEFAULT 'USD',
      trigger TEXT DEFAULT '',
      blocking INTEGER DEFAULT 0,
      status TEXT DEFAULT 'upcoming',
      due_date TEXT,
      paid_at TEXT,
      payment_method TEXT DEFAULT '',
      order_ref TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      sort_order INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_milestones_project_key ON workspace_payment_milestones(project_id, milestone_key);
    CREATE INDEX IF NOT EXISTS idx_workspace_milestones_project ON workspace_payment_milestones(project_id);
    CREATE TABLE IF NOT EXISTS workspace_contracts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL UNIQUE,
      title TEXT DEFAULT 'Client Services Agreement',
      scope TEXT DEFAULT '',
      timeline TEXT DEFAULT '',
      refund_policy TEXT DEFAULT '',
      status TEXT DEFAULT 'draft',
      prepared_at TEXT,
      signed_name TEXT DEFAULT '',
      signed_email TEXT DEFAULT '',
      signed_at TEXT,
      signed_ip TEXT DEFAULT '',
      signer_user_agent TEXT DEFAULT '',
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS workspace_store_access (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL UNIQUE,
      store_url TEXT DEFAULT '',
      platform TEXT DEFAULT '',
      collaborator_email TEXT DEFAULT '',
      status TEXT DEFAULT 'requested',
      admin_note TEXT DEFAULT '',
      client_note TEXT DEFAULT '',
      requested_at TEXT DEFAULT (datetime('now')),
      submitted_at TEXT,
      verified_at TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS workspace_handover_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      category TEXT DEFAULT 'launch',
      status TEXT DEFAULT 'pending',
      sort_order INTEGER DEFAULT 0,
      completed_at TEXT,
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_handover_project ON workspace_handover_items(project_id);
    CREATE TABLE IF NOT EXISTS workspace_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      subject TEXT NOT NULL,
      category TEXT DEFAULT 'general',
      priority TEXT DEFAULT 'normal',
      status TEXT DEFAULT 'open',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      closed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_tickets_project ON workspace_tickets(project_id);
    CREATE TABLE IF NOT EXISTS workspace_ticket_replies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL,
      project_id INTEGER NOT NULL,
      author_role TEXT DEFAULT 'client',
      author_id INTEGER,
      body TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_workspace_ticket_replies_ticket ON workspace_ticket_replies(ticket_id);
    CREATE TABLE IF NOT EXISTS workspace_learn_resources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      category TEXT DEFAULT 'getting-started',
      kind TEXT DEFAULT 'guide',
      url TEXT DEFAULT '',
      content TEXT DEFAULT '',
      sort_order INTEGER DEFAULT 0,
      published INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS workspace_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL UNIQUE,
      rating INTEGER DEFAULT 0,
      testimonial TEXT DEFAULT '',
      display_name TEXT DEFAULT '',
      portfolio_permission INTEGER DEFAULT 0,
      status TEXT DEFAULT 'submitted',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS workspace_settings (
      key TEXT PRIMARY KEY,
      value TEXT DEFAULT '',
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);
  }
  try{ await db.prepare("ALTER TABLE dm_push_subscriptions ADD COLUMN role TEXT DEFAULT 'user'").run(); }catch{}
  try{ await db.prepare('ALTER TABLE dm_push_subscriptions ADD COLUMN user_id INTEGER').run(); }catch{}
  try{ await db.prepare("ALTER TABLE dm_messages ADD COLUMN client_id TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare("ALTER TABLE dm_users ADD COLUMN google_id TEXT").run(); }catch{}
  try{ await db.prepare("ALTER TABLE dm_users ADD COLUMN avatar_url TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_dm_users_google_id ON dm_users(google_id)').run(); }catch{}
  try{ await db.prepare("ALTER TABLE themes ADD COLUMN demo_url TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare("ALTER TABLE themes ADD COLUMN demo_password TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare("ALTER TABLE media ADD COLUMN demo_url TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare("ALTER TABLE team ADD COLUMN tiktok_url TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare("ALTER TABLE team ADD COLUMN instagram_url TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare("ALTER TABLE orders ADD COLUMN plan_key TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare("ALTER TABLE orders ADD COLUMN milestone_key TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare('ALTER TABLE orders ADD COLUMN plan_total_cents INTEGER DEFAULT 0').run(); }catch{}
  try{ await db.prepare("ALTER TABLE orders ADD COLUMN plan_schedule_json TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare("ALTER TABLE workspace_projects ADD COLUMN plan_key TEXT DEFAULT ''").run(); }catch{}
  try{ await db.prepare('ALTER TABLE workspace_invoices ADD COLUMN milestone_id INTEGER').run(); }catch{}
  try{ await db.prepare('CREATE UNIQUE INDEX IF NOT EXISTS idx_workspace_milestones_project_key ON workspace_payment_milestones(project_id, milestone_key)').run(); }catch{}
  try{ await db.prepare('CREATE INDEX IF NOT EXISTS idx_workspace_milestones_project ON workspace_payment_milestones(project_id)').run(); }catch{}
  try{ await db.prepare("UPDATE themes SET name=REPLACE(name, ?, ?) WHERE name LIKE ?").run('\uFFFD', 'é', '%\uFFFD%'); }catch{}
  try{ await db.prepare("UPDATE team SET social_url='' WHERE social_url IN ('https://linkedin.com','https://www.linkedin.com','http://linkedin.com','http://www.linkedin.com')").run(); }catch{}
  try{ await db.prepare("UPDATE team SET tiktok_url=social_url WHERE (tiktok_url IS NULL OR tiktok_url='') AND social_url LIKE '%tiktok.com%'").run(); }catch{}
  try{ await db.prepare("UPDATE team SET instagram_url=social_url WHERE (instagram_url IS NULL OR instagram_url='') AND social_url LIKE '%instagram.com%'").run(); }catch{}

  // Helper to handle async get
  const getCount = async (table) => {
    const row = await db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get();
    // pg returns count as string
    return parseInt(row?.c ?? row?.count ?? 0, 10);
  };

  // Default content definitions - used for initial seed AND for deploy-with-defaults ensure
  const defaults = [
      ['site_name', 'Nexatech Dropshipping', 'text'],
      ['tagline', "We don't just build stores we build, launch and hand over your dropshipping store.", 'text'],
      ['whatsapp_number', '447411200927', 'text'],
      ['whatsapp_link', 'https://wa.me/447411200927', 'text'],
      ['calendly_url', '', 'text'],
      ['hero_title', '<span class="hero-line"><span>We build your dropshipping store in 7 to 14 days.</span></span><span class="hero-line"><span><em>You own 100%.</em></span></span>', 'text'],
      ['hero_subtitle', 'Products, suppliers, payments and design, all set up and handed over to you. No hype, no guaranteed-sales promises, just a store built properly.', 'text'],
      ['hero_cta_primary', 'See pricing', 'text'],
      ['hero_cta_secondary', 'Get started', 'text'],
      ['portfolio_title', 'Store Portfolio', 'text'],
      ['portfolio_subtitle', 'Client stores we have built - explore by niche.', 'text'],
      ['sales_proof_title', 'Client Reviews and Proof', 'text'],
      ['sales_proof_subtitle', 'Sales and payout screenshots shared by clients.', 'text'],
      ['experts_title', 'Meet the Experts', 'text'],
      ['experts_subtitle', 'The people behind Nexatech Dropshipping.', 'text'],
      ['how_it_works_title', 'How Our 4-Step Store Launch Works', 'text'],
      ['how_it_works_subtitle', 'A clear path from niche research to handover.', 'text'],
      ['how_it_works_step1_title', 'Niche & Product Mining', 'text'],
      ['how_it_works_step1_desc', 'We research a niche and shortlist products using market and supplier checks. You approve the products before the build.', 'text'],
      ['how_it_works_step2_title', 'Store Architecture', 'text'],
      ['how_it_works_step2_desc', 'We set up the theme, write clear product and store copy, and design mobile-first pages for a professional launch.', 'text'],
      ['how_it_works_step3_title', 'Fulfillment & Automation Setup', 'text'],
      ['how_it_works_step3_desc', 'We connect vetted suppliers, install fulfillment and tracking tools, and set up your payment gateway.', 'text'],
      ['how_it_works_step4_title', 'Handover & Scaling Roadmap', 'text'],
      ['how_it_works_step4_desc', 'We hand over full store ownership, record a walkthrough, and share a 30-day roadmap. You choose how to market the store.', 'text'],
      ['pricing_title', 'Packages', 'text'],
      ['pricing_subtitle', 'Choose your launch tier. Every plan: you own the store 100%.', 'text'],
      ['mentorship_title', 'Mentorship Results Before Payment', 'text'],
      ['mentorship_subtitle', 'Make sales before paying for mentorship. We prove it first.', 'text'],
      ['mentorship_price', 'Pay After Results', 'text'],
      ['mentorship_bullets', '["Weekly 1:1 strategy calls until first sale","Ad account setup & first campaign launch together","Product testing framework & kill/scale rules","Store CRO audits & A/B tests"]', 'json'],
      ['testimonials_title', 'Client Testimonials', 'text'],
      ['testimonials_subtitle', 'Feedback shared by clients.', 'text'],
      ['reviews_title', 'Client Reviews and Video Testimonials', 'text'],
      ['reviews_subtitle', 'Review screenshots shared by clients, shown full screen.', 'text'],
      ['certificates_title', 'Certificates & Awards', 'text'],
      ['certificates_subtitle', 'Certificates and awards we hold.', 'text'],
      ['faq_title', 'Questions? We\'ve Got Honest Answers.', 'text'],
      ['faq_subtitle', 'No hype. Just clear terms.', 'text'],
      ['faq_items', JSON.stringify([
        { q: "Do I own the store 100%?", a: "Yes. You own the store account, domain, and assets we set up for you. We build it in your account." },
        { q: "How long until my store is live?", a: "Typically 7 to 14 days from kickoff, depending on the package and how quickly you share brand details and approvals. The timeline is agreed before the build starts." },
        { q: "I've been scammed before how are you different?", a: "We explain exactly what is included, show you the work as it is built, and set up the store in your account so you own it. We do not promise sales or revenue." },
        { q: "What if my store doesn't convert?", a: "We do not guarantee sales. Elite includes 60 days of CRO support, and we can review your store and suggest changes. Results depend on your product, offer, traffic and execution." },
        { q: "What’s the refund/support policy?", a: "Because the work is done for you, deposits are non-refundable. We revise until the handover criteria are met. Full terms are on the terms page, and support windows depend on tier (14/30/60 days)." },
        { q: "Do you run ads for me?", a: "We can help set up your pixel and initial campaign structure depending on your package. Ongoing ad management is optional through mentorship." }
      ]), 'json'],
      ['lead_form_title', 'Apply for Your Custom Store Launch', 'text'],
      ['lead_form_subtitle', 'Tell us about your goals so we can prepare the right plan before we chat.', 'text'],
      ['cta_band_title', 'Ready to Start Your Store Build?', 'text'],
      ['cta_band_subtitle', 'Tell us what you want to build and we will confirm scope, timeline and next steps.', 'text'],
      ['footer_email', 'support@nexatechds.com', 'text'],
      ['footer_phone', '+44 7411 200927', 'text'],
      ['footer_address', 'Serving clients worldwide', 'text'],
      ['footer_copyright', 'Nexatech Dropshipping Store. All rights reserved.', 'text'],
      ['seo_title', 'Done-For-You Dropshipping Store Setup | Nexatech Dropshipping', 'text'],
      ['seo_description', 'We build, launch and hand over your dropshipping store in 7 to 14 days: products, suppliers, payments and design. You own 100%. Serving clients worldwide.', 'text'],
      ['og_image', '', 'text'],
      ['color_primary', '#0F183D', 'color'],
      ['color_primary_light', '#16224F', 'color'],
      ['color_accent', '#C8323E', 'color'],
      ['color_accent_2', '#0F183D', 'color'],
      ['color_bg', '#FFFFFF', 'color'],
      ['color_bg_alt', '#F4F6FB', 'color'],
      ['color_text', '#0F183D', 'color'],
      ['color_text_muted', 'rgba(15,24,61,.64)', 'color'],
      ['color_border', 'rgba(15,24,61,.14)', 'color'],
      ['color_success', '#148A5B', 'color'],
      ['font_family', "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif", 'text'],
      ['logo_text', 'NEXATECH', 'text'],
      ['logo_url', '', 'text'],
      ['favicon_url', '', 'text'],
      ['logo_position', 'logo_first', 'text'],
      ['brand_position', 'logo_first', 'text'],
      ['reduced_motion', 'false', 'boolean'],
      ['pricing_starter_name', 'Starter', 'text'],
      ['pricing_starter_price', '$149', 'text'],
      ['pricing_starter_features', '["1 Niche Store (Premium Theme)","10 Winning Products Researched","Supplier & Fulfillment Setup","Payment Gateway Integration","Basic Support (14 days)"]', 'json'],
      ['pricing_starter_whatsapp', 'Hi Nexatech! I want the {name} plan ({price}). How do we start?', 'text'],
      ['pricing_pro_name', 'Pro', 'text'],
      ['pricing_pro_price', '$375', 'text'],
      ['pricing_pro_features', '["Everything in Starter","70 Winning Products + Ad Angles","Custom Branding & Logo","Abandoned Cart Automation","Priority Support (30 days)"]', 'json'],
      ['pricing_pro_whatsapp', 'Hi Nexatech! I\'m interested in the {name} package ({price}). Let\'s talk!', 'text'],
      ['pricing_elite_name', 'Elite', 'text'],
      ['pricing_elite_price', '$570', 'text'],
      ['pricing_elite_features', '["Everything in Pro","250 Winning Products + Creatives","3 Custom Ad Creatives","1-on-1 Growth Call (60 min)","Extended Support (60 days)"]', 'json'],
      ['pricing_elite_whatsapp', 'Hi Nexatech! I want the {name} package ({price}). Ready to start!', 'text'],
      ['pricing_mentorship_whatsapp', 'Hi Nexatech! Tell me about the Mentorship (Results Before Payment) what\'s included and how does the pay-after-results model work?', 'text'],
      ['nav_link_themes', 'Themes', 'text'],
      ['themes_eyebrow', 'Theme Store', 'text'],
      ['themes_title', 'Premium Store Themes', 'text'],
      ['themes_subtitle', 'Ready-made, high-converting themes. Buy once, download instantly, own forever.', 'text'],
      ['themes_empty', 'No themes available yet - check back soon.', 'text'],
      ['theme_preview_label', 'Preview', 'text'],
      ['theme_buy_label', 'Buy Now', 'text'],
      ['theme_badge', 'Instant Download', 'text'],
      ['cryptomus_merchant_uuid', '852e8f5e-c366-4138-980e-17466ab6b693', 'text'],
      ['cryptomus_api_key', '', 'text'],
      ['cryptomus_testmode', 'true', 'boolean'],
      ['paystack_secret_key', '', 'text'],
      ['paystack_public_key', '', 'text'],
      ['paystack_testmode', 'true', 'boolean'],
      ['paystack_usd_ngn_rate', '1500', 'text'],
      ['flw_secret_key', '', 'text'],
      ['flw_public_key', '', 'text'],
      ['flw_enc_key', '', 'text'],
      ['flw_secret_hash', '', 'text'],
      ['flw_testmode', 'true', 'boolean'],
      ['fx_auto_enabled', 'true', 'boolean'],
      ['fx_currencies', '["USD","EUR","GBP","CAD","INR","NGN","GHS","KES","ZAR","UGX","TZS","RWF","ZMW","XOF","XAF","EGP","MWK","SLE","ETB","GNF","AUD","BRL","COP","MXN","PEN","SGD","AED","SAR","JPY"]', 'json'],
      ['owner_notify_email', 'nexatechdropshipping@gmail.com', 'text'],
      ['owner_whatsapp', '447411200927', 'text'],
      ['callmebot_api_key', '', 'text'],
      ['checkout_title', 'Secure Checkout', 'text'],
      ['checkout_subtitle', 'Complete your payment to get instant access.', 'text'],
      ['checkout_pay_label', 'Pay Now', 'text'],
      ['checkout_success_title', 'Payment Successful!', 'text'],
      ['checkout_pending_title', 'Waiting for Payment...', 'text'],
      ['webhook_url', '', 'text'],
      ['webhook_enabled', 'false', 'boolean'],
      ['webhook_chatbot_url', '', 'text'],
      ['webhook_chatbot_enabled', 'false', 'boolean'],
      ['webhook_form_url', '', 'text'],
      ['webhook_form_enabled', 'false', 'boolean'],
      ['gemini_api_key', '', 'text'],
      ['gemini_api_key_2', '', 'text'],
      ['gemini_api_key_3', '', 'text'],
      ['google_sheets_doc_id', '1PMhEO20uV0uKbOABzKKXCfMiwkPAKPQLBoE1dyRLQiI', 'text'],
      ['google_sheets_sheet_name', 'Sheet1', 'text'],
      ['ai_provider', 'gemini', 'text'],
      ['ai_api_key', '', 'text'],
      ['ai_base_url', '', 'text'],
      ['ai_model', '', 'text'],
      ['gemini_model', 'gemini-3.6-flash', 'text'],
      ['followup_enabled', 'true', 'boolean'],
      ['followup_instant_enabled', 'true', 'boolean'],
      ['followup_daily_enabled', 'true', 'boolean'],
      ['followup_max_days', '7', 'number'],
      ['followup_chat_idle_minutes', '10', 'number'],
      ['followup_from_name', 'Nexatech Dropshipping', 'text'],
      ['chatbot_system_prompt', '', 'text'],
      ['chatbot_temperature', '0.7', 'text'],
      ['chatbot_max_tokens', '600', 'number'],
      ['hero_image_url', 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=900', 'text'],
      ['nav_link_home', 'Home', 'text'],
      ['nav_link_portfolio', 'Work', 'text'],
      ['nav_link_proof', 'Proof', 'text'],
      ['nav_link_pricing', 'Pricing', 'text'],
      ['nav_link_faq', 'FAQ', 'text'],
      ['nav_link_blog', 'Journal', 'text'],
      ['nav_link_about', 'About', 'text'],
      ['nav_link_messages', 'Messages', 'text'],
      ['nav_whatsapp_label', 'WhatsApp', 'text'],
      ['nav_book_label', 'Get started', 'text'],
      ['footer_blog_label', 'Journal', 'text'],
      ['footer_themes_label', 'Themes', 'text'],
      ['footer_faq_label', 'FAQ', 'text'],
      ['footer_rss_label', 'RSS', 'text'],
      ['trust_1_bold', 'Done-for-you build.', 'text'],
      ['trust_1_text', '', 'text'],
      ['trust_2_bold', 'You own everything.', 'text'],
      ['trust_2_text', '', 'text'],
      ['trust_3_bold', 'Real support after handover.', 'text'],
      ['trust_3_text', '', 'text'],
      ['hero_visual_domain', 'nexatechds.com', 'text'],
      ['portfolio_eyebrow', 'Portfolio', 'text'],
      ['filter_all', 'All', 'text'],
      ['filter_fashion', 'Fashion', 'text'],
      ['filter_beauty', 'Beauty', 'text'],
      ['filter_gadgets', 'Tech Gadgets', 'text'],
      ['filter_fitness', 'Fitness', 'text'],
      ['filter_home', 'Home', 'text'],
      ['filter_eco', 'Eco Friendly', 'text'],
      ['portfolio_empty', 'No stores in this category yet - view All to see every store.', 'text'],
      ['whatwedo_eyebrow', 'What We Do', 'text'],
      ['whatwedo_title', 'What We Do at Nexatech Dropshipping', 'text'],
      ['whatwedo_subtitle', 'We help people start and run an online store through dropshipping, without needing any tech skills.', 'text'],
      ['whatwedo_items', JSON.stringify([
        { t: 'We build your store', d: 'A full online shop, set up and ready to sell.' },
        { t: 'We pick your products', d: "Researching what actually sells, so you're not guessing." },
        { t: 'We connect you with suppliers', d: 'The people who make and ship the products.' },
        { t: 'We set up the theme/design', d: 'Making the store look professional (theme cost depends on your budget).' },
        { t: 'We handle SEO', d: 'So your store can be found on Google.' },
        { t: 'We manage the day-to-day running', d: "You don't have to do the technical work." }
      ]), 'json'],
      ['whatwedo_note_title', 'Your part is simple', 'text'],
      ['whatwedo_note_text', 'Check in on how the store is doing, and work with us on marketing to bring in customers.', 'text'],
      ['whatwedo_logo_url', '', 'text'],
      ['whatwedo_cta', 'See Our Packages', 'text'],
      ['dropshipping_eyebrow', 'Founder Explains', 'text'],
      ['dropshipping_title', 'Dropshipping Explanation by Akinyemi Ifeoluwa', 'text'],
      ['dropshipping_subtitle', 'What dropshipping is, explained in simple English.', 'text'],
      ['dropshipping_step1', 'Someone buys something from your shop.', 'text'],
      ['dropshipping_step2', 'You send that order to another company (the supplier).', 'text'],
      ['dropshipping_step3', 'The supplier packs it and sends it straight to your customer.', 'text'],
      ['dropshipping_step4', 'You never see or touch the item yourself.', 'text'],
      ['dropshipping_job', "Your job is just to bring customers and sell. The supplier's job is to send the product.", 'text'],
      ['dropshipping_profit_title', 'How you make profit', 'text'],
      ['dropshipping_profit_text', "You don't pay for the product until a customer buys it, so you don't hold stock. Your main costs are your store, your marketing and your time, and results depend on your product, your marketing and your effort.", 'text'],
      ['dropshipping_profit_supplier', '$20', 'text'],
      ['dropshipping_profit_price', '$45', 'text'],
      ['dropshipping_profit_margin', '$25', 'text'],
      ['dropshipping_profit_note', 'This is before advertising and payment fees. Not every product or ad will be profitable.', 'text'],
      ['messages_promo_title', 'Talk to me directly.', 'text'],
      ['messages_promo_subtitle', 'Questions about products, payments, suppliers or the build? Send a private message and we will reply personally.', 'text'],
      ['messages_promo_cta', 'Start a private chat', 'text'],
      ['dropshipping_image_url', 'https://nexatechds.com/uploads/1788949090415-102669406.webp', 'text'],
      ['dropshipping_name', 'Akinyemi Ifeoluwa', 'text'],
      ['dropshipping_role', 'Founder, Nexatech Dropshipping', 'text'],
      ['dropshipping_cta', 'Start Your Own Store', 'text'],
      ['modal_view_case', 'View Case Study', 'text'],
      ['modal_cta', 'Start a Store Like This', 'text'],
      ['modal_fallback_desc', 'A dropshipping store built and set up for a client.', 'text'],
      ['proof_eyebrow', 'Proof', 'text'],
      ['proof_caption_fallback', 'Client proof', 'text'],
      ['experts_eyebrow', 'Team', 'text'],
      ['how_eyebrow', 'Process', 'text'],
      ['pricing_eyebrow', 'Pricing', 'text'],
      ['pricing_popular_badge', 'Most Popular', 'text'],
      ['pricing_cta_template', 'Choose {name}', 'text'],
      ['order_options_eyebrow', 'Order or Design', 'text'],
      ['order_options_title', 'Choose How You Want to Start', 'text'],
      ['order_options_subtitle', 'Order a done-for-you store or buy a ready-made theme and launch on your own.', 'text'],
      ['order_store_title', 'Done-For-You Store', 'text'],
      ['order_store_text', 'We build the store, research products, connect suppliers and payments, then hand over full ownership.', 'text'],
      ['order_store_price', 'From {price}', 'text'],
      ['order_store_cta', 'View Pricing & Order', 'text'],
      ['order_theme_title', 'Ready-Made Themes', 'text'],
      ['order_theme_text', 'Buy a conversion-focused theme for fashion, beauty or gadgets and download it instantly.', 'text'],
      ['order_theme_price', 'From $39', 'text'],
      ['order_theme_cta', 'Browse & Buy Themes', 'text'],
      ['mentorship_eyebrow', 'Mentorship', 'text'],
      ['mentorship_cta', 'Chat about Mentorship', 'text'],
      ['testimonials_eyebrow', 'Testimonials', 'text'],
      ['testi_fallback', 'Client testimonial', 'text'],
      ['testi_role_fallback', 'Client', 'text'],
      ['reviews_eyebrow', 'Customer Reviews', 'text'],
      ['reviews_empty', 'No customer reviews added yet.', 'text'],
      ['review_caption_fallback', 'Customer Review', 'text'],
      ['review_video_label', 'Video Review', 'text'],
      ['certs_eyebrow', 'Awards', 'text'],
      ['certs_empty', 'No certificates added yet.', 'text'],
      ['cert_caption_fallback', 'Certificate', 'text'],
      ['faq_eyebrow', 'FAQ', 'text'],
      ['cta_whatsapp_label', 'Chat on WhatsApp', 'text'],
      ['cta_book_label', 'Get started', 'text'],
      ['footer_tagline', 'We build, launch and hand over dropshipping stores. You own the store.', 'text'],
      ['footer_quick_links', 'Quick Links', 'text'],
      ['footer_contact', 'Contact', 'text'],
      ['footer_legal', 'Legal', 'text'],
      ['footer_built_note', 'No guaranteed sales - results depend on your product, marketing and effort.', 'text'],
      ['privacy_link_label', 'Privacy Policy', 'text'],
      ['terms_link_label', 'Terms of Service', 'text'],
      ['social_instagram_url', '', 'text'],
      ['social_x_url', '', 'text'],
      ['social_tiktok_url', '', 'text'],
      ['social_facebook_url', '', 'text'],
      ['social_youtube_url', '', 'text'],
      ['social_linkedin_url', '', 'text'],
      ['footer_message_link', 'Send us a message', 'text'],
      ['proof_empty', 'No client proof added yet.', 'text'],
      ['testimonials_empty', 'No client testimonials added yet.', 'text'],
      ['team_empty', 'No team profiles added yet.', 'text'],
      ['form_step_1', 'Step 1 of 3 Vision', 'text'],
      ['form_step_2', 'Step 2 of 3 Qualification', 'text'],
      ['form_step_3', 'Step 3 of 3 Contact & Delivery', 'text'],
      ['form_back', 'Back', 'text'],
      ['form_continue', 'Continue', 'text'],
      ['form_submit', 'Submit Application & Start Chat', 'text'],
      ['form_incomplete', 'Please fill the highlighted fields to continue →', 'text'],
      ['form_submitting', 'Submitting...', 'text'],
      ['form_required', 'Required', 'text'],
      ['form_email_invalid', 'Enter a valid email', 'text'],
      ['form_wa_invalid', 'Enter a valid WhatsApp number', 'text'],
      ['form_consent_required', 'Consent required', 'text'],
      ['form_consent_text', 'I agree to be contacted via WhatsApp/Email about my application. *', 'text'],
      ['form_success_email_note', 'We have sent details to {email} - please check your inbox (and spam folder).', 'text'],
      ['form_label_name', 'Full Name *', 'text'],
      ['form_ph_name', 'Ada Lovelace', 'text'],
      ['form_label_store', 'Desired Brand / Niche Name *', 'text'],
      ['form_ph_store', 'GlowLab', 'text'],
      ['form_label_niche', 'Preferred Niche *', 'text'],
      ['form_label_niche_other', 'Other niche tell us', 'text'],
      ['form_ph_niche_other', 'e.g. Eco-friendly baby products', 'text'],
      ['form_label_investment', 'Investment Range *', 'text'],
      ['form_label_status', 'Current Status *', 'text'],
      ['form_label_scammed', 'Previously lost money to a fake mentor/agency? *', 'text'],
      ['form_label_scam_details', 'What happened? (so we can help better)', 'text'],
      ['form_ph_scam_details', 'Briefly describe...', 'text'],
      ['form_label_whatsapp', 'WhatsApp number *', 'text'],
      ['form_ph_whatsapp', '812 345 6789', 'text'],
      ['form_label_email', 'Business Email *', 'text'],
      ['form_ph_email', 'you@example.com', 'text'],
      ['form_label_contact_time', 'Preferred contact time / timezone', 'text'],
      ['form_ph_contact_time', 'e.g. Evenings WAT', 'text'],
      ['form_label_source', 'How did you hear about us?', 'text'],
      ['form_label_traffic', 'Traffic-source plan', 'text'],
      ['chat_title', 'Nexatech Assistant', 'text'],
      ['chat_new', '+ New Chat', 'text'],
      ['chat_recent', 'Recent', 'text'],
      ['chat_whatsapp_btn', 'WhatsApp Us', 'text'],
      ['chat_no_recent', 'No recent chats yet - start a conversation first.', 'text'],
      ['chat_greeting', 'Hi {name}! I am the Nexatech assistant. Ask me about packages, timelines or how the build works, or tap a quick question below.', 'text'],
      ['chat_quick_1', 'What is included in Pro?', 'text'],
      ['chat_quick_2', 'How long to launch?', 'text'],
      ['chat_quick_3', 'Do I own the store?', 'text'],
      ['chat_placeholder', 'Type a message...', 'text'],
      ['chat_send', 'Send', 'text'],
      ['chat_gate_intro', 'Hi! Before we start, please tell us your name and email so we can follow up.', 'text'],
      ['chat_gate_name_label', 'YOUR NAME', 'text'],
      ['chat_gate_email_label', 'EMAIL', 'text'],
      ['chat_gate_start', 'Start Chat', 'text'],
      ['chat_gate_err_name', 'Please enter your name.', 'text'],
      ['chat_gate_err_email', 'Please enter a valid email.', 'text'],
      ['chat_chatting_as', 'Chatting as', 'text'],
      ['chat_switch', 'switch', 'text'],
      ['chat_offline', 'Not available right now - tap below to chat on WhatsApp.', 'text'],
      ['chat_wa_continue', 'Continue on WhatsApp', 'text'],
      ['privacy_title', 'Privacy Policy', 'text'],
      ['privacy_last_updated', 'September 3, 2026', 'text'],
      ['privacy_content', `<h2>Introduction</h2><p>At Nexatech Dropshipping Store, we respect your privacy and are committed to protecting your personal data. This policy explains how we collect, use, and safeguard your information.</p><h2>Information We Collect</h2><p>We collect information you provide via our application form (name, email, WhatsApp, niche preferences) and anonymous analytics (page views, click events) to improve our service.</p><h2>How We Use Your Information</h2><ul><li>To contact you about your store application via WhatsApp/Email</li><li>To personalize your experience</li><li>To improve our website and services</li><li>To comply with legal obligations</li></ul><h2>Data Sharing</h2><p>We never sell your data. We may share it with trusted automation tools (e.g., webhooks you configure) solely to fulfill your request.</p><h2>Your Rights</h2><p>You may request access, correction, or deletion of your personal data by emailing support@nexatechds.com.</p><h2>Contact</h2><p>Questions? Email <strong>support@nexatechds.com</strong> or WhatsApp <strong>+44 7411 200927</strong>.</p>`, 'html'],
      ['terms_title', 'Terms and Conditions', 'text'],
      ['terms_last_updated', 'September 3, 2026', 'text'],
      ['terms_content', `<h2>1. Services</h2><p>Nexatech builds, launches, and hands over done-for-you dropshipping stores. Timelines (7 to 14 days) are estimates and depend on client responsiveness.</p><h2>2. Ownership</h2><p>You own 100% of the store, domain, and assets upon handover. We build in your account.</p><h2>3. Payments & Refunds</h2><p>Package prices are in USD and may be paid in milestone installments shown at checkout and in your Client Workspace: Starter 50% deposit then 50% before launch; Pro 40% deposit, 30% when products and designs are approved, then 30% before launch; Elite 30% deposit, 25% when products are approved, 25% when designs are approved, then 20% before handover. Milestone amounts are fixed from your plan total at purchase. Build work continues while a scheduled milestone is unpaid, but launch and handover are completed only after the pre-launch or handover milestone is paid. Due to done-for-you labor, deposits and paid milestone work are non-refundable once that stage has started. We revise until handover criteria are met. Support windows: Starter 14 days, Pro 30 days, Elite 60 days. Nothing in these terms limits rights you have under applicable consumer law.</p><h2>4. Results Disclaimer</h2><p>We do not guarantee specific revenue or results. Success depends on your product, offer, traffic, pricing and execution.</p><h2>5. Client Responsibilities</h2><p>You are responsible for running traffic (ads), complying with platform policies, and providing timely feedback.</p><h2>6. Limitation of Liability</h2><p>Our liability is limited to the amount paid for services.</p><h2>7. Governing Law</h2><p>These terms are governed by applicable international commercial law.</p><p>Contact: support@nexatechds.com | +44 7411 200927</p>`, 'html']
  ];
  const count = await getCount('content');
  const forceReset = process.env.FORCE_DEFAULT_CONTENT === 'true' || process.env.RESET_CONTENT === 'true';
  // Keys that must NEVER be wiped by reseed - user wants API/Client/Secret/Sheet permanently saved until explicitly edited (same console creds reused for Campaigns/Gmail) + Brand logo
  const PROTECTED_KEYS = new Set([
    'google_client_id','google_client_secret','google_sheets_doc_id','google_sheets_sheet_name',
    'google_refresh_token','google_access_token','google_token_expiry','google_column_mapping',
    'gmail_connected_email','gmail_last_sync','gmail_sender_name',
    'gemini_api_key','gemini_api_key_2','gemini_api_key_3','gemini_model',
    'ai_provider','ai_api_key','ai_base_url','ai_model',
    'webhook_url','webhook_enabled','webhook_form_url','webhook_form_enabled','webhook_chatbot_url','webhook_chatbot_enabled',
    'logo_text','logo_url','favicon_url','logo_position','brand_position','og_image',
    'cryptomus_merchant_uuid','cryptomus_api_key','cryptomus_testmode',
    'paystack_secret_key','paystack_public_key','paystack_testmode','paystack_usd_ngn_rate',
    'flw_secret_key','flw_public_key','flw_enc_key','flw_secret_hash','flw_testmode',
    'fx_auto_enabled','fx_currencies','fx_rates_json','fx_updated_at',
    'owner_notify_email','owner_whatsapp','callmebot_api_key'
  ]);
  if (count === 0 || forceReset) {
    if (forceReset && count !== 0) {
      // Backup protected integration keys before wiping - they must persist permanently
      const preserved = {};
      for(const pk of PROTECTED_KEYS){
        try{ const row = await db.prepare('SELECT key,value,type FROM content WHERE key=?').get(pk); if(row && row.value && String(row.value).trim()!=='') preserved[pk]=row; }catch{}
      }
      try { await db.exec('DELETE FROM content'); } catch {}
      console.log('FORCE_DEFAULT_CONTENT enabled - reseeding content with defaults (protected keys backed up)');
      for (const r of defaults) {
        await db.prepare('INSERT INTO content (key,value,type) VALUES (?,?,?)').run(r[0], r[1], r[2]);
      }
      // Restore protected keys that had values
      for(const [k,row] of Object.entries(preserved)){
        try{ await db.prepare("INSERT INTO content (key,value,type) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, type=excluded.type").run(row.key, row.value, row.type); }catch{}
      }
      if(Object.keys(preserved).length) console.log(`Restored ${Object.keys(preserved).length} protected integration keys after reseed`);
    } else {
      for (const r of defaults) {
        await db.prepare('INSERT INTO content (key,value,type) VALUES (?,?,?)').run(r[0], r[1], r[2]);
      }
    }
    if (count === 0) console.log(`Seeded ${defaults.length} default content keys`);
  } else {
    // Ensure missing defaults are inserted (deploy-with-defaults: live DB may be partial)
    let inserted = 0;
    for (const [k,v,t] of defaults) {
      const ex = await db.prepare('SELECT key FROM content WHERE key=?').get(k);
      if (!ex) {
        await db.prepare('INSERT INTO content (key,value,type) VALUES (?,?,?)').run(k,v,t);
        inserted++;
      }
    }
    if (inserted) console.log(`Inserted ${inserted} missing default content keys (deploy-with-defaults)`);
  }
  // NOTE: no force-overwrite here on purpose. The insert-missing block above already adds
  // new default keys, but admin edits must SURVIVE restarts - overwriting every boot
  // would wipe all backend text edits (and all newly editable micro-copy) on redeploy.
  // Protected integration keys are additionally guarded in PROTECTED_KEYS.

  const secCount = await getCount('sections');
  const sectionsDef = [
      ['navbar', 1, 0, 0],
      ['hero', 1, 1, 1],
      ['portfolio', 1, 2, 1],
      ['dropshipping', 1, 3, 1],
      ['sales_proof', 1, 4, 1],
      ['whatwedo', 1, 5, 1],
      ['experts', 1, 6, 1],
      ['how_it_works', 1, 7, 1],
      ['pricing', 1, 8, 1],
      ['themes', 1, 9, 1],
      ['mentorship', 1, 10, 1],
      ['testimonials', 1, 11, 1],
      ['reviews', 1, 12, 1],
      ['certificates', 1, 13, 1],
      ['faq', 1, 14, 1],
      ['lead_form', 1, 15, 1],
      ['cta_band', 1, 16, 1],
      ['footer', 1, 17, 0]
  ];
  if (secCount === 0 || forceReset) {
    if (forceReset && secCount !== 0) { try { await db.exec('DELETE FROM sections'); } catch {} }
    for (const r of sectionsDef) await db.prepare('INSERT INTO sections (key,visible,display_order,animation_enabled) VALUES (?,?,?,?)').run(r[0], r[1], r[2], r[3]);
    if (forceReset) console.log('FORCE_DEFAULT_CONTENT: reseeded sections');
  } else {
    // ensure missing sections exist (deploy-with-defaults) and fix order
    let inserted = false;
    for (const [k,v,o,a] of sectionsDef) {
      const ex = await db.prepare('SELECT key FROM sections WHERE key=?').get(k);
      if (!ex) {
        await db.prepare('INSERT INTO sections (key,visible,display_order,animation_enabled) VALUES (?,?,?,?)').run(k,v,o,a);
        inserted = true;
      }
    }
    // Always ensure display_order matches def (fixes duplicate 11 after adding certificates)
    // Check current order vs def
    const rows = await db.prepare('SELECT key, display_order FROM sections').all();
    const map = Object.fromEntries(rows.map(r=>[r.key, r.display_order]));
    let mismatch = false;
    for (const [k,,o] of sectionsDef) {
      if (map[k] !== o) { mismatch = true; break; }
    }
    if (inserted || mismatch) {
      for (const [k,,o] of sectionsDef) {
        await db.prepare('UPDATE sections SET display_order=? WHERE key=?').run(o, k);
      }
      console.log('Reordered sections to include certificates / fix order');
    }
  }

  const adminCount = await getCount('admin_users');
  if (adminCount === 0) {
    const isProd = process.env.NODE_ENV === 'production';
    const initialPw = String(process.env.ADMIN_INITIAL_PASSWORD || '').trim();
    if (!initialPw && isProd) {
      throw new Error('ADMIN_INITIAL_PASSWORD is required to seed the first admin user in production.');
    }
    if (initialPw && initialPw.length < 12) {
      throw new Error('ADMIN_INITIAL_PASSWORD must be at least 12 characters.');
    }
    const seedPw = initialPw || crypto.randomBytes(18).toString('base64url');
    const hash = bcrypt.hashSync(seedPw, 12);
    await db.prepare('INSERT INTO admin_users (username,password_hash) VALUES (?,?)').run('admin', hash);
    if (!isProd) console.log('Seeded local admin user. Set ADMIN_INITIAL_PASSWORD to choose your own password.');
  }

  // Hero Image tab in Media Manager must never be empty: ensure a neutral placeholder
  // only when no media rows exist. Real client proof, portfolio and team data are never seeded.
  try{
    const mediaCount = await getCount('media');
    if(mediaCount === 0){
      await db.prepare('INSERT INTO media (type,category,url,caption,alt_text,tags,result_stat,case_study_text,display_order,published) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run('hero','Hero','https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=900','Default hero store mockup','Dropshipping store mockup','','','',0,1);
      console.log('Seeded neutral hero media row');
    }
  }catch(e){ console.error('hero seed error', e.message); }

  // Team, portfolio, proof, review screenshots and stats are intentionally NOT seeded.
  // Only the owner can add real, verifiable items through Admin or uploads.
  try{ await db.prepare('DELETE FROM stats_cache').run(); }catch{}

  // Email templates & campaigns seed (HubSpot-like CRM) - uses same Google console creds via Gmail
  try{
    const tmplCount = await getCount('email_templates');
    if(tmplCount===0){
      const tmplDefaults = [
        ['Welcome - New Lead','Welcome {{name}}! Your {{storeName}} journey starts','<div style="font-family:Inter,sans-serif;line-height:1.6;color:#0B1220"><p>Hi {{name}},</p><p>Thanks for applying for your <b>{{storeName}}</b> store in the <b>{{preferredNiche}}</b> niche. Our team at <b>Nexatech Dropshipping</b> will review your application and reach out on WhatsApp <b>{{whatsapp}}</b> within 24h.</p><p>While you wait, explore our portfolio and packages on the site.</p><p style="margin-top:16px">- <b>Ifeoluwa (Akinyemmi Ifeoluwa)</b><br>Nexatech Dropshipping<br><a href="https://wa.me/447411200927">WhatsApp</a> • support@nexatechds.com</p></div>','general'],
        ['Follow-up - 48h After Application','Quick check-in, {{name}}','<div style="font-family:Inter,sans-serif;line-height:1.6;color:#0B1220"><p>Hi {{name}},</p><p>Just checking in - did you get our WhatsApp message about your <b>{{storeName}}</b> project?</p><p>We have <b>{{investmentRange}}</b> options and can discuss whether a 7-14 day build fits your goals. Reply to this email or message us on WhatsApp with any questions.</p><p>- Nexatech Dropshipping</p></div>','followup'],
        ['Nurture - Why Nexatech Dropshipping','Why founders choose Nexatech Dropshipping, {{name}}','<div style="font-family:Inter,sans-serif;line-height:1.6;color:#0B1220"><p>Hi {{name}},</p><p>Here is what a done-for-you build with Nexatech includes:</p><ul><li>We build the store in <i>your</i> store account, and you own it</li><li>Product research and supplier setup for your chosen niche</li><li>A walkthrough and handover so you can run the store</li><li>A 30-day roadmap; marketing results are not guaranteed</li></ul><p>Reply if you have questions about scope, timelines or mentorship.</p><p>- Nexatech Dropshipping</p></div>','nurture'],
      ];
      for(const t of tmplDefaults) await db.prepare('INSERT INTO email_templates (name,subject,body_html,category) VALUES (?,?,?,?)').run(t[0],t[1],t[2],t[3]);
      console.log(`Seeded ${tmplDefaults.length} email templates`);
    }
  }catch(e){ console.error('templates seed error', e.message); }
  // Fix existing templates that still say Saheed - update to Ifeoluwa (owner request: name is Ifeoluwa not Saheed)
  try{ await db.prepare("UPDATE email_templates SET body_html = REPLACE(body_html, 'Saheed (Akinyemmi Ifeoluwa)', 'Ifeoluwa (Akinyemmi Ifeoluwa)') WHERE body_html LIKE '%Saheed%'").run(); }catch{}
  try{ await db.prepare("UPDATE email_templates SET body_html = REPLACE(body_html, 'Saheed', 'Ifeoluwa') WHERE body_html LIKE '%Saheed%'").run(); }catch{}
  try{
    await db.prepare("UPDATE content SET value='Nexatech Dropshipping' WHERE key='followup_from_name' AND value IN ('Nexatech','Nexatech Dropshipping Store')").run();
    await db.prepare("UPDATE content SET value='Nexatech Dropshipping' WHERE key='gmail_sender_name' AND value IN ('Nexatech','Nexatech Dropshipping Store')").run();
    await db.prepare("UPDATE campaigns SET from_name='Nexatech Dropshipping' WHERE name='Auto AI Follow-ups' AND from_name IN ('Nexatech','')").run();
    await db.prepare("UPDATE campaigns SET from_name='Nexatech Dropshipping' WHERE from_name IN ('Nexatech','Nexatech Dropshipping Store')").run();
    await db.prepare("UPDATE email_templates SET body_html = REPLACE(body_html, '- Nexatech</p>', '- Nexatech Dropshipping</p>') WHERE body_html LIKE '%- Nexatech</p>%'").run();
    await db.prepare("UPDATE email_templates SET body_html = REPLACE(body_html, 'Our team at <b>Nexatech</b>', 'Our team at <b>Nexatech Dropshipping</b>') WHERE body_html LIKE '%Our team at <b>Nexatech</b>%'").run();
    await db.prepare("UPDATE email_templates SET body_html = REPLACE(body_html, 'NEXATECH Dropshipping Store', 'Nexatech Dropshipping') WHERE body_html LIKE '%NEXATECH Dropshipping Store%'").run();
    await db.prepare("UPDATE email_templates SET name='Nurture - Why Nexatech Dropshipping', subject=REPLACE(subject,'Why founders choose Nexatech,','Why founders choose Nexatech Dropshipping,') WHERE name='Nurture - Why Nexatech'").run();
  }catch(e){ console.error('Email brand migration failed:', e.message); }

  // Migrations
  try {
    await db.prepare("UPDATE content SET value = REPLACE(value, '₦', '$') WHERE value LIKE '%₦%'").run();
    // pg doesn't support REPLACE in same way? but works
  } catch(e){}
  // Owner request: no em dashes anywhere - clean already-saved prose too.
  // Parameterized (never touches slugs/urls/names - prose columns only).
  try {
    const EMD = '\u2014';
    const likePat = '%' + EMD + '%';
    const jobs = [
      ['content', 'value'],
      ['email_templates', 'subject'], ['email_templates', 'body_html'], ['email_templates', 'body_text'],
      ['media', 'caption'], ['media', 'alt_text'], ['media', 'tags'], ['media', 'result_stat'], ['media', 'case_study_text'],
      ['team', 'role'], ['team', 'credibility_note'],
      ['themes', 'description']
    ];
    let cleaned = 0;
    for(const [tbl, col] of jobs){
      try{
        const r = await db.prepare(`UPDATE ${tbl} SET ${col} = REPLACE(${col}, ?, '-') WHERE ${col} LIKE ?`).run(EMD, likePat);
        cleaned += (r && r.changes) || 0;
      }catch{}
    }
    if(cleaned) console.log(`Migrated: removed em dashes from ${cleaned} saved row(s)`);
  } catch(e){ console.error('emdash migration error', e.message); }
  try {
    const ensure = async (key, val, type='text') => {
      const ex=await db.prepare('SELECT key FROM content WHERE key=?').get(key);
      if(!ex) await db.prepare('INSERT INTO content (key,value,type) VALUES (?,?,?)').run(key,val,type);
    };
    await ensure('webhook_chatbot_url','','text');
    await ensure('webhook_chatbot_enabled','false','boolean');
    await ensure('webhook_form_url','','text');
    await ensure('webhook_form_enabled','false','boolean');
    await ensure('gmail_connected_email','','text');
    await ensure('gmail_sender_name','','text');
    await ensure('gmail_last_sync','','text');
    await ensure('google_sheets_doc_id','1PMhEO20uV0uKbOABzKKXCfMiwkPAKPQLBoE1dyRLQiI','text');
    await ensure('google_sheets_sheet_name','Sheet1','text');
    // Adopt the default sheet when none was ever set (never overwrites a set value)
    try{
      const cur = (await db.prepare("SELECT value FROM content WHERE key='google_sheets_doc_id'").get())?.value;
      if(!String(cur || '').trim()){
        await db.prepare("UPDATE content SET value=? WHERE key='google_sheets_doc_id'").run('1PMhEO20uV0uKbOABzKKXCfMiwkPAKPQLBoE1dyRLQiI');
        console.log('Migrated: default Google Sheet adopted');
      }
    }catch{}
    await ensure('logo_position','logo_first','text');
    await ensure('brand_position','logo_first','text');
    await ensure('privacy_title','Privacy Policy','text');
    await ensure('privacy_last_updated','September 3, 2026','text');
    await ensure('privacy_content', `<h2>Introduction</h2><p>At Nexatech...</p>`, 'html');
    try {
      const page = fs.readFileSync(path.join(__dirname, 'public', 'privacy.html'), 'utf8');
      const startTag = '<div class="legal-content" id="p-content">';
      const start = page.indexOf(startTag);
      const end = start >= 0 ? page.indexOf('</div>', start + startTag.length) : -1;
      const html = start >= 0 && end > start ? page.slice(start + startTag.length, end).trim() : '';
      const privacyRow = await db.prepare("SELECT value FROM content WHERE key='privacy_content'").get();
      const currentPrivacy = String(privacyRow?.value || '');
      const isOldPrivacy = !currentPrivacy || currentPrivacy.length < 2000 || currentPrivacy.includes('At Nexatech Dropshipping Store, we respect');
      if (html && isOldPrivacy) {
        await db.prepare("UPDATE content SET value=?, type='html', updated_at=datetime('now') WHERE key='privacy_content'").run(html);
        await db.prepare("UPDATE content SET value='December 8, 2026', type='text', updated_at=datetime('now') WHERE key='privacy_last_updated'").run();
        console.log('Migrated privacy policy content');
      }
    } catch(e) { console.error('Privacy policy migration failed:', e.message); }
    await ensure('terms_title','Terms and Conditions','text');
    await ensure('terms_last_updated','September 3, 2026','text');
    await ensure('terms_content', `<h2>1. Services</h2><p>...</p>`, 'html');
    await ensure('reviews_title','Client Reviews and Video Testimonials','text');
    await ensure('reviews_subtitle','Review screenshots shared by clients, shown full screen.','text');
    await ensure('certificates_title','Certificates & Awards','text');
    await ensure('certificates_subtitle','Certificates and awards we hold.','text');
    await ensure('gemini_api_key','','text');
    await ensure('gemini_model','gemini-3.6-flash','text');
    await ensure('followup_enabled','true','boolean');
    await ensure('followup_instant_enabled','true','boolean');
    await ensure('followup_daily_enabled','true','boolean');
    await ensure('followup_max_days','7','number');
    await ensure('followup_chat_idle_minutes','10','number');
    await ensure('followup_from_name','Nexatech Dropshipping','text');
    // CTA migration: booking buttons now open the private chat instead of Calendly.
    // Conditional updates only touch untouched defaults, so custom wording is kept.
    try{
      const ctas = [
        ['nav_book_label', 'Book a Call', 'Start a Chat'],
        ['cta_book_label', 'Book a Free Call', 'Start a Chat'],
        ['form_submit', 'Submit Application & Book Strategy Call', 'Submit Application & Start Chat'],
        ['lead_form_subtitle', 'Tell us about your goals so we can prepare the right plan before your call.', 'Tell us about your goals so we can prepare the right plan before we chat.']
      ];
      for(const [key, from, to] of ctas){
        const r = await db.prepare('UPDATE content SET value=? WHERE key=? AND value=?').run(to, key, from);
        if(r && r.changes) console.log('Migrated CTA copy: ' + key);
      }
      const hb = await db.prepare("UPDATE content SET value=? WHERE key='hero_cta_primary' AND value LIKE 'Book a Free Strategy Call%'").run('Talk to Us Directly');
      if(hb && hb.changes) console.log('Migrated CTA copy: hero_cta_primary');
      await db.prepare("UPDATE content SET value='' WHERE key='calendly_url' AND value LIKE '%calendly.%'").run();
      await db.prepare("UPDATE content SET value=REPLACE(value,'To personalize your strategy call','To personalize your experience') WHERE key='privacy_content' AND value LIKE '%To personalize your strategy call%'").run();
    }catch(e){ console.error('CTA migration failed:', e.message); }
    // Editorial redesign migration: update only untouched legacy defaults.
    // Custom admin copy and uploaded brand assets are preserved.
    try{
      const skin = [
        ['hero_badge', 'Only {remaining} build slots left this month', ''],
        ['hero_subtitle', 'We handle product research, supplier setup, store design & payment integration. You own everything. We launch in 7 to 14 days with proven winning products.', 'We source, list and ship winning products so you can focus on growing the store.'],
        ['hero_cta_primary', 'Talk to Us Directly', 'Start selling'],
        ['hero_cta_secondary', 'Chat on WhatsApp', 'See how it works'],
        ['trust_1_bold', '7 to 14 Day', 'Fast shipping.'],
        ['trust_1_text', 'Delivery', ''],
        ['trust_2_bold', '100%', 'Vetted suppliers.'],
        ['trust_2_text', 'Ownership', ''],
        ['trust_3_bold', 'Real Sales', 'Real support.'],
        ['trust_3_text', 'Proof', ''],
        ['nav_link_portfolio', 'Portfolio', 'Work'],
        ['nav_link_blog', 'Blog', 'Journal'],
        ['footer_blog_label', 'Blog', 'Journal'],
        ['nav_whatsapp_label', 'WhatsApp Us', 'WhatsApp'],
        ['color_primary', '#0B1220', '#14130F'],
        ['color_primary_light', '#132238', '#2C2922'],
        ['color_accent', '#00D1FF', '#1F4FD8'],
        ['color_accent_2', '#7C3AED', '#14130F'],
        ['color_bg', '#FFFFFF', '#F4EFE6'],
        ['color_bg_alt', '#F8FAFC', '#EDE6DA'],
        ['color_text', '#0B1220', '#14130F'],
        ['color_text_muted', '#64748B', 'rgba(20,19,15,.64)'],
        ['color_border', '#E2E8F0', 'rgba(20,19,15,.16)'],
        ['color_success', '#10B981', '#2E6A4E'],
        ['font_family', 'Inter, system-ui, -apple-system, sans-serif', "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif"]
      ];
      let changed = 0;
      for(const [key, from, to] of skin){
        const r = await db.prepare('UPDATE content SET value=? WHERE key=? AND value=?').run(to, key, from);
        if(r && r.changes) changed += r.changes;
      }
      const heroTitle = '<span class="hero-line"><span>Products that sell,</span></span><span class="hero-line"><span><em>delivered without the inventory.</em></span></span>';
      for(const from of ['Your Profitable Dropshipping Store Built, Launched & Ready to Sell', 'Done-For-You Dropshipping Store Built, Launched & Ready to Sell']){
        const r = await db.prepare('UPDATE content SET value=? WHERE key=? AND value=?').run(heroTitle, 'hero_title', from);
        if(r && r.changes) changed += r.changes;
      }
      if(changed) console.log('Migrated editorial defaults: ' + changed + ' content rows');
    }catch(e){ console.error('Editorial migration failed:', e.message); }
    // Final navy/logo-red palette migration: convert untouched legacy and editorial defaults.
    // Custom Admin colors are preserved because each update matches an exact old default.
    try{
      const palette = [
        ['color_primary', '#0B1220', '#0F183D'],
        ['color_primary', '#14130F', '#0F183D'],
        ['color_primary_light', '#132238', '#16224F'],
        ['color_primary_light', '#2C2922', '#16224F'],
        ['color_accent', '#00D1FF', '#C8323E'],
        ['color_accent', '#1F4FD8', '#C8323E'],
        ['color_accent', '#FF3D8B', '#C8323E'],
        ['color_accent_2', '#7C3AED', '#0F183D'],
        ['color_accent_2', '#14130F', '#0F183D'],
        ['color_bg', '#F4EFE6', '#FFFFFF'],
        ['color_bg_alt', '#EDE6DA', '#F4F6FB'],
        ['color_bg_alt', '#F8FAFC', '#F4F6FB'],
        ['color_text', '#0B1220', '#0F183D'],
        ['color_text', '#14130F', '#0F183D'],
        ['color_text_muted', '#64748B', 'rgba(15,24,61,.64)'],
        ['color_text_muted', 'rgba(20,19,15,.64)', 'rgba(15,24,61,.64)'],
        ['color_border', '#E2E8F0', 'rgba(15,24,61,.14)'],
        ['color_border', 'rgba(20,19,15,.16)', 'rgba(15,24,61,.14)'],
        ['color_success', '#10B981', '#148A5B'],
        ['color_success', '#2E6A4E', '#148A5B']
      ];
      let changed = 0;
      for(const [key, from, to] of palette){
        const r = await db.prepare('UPDATE content SET value=? WHERE key=? AND value=?').run(to, key, from);
        if(r && r.changes) changed += r.changes;
      }
      if(changed) console.log('Migrated navy/logo-red palette: ' + changed + ' content rows');
    }catch(e){ console.error('Palette migration failed:', e.message); }
    // upgrade retired models to gemini-3.6-flash (2.5-flash no longer served to new projects)
    try{ const gm = (await db.prepare('SELECT value FROM content WHERE key=?').get('gemini_model'))?.value; if(gm && (gm.includes('1.5') || gm.trim() === 'gemini-2.5-flash')) await db.prepare("UPDATE content SET value='gemini-3.6-flash' WHERE key='gemini_model'").run(); }catch{}
    // upgrade retired Groq model id (llama-3.3-70b-versatile shut down 08/16/26) to official replacement
    try{ const am = (await db.prepare('SELECT value FROM content WHERE key=?').get('ai_model'))?.value; if(am && am.trim() === 'llama-3.3-70b-versatile') await db.prepare("UPDATE content SET value='openai/gpt-oss-20b' WHERE key='ai_model'").run(); }catch{}
    // Gemini-only: provider switcher removed per owner request - always use Gemini rotation
    try{ await db.prepare("INSERT INTO content (key,value,type) VALUES ('ai_provider','gemini','text') ON CONFLICT(key) DO UPDATE SET value='gemini'").run(); }catch{}
    // contact migration: adopt the new owner WhatsApp number when the field
    // still holds a previous default (old US number or legacy NG number).
    // An explicitly saved custom value is left untouched.
    const waOld = (await db.prepare('SELECT value FROM content WHERE key=?').get('whatsapp_number'))?.value;
    if(waOld && (waOld.replace(/\D/g, '') === '19283825389' || waOld.includes('234'))) {
      await db.prepare("UPDATE content SET value=? WHERE key='whatsapp_number'").run('447411200927');
      await db.prepare("UPDATE content SET value=? WHERE key='whatsapp_link'").run('https://wa.me/447411200927');
    }
    try{
      const owOld = (await db.prepare("SELECT value FROM content WHERE key='owner_whatsapp'").get())?.value;
      if(owOld && (owOld.replace(/\D/g, '') === '19283825389' || owOld.includes('234'))){
        await db.prepare("UPDATE content SET value=? WHERE key='owner_whatsapp'").run('447411200927');
      }
    }catch{}
    const emailOld = (await db.prepare('SELECT value FROM content WHERE key=?').get('footer_email'))?.value;
    if(emailOld && emailOld.includes('hello@')) {
      await db.prepare("UPDATE content SET value=? WHERE key='footer_email'").run('support@nexatechds.com');
    }
    try{
      const homepageMarker = await db.prepare("SELECT value FROM content WHERE key='homepage_refresh_2026'").get();
      if(!homepageMarker){
        const updates = [
          ['hero_title', '<span class="hero-line"><span>Products that sell,</span></span><span class="hero-line"><span><em>delivered without the inventory.</em></span></span>', '<span class="hero-line"><span>We build your dropshipping store in 7 to 14 days.</span></span><span class="hero-line"><span><em>You own 100%.</em></span></span>'],
          ['hero_subtitle', 'We source, list and ship winning products so you can focus on growing the store.', 'Products, suppliers, payments and design, all set up and handed over to you. No hype, no guaranteed-sales promises, just a store built properly.'],
          ['hero_cta_primary', 'Start selling', 'See pricing'],
          ['hero_cta_secondary', 'See how it works', 'Chat with us'],
          ['trust_1_bold', 'Fast shipping.', 'Done-for-you build.'],
          ['trust_2_bold', 'Vetted suppliers.', 'You own everything.'],
          ['trust_3_bold', 'Real support.', 'Real support after handover.'],
          ['trust_1_text', 'Delivery', ''],
          ['trust_2_text', 'Ownership', ''],
          ['trust_3_text', 'Proof', ''],
          ['dropshipping_subtitle', 'What dropshipping really is - in simple English, no big grammar.', 'What dropshipping is, explained in simple English.'],
          ['dropshipping_subtitle', 'What dropshipping really is - in simple English — no big grammar.', 'What dropshipping is, explained in simple English.'],
          ['dropshipping_profit_text', "You find a product that costs, say, $100 from the supplier. You sell it in your shop for $250. The supplier gets their $100, you keep the $150 difference. That's your profit. You don't pay for the product until someone actually buys it - so there's no risk of buying things that won't sell.", "You don't pay for the product until a customer buys it, so you don't hold stock. Your main costs are your store, your marketing and your time, and results depend on your product, your marketing and your effort."],
          ['dropshipping_profit_text', "You find a product that costs, say, $100 from the supplier. You sell it in your shop for $250. The supplier gets their $100, you keep the $150 difference. That's your profit. You don't pay for the product until someone actually buys it — so there's no risk of buying things that won't sell.", "You don't pay for the product until a customer buys it, so you don't hold stock. Your main costs are your store, your marketing and your time, and results depend on your product, your marketing and your effort."],
          ['reviews_empty', 'No reviews uploaded yet add them in Admin - Media Manager - Review Screenshots.', 'Customer reviews are on their way.'],
          ['certs_empty', 'No certificates uploaded yet - add them in Admin - Media Manager - Certificates & Awards.', 'Certificates and awards are on their way.'],
          ['portfolio_empty', 'No stores in this category yet check back soon or view All.', 'No stores in this category yet - check back soon or view All.']
        ];
        for(const [key, from, to] of updates){
          await db.prepare('UPDATE content SET value=? WHERE key=? AND value=?').run(to, key, from);
        }
        for(const legacyEmail of ['saheednexatech@gmail.com','hello@nexatechds.com']){
          await db.prepare('UPDATE content SET value=? WHERE key=? AND value=?').run('support@nexatechds.com', 'footer_email', legacyEmail);
        }
        await db.prepare("INSERT INTO content (key,value,type) VALUES ('homepage_refresh_2026','1','text') ON CONFLICT(key) DO NOTHING").run();
      }
    }catch(e){ console.error('Homepage refresh migration failed:', e.message); }
    const phoneOld = (await db.prepare('SELECT value FROM content WHERE key=?').get('footer_phone'))?.value;
    if(phoneOld && (phoneOld.includes('234 812') || phoneOld.includes('928 382'))) {
      await db.prepare("UPDATE content SET value=? WHERE key='footer_phone'").run('+44 7411 200927');
    }
    // One-time contact cleanup: the owner number must be consistent in editable copy too.
    try{
      const phoneMarker = await db.prepare("SELECT value FROM content WHERE key='phone_44_migrated'").get();
      if(!phoneMarker){
        const replacements = [
          ['+1 928 382 5389', '+44 7411 200927'],
          ['+1 (928) 382-5389', '+44 7411 200927'],
          ['1 928 382 5389', '+44 7411 200927'],
          ['+19283825389', '+447411200927'],
          ['19283825389', '447411200927']
        ];
        let changed = 0;
        for(const [from, to] of replacements){
          const pattern = '%' + from + '%';
          const contentRun = await db.prepare('UPDATE content SET value=REPLACE(value,?,?) WHERE value LIKE ?').run(from, to, pattern);
          if(contentRun && contentRun.changes) changed += contentRun.changes;
          const pageRun = await db.prepare('UPDATE page_overrides SET content=REPLACE(content,?,?) WHERE content LIKE ?').run(from, to, pattern);
          if(pageRun && pageRun.changes) changed += pageRun.changes;
        }
        await db.prepare("INSERT INTO content (key,value,type) VALUES ('phone_44_migrated','1','text') ON CONFLICT(key) DO NOTHING").run();
        if(changed) console.log('Migrated owner phone number: ' + changed + ' content rows');
      }
    }catch(e){ console.error('Phone migration failed:', e.message); }
    // SEO + messaging migration (2026): align stored copy with the keyword-focused static pages.
    try{
      const seoMarker = await db.prepare("SELECT value FROM content WHERE key='seo_2026_migrated'").get();
      const seoForce = !seoMarker;
      const seoUpdate = async (key, oldVal, newVal) => {
        const row = await db.prepare('SELECT value FROM content WHERE key=?').get(key);
        if(!row) return;
        const cur = String(row.value == null ? '' : row.value);
        if(seoForce || (oldVal === null ? cur.trim() === '' : cur === oldVal)){
          await db.prepare('UPDATE content SET value=? WHERE key=?').run(newVal, key);
        }
      };
      await seoUpdate('seo_title', 'Nexatech Dropshipping Store Done For You High Converting Stores', 'Done-For-You Dropshipping Store Setup | Nexatech');
      await seoUpdate('seo_description', 'We build, launch and hand over fully-configured dropshipping stores with winning products and automated fulfillment. You own 100%.', 'We build, launch and hand over your dropshipping store in 7 to 14 days: products, suppliers, payments and design. You own 100%. Serving clients worldwide.');
      await seoUpdate('seo_description', 'We build, launch and hand over your dropshipping store in 7 to 14 days: products, suppliers, payments and design. You own 100%. Based in Lagos, serving worldwide.', 'We build, launch and hand over your dropshipping store in 7 to 14 days: products, suppliers, payments and design. You own 100%. Serving clients worldwide.');
      await seoUpdate('footer_copyright', 'c Nexatech Dropshipping Store. All rights reserved.', 'Nexatech Dropshipping Store. All rights reserved.');
      await seoUpdate('footer_copyright', '© Nexatech Dropshipping Store. All rights reserved.', 'Nexatech Dropshipping Store. All rights reserved.');
      try{
        await db.prepare("UPDATE media SET caption = REPLACE(REPLACE(caption, ', Lagos', ''), ', Abuja', '') WHERE type='testimonials' AND (caption LIKE '%, Lagos%' OR caption LIKE '%, Abuja%')").run();
      }catch{}
      await seoUpdate('og_image', null, 'https://nexatechds.com/og-image.png');
      await seoUpdate('hero_title', 'Your Profitable Dropshipping Store Built, Launched & Ready to Sell', '<span class="hero-line"><span>Products that sell,</span></span><span class="hero-line"><span><em>delivered without the inventory.</em></span></span>');
      await seoUpdate('portfolio_eyebrow', 'Portfolio', 'Dropshipping Store Portfolio');
      await seoUpdate('portfolio_title', 'Store Portfolio', 'Dropshipping Store Portfolio: Stores We Built');
      await seoUpdate('portfolio_subtitle', "Real stores we've built explore by niche, see the numbers.", 'Real dropshipping stores we have built - explore by niche and see the numbers.');
      await seoUpdate('dropshipping_eyebrow', 'Founder Explains', 'What Is Dropshipping?');
      await seoUpdate('dropshipping_title', 'Dropshipping Explanation by Akinyemi Ifeoluwa', 'What Is Dropshipping? A Simple Explanation');
      await seoUpdate('dropshipping_subtitle', 'What dropshipping really is - in simple English, no big grammar.', 'What dropshipping really is, in simple English - no big grammar.');
      await seoUpdate('whatwedo_eyebrow', 'What We Do', 'What We Do For You');
      await seoUpdate('whatwedo_title', 'What We Do at NexaTech', 'What We Do For You');
      await seoUpdate('whatwedo_subtitle', 'We help people start and run an online store through dropshipping, without needing any tech skills.', 'We build and launch your dropshipping store, connect suppliers and payments, and hand over full ownership.');
      await seoUpdate('proof_eyebrow', 'Proof', 'Client Reviews and Proof');
      await seoUpdate('sales_proof_title', 'Revenue Wall Real Results', 'Client Reviews and Proof: Real Results');
      await seoUpdate('sales_proof_subtitle', 'Dashboard screenshots & payout proofs from stores we launched.', 'Dashboard screenshots and payout proofs from stores we launched.');
      await seoUpdate('experts_eyebrow', 'Team', 'Meet the Team');
      await seoUpdate('experts_title', 'Meet the Experts', 'Meet the Team');
      await seoUpdate('experts_subtitle', 'The team that engineers your storefront.', 'The people who research, build and launch your store.');
      await seoUpdate('how_eyebrow', 'Process', 'How Our 4-Step Store Launch Works');
      await seoUpdate('how_it_works_title', 'How It Works 4 Step Launch Engine', 'How Our 4-Step Store Launch Works');
      await seoUpdate('testimonials_eyebrow', 'Testimonials', 'Client Testimonials');
      await seoUpdate('testimonials_title', 'What Clients Say', 'Client Testimonials');
      await seoUpdate('reviews_title', 'Proof You Can See Reviews & Video Testimonials', 'Client Reviews and Video Testimonials: Proof You Can See');
      await seoUpdate('reviews_subtitle', 'Real WhatsApp, Trustpilot and video review screenshots Click any to view full screen.', 'Real WhatsApp, Trustpilot and video review screenshots - click any to view full screen.');
      await seoUpdate('faq_eyebrow', 'FAQ', 'Dropshipping Store Setup FAQ');
      await seoUpdate('pricing_title', 'Packages', 'Dropshipping Store Setup Pricing');
      await seoUpdate('pricing_subtitle', 'Choose your launch tier. Every plan: you own the store 100%.', 'Compare the Starter, Pro and Elite packages. Every plan includes a done-for-you build and 100% ownership.');
      await seoUpdate('chip_1_title', 'New Sale $450', 'Payments Connected');
      await seoUpdate('chip_1_sub', 'Elegance Mode - just now', 'Local and international');
      await seoUpdate('chip_2_title', 'Order #1029 Shipped', 'Suppliers Connected');
      await seoUpdate('chip_2_sub', 'GlowLab - 2m ago', 'Vetted and tested');
      await seoUpdate('chip_3_title', '3.2% Conversion Rate', 'Full Ownership');
      await seoUpdate('chip_3_sub', 'TechNest - today', 'You own 100%');
      if(seoForce){
        await db.prepare("INSERT INTO content (key,value,type) VALUES ('seo_2026_migrated','1','text') ON CONFLICT(key) DO UPDATE SET value='1'").run();
      }
    }catch(e){ console.error('SEO migration failed:', e.message); }
    // Fix legacy "7 14" -> "7 to 14" in hero / faq / terms
    try { await db.prepare("UPDATE content SET value = REPLACE(value, '7 14 days', '7 to 14 days') WHERE value LIKE '%7 14 days%'").run(); } catch {}
    try { await db.prepare("UPDATE content SET value = REPLACE(value, '7 14 Day', '7 to 14 Day') WHERE value LIKE '%7 14 Day%'").run(); } catch {}
    try { await db.prepare("UPDATE content SET value = REPLACE(value, '(7 14 days)', '(7 to 14 days)') WHERE value LIKE '%(7 14 days)%'").run(); } catch {}
    // Logo order migration: logo must be before brand name -> (logo) NEXATECH
    try{ await db.prepare("UPDATE content SET value='logo_first' WHERE key IN ('logo_position','brand_position') AND value='brand_first'").run(); }catch{}
    const hasReviews = await db.prepare('SELECT key FROM sections WHERE key=?').get('reviews');
    if(!hasReviews){
      // get max order
      const maxRow = await db.prepare('SELECT MAX(display_order) as m FROM sections').get();
      const max = parseInt(maxRow?.m ?? 14,10);
      await db.prepare('INSERT INTO sections (key,visible,display_order,animation_enabled) VALUES (?,?,?,?)').run('reviews',1,10,1);
      // shift others
      await db.prepare("UPDATE sections SET display_order = display_order + 1 WHERE key IN ('faq','lead_form','cta_band','footer')").run();
    }
    const hasCerts = await db.prepare('SELECT key FROM sections WHERE key=?').get('certificates');
    if(!hasCerts){
      await db.prepare('INSERT INTO sections (key,visible,display_order,animation_enabled) VALUES (?,?,?,?)').run('certificates',1,11,1);
      // shift faq, lead_form, cta_band, footer by +1
      await db.prepare("UPDATE sections SET display_order = display_order + 1 WHERE key IN ('faq','lead_form','cta_band','footer')").run();
    }
    // What We Do at NexaTech (right after Revenue Wall / sales_proof)
    const hasWwd = await db.prepare('SELECT key FROM sections WHERE key=?').get('whatwedo');
    if(!hasWwd){
      await db.prepare("UPDATE sections SET display_order = display_order + 1 WHERE key IN ('experts','how_it_works','pricing','themes','mentorship','testimonials','reviews','certificates','faq','lead_form','cta_band','footer')").run();
      await db.prepare('INSERT INTO sections (key,visible,display_order,animation_enabled) VALUES (?,?,?,?)').run('whatwedo',1,6,1);
      console.log('Migrated: added whatwedo section at order 6');
    }
    // Founder dropshipping explainer (right after portfolio)
    const hasDs = await db.prepare('SELECT key FROM sections WHERE key=?').get('dropshipping');
    if(!hasDs){
      await db.prepare("UPDATE sections SET display_order = display_order + 1 WHERE key IN ('sales_proof','experts','how_it_works','pricing','themes','mentorship','testimonials','reviews','certificates','faq','lead_form','cta_band','footer')").run();
      await db.prepare('INSERT INTO sections (key,visible,display_order,animation_enabled) VALUES (?,?,?,?)').run('dropshipping',1,4,1);
      console.log('Migrated: added dropshipping section at order 4');
    }
    // Themes marketplace section (between pricing and mentorship)
    const hasThemes = await db.prepare('SELECT key FROM sections WHERE key=?').get('themes');
    if(!hasThemes){
      await db.prepare("UPDATE sections SET display_order = display_order + 1 WHERE key IN ('mentorship','testimonials','reviews','certificates','faq','lead_form','cta_band','footer')").run();
      await db.prepare('INSERT INTO sections (key,visible,display_order,animation_enabled) VALUES (?,?,?,?)').run('themes',1,8,1);
      console.log('Migrated: added themes section at order 8');
    }
    await ensure('paystack_secret_key','','text');
    await ensure('paystack_public_key','','text');
    await ensure('paystack_testmode','true','boolean');
    await ensure('paystack_usd_ngn_rate','1500','text');
    await ensure('flw_secret_key','','text');
    await ensure('flw_public_key','','text');
    await ensure('flw_enc_key','','text');
    await ensure('flw_secret_hash','','text');
    await ensure('flw_testmode','true','boolean');
    await ensure('fx_auto_enabled','true','boolean');
    await ensure('fx_currencies','["USD","EUR","GBP","CAD","INR","NGN","GHS","KES","ZAR","UGX","TZS","RWF","ZMW","XOF","XAF","EGP","MWK","SLE","ETB","GNF","AUD","BRL","COP","MXN","PEN","SGD","AED","SAR","JPY"]','json');
    // Merge newly-supported currencies into existing allowlists. Anything the
    // admin deliberately removed stays removed; retired SLL becomes SLE.
    try{
      const row = await db.prepare("SELECT value FROM content WHERE key='fx_currencies'").get();
      let list = [];
      try{ list = JSON.parse(row?.value || '[]'); }catch{ list = []; }
      if(!Array.isArray(list)) list = [];
      const OLD17 = ["USD","NGN","EUR","GBP","GHS","KES","ZAR","UGX","TZS","RWF","XAF","XOF","MWK","EGP","SLL","ZMW","CAD"];
      const NEW_CODES = ["INR","ETB","GNF","AUD","BRL","COP","MXN","PEN","SGD","AED","SAR","JPY"];
      const have = new Set(list.map(c => String(c).toUpperCase()));
      let changed = false;
      if(have.has('SLL') && !have.has('SLE')){
        list = list.map(c => String(c).toUpperCase() === 'SLL' ? 'SLE' : String(c).toUpperCase());
        list.forEach(c => have.add(String(c).toUpperCase()));
        changed = true;
      }
      for(const c of NEW_CODES){ if(!OLD17.includes(c) && ![...have].includes(c)){ list.push(c); have.add(c); changed = true; } }
      if(changed) await db.prepare("UPDATE content SET value=? WHERE key='fx_currencies'").run(JSON.stringify(list));
    }catch(e){ console.error('fx currency merge failed', e.message); }
    // WhatsApp plan templates: convert exact old hardcoded-price seeds to live
    // {name}/{price} placeholders (custom admin wording is never touched)
    try{
      const waSeeds = [
        ['pricing_starter_whatsapp', 'Hi Nexatech! I want the Starter package ($149) 1 niche store, 5 winning products, supplier setup, payment integration, 14-day support. How do we start?', 'Hi Nexatech! I want the {name} plan ({price}). How do we start?'],
        ['pricing_pro_whatsapp', 'Hi Nexatech! I\'m interested in the Pro package ($299) 10 winning products, custom branding, cart automation, 30-day priority support. Let\'s talk!', 'Hi Nexatech! I\'m interested in the {name} package ({price}). Let\'s talk!'],
        ['pricing_elite_whatsapp', 'Hi Nexatech! I want the Elite package ($599) everything in Pro plus 20 products, ad creatives, growth call, 60-day support. Ready to start!', 'Hi Nexatech! I want the {name} package ({price}). Ready to start!']
      ];
      for(const [k, oldText, newText] of waSeeds){
        const row = await db.prepare('SELECT value FROM content WHERE key=?').get(k);
        if(row && String(row.value || '') === oldText){
          await db.prepare("UPDATE content SET value=?, updated_at=datetime('now') WHERE key=?").run(newText, k);
          console.log('Migrated: live price placeholders for ' + k);
        }
      }
    }catch(e){ console.error('whatsapp template migration error', e.message); }
    await ensure('owner_notify_email','nexatechdropshipping@gmail.com','text');
    // Adopt the new Gmail when the field is still empty or holds the previous default
    try{
      const cur = (await db.prepare("SELECT value FROM content WHERE key='owner_notify_email'").get())?.value;
      if(!String(cur || '').trim() || String(cur).trim() === 'support@nexatechds.com'){
        await db.prepare("UPDATE content SET value=? WHERE key='owner_notify_email'").run('nexatechdropshipping@gmail.com');
        console.log('Migrated: owner notify email -> nexatechdropshipping@gmail.com');
      }
    }catch{}
    await ensure('owner_whatsapp','447411200927','text');
    await ensure('callmebot_api_key','','text');
    await ensure('cryptomus_merchant_uuid','852e8f5e-c366-4138-980e-17466ab6b693','text');
    // Adopt the default merchant ID when the field is still empty (or still
    // holds the account User ID instead of a merchant UUID). Any other
    // explicitly saved value is left untouched.
    try{
      const cur = (await db.prepare("SELECT value FROM content WHERE key='cryptomus_merchant_uuid'").get())?.value;
      if(!String(cur || '').trim() || String(cur).trim() === '247d5692-5b22-45fb-a77a-4fa6bf8461e8'){
        await db.prepare("UPDATE content SET value=? WHERE key='cryptomus_merchant_uuid'").run('852e8f5e-c366-4138-980e-17466ab6b693');
        console.log('Migrated: default Cryptomus merchant UUID applied');
      }
    }catch{}
    await ensure('cryptomus_api_key','','text');
    await ensure('cryptomus_testmode','true','boolean');
    // One-time brand cleanup for editable content saved before the brand name
    // was standardized to "Nexatech Dropshipping". Exact old defaults only.
    try{
      const brandMarker = await db.prepare("SELECT value FROM content WHERE key='brand_standardization_v1'").get();
      if(!brandMarker){
        const brandUpdates = [
          ['site_name', 'Nexatech Dropshipping Store', 'Nexatech Dropshipping'],
          ['seo_title', 'Nexatech Dropshipping Store Done For You High Converting Stores', 'Done-For-You Dropshipping Store Setup | Nexatech Dropshipping'],
          ['seo_title', 'Done-For-You Dropshipping Store Setup | Nexatech', 'Done-For-You Dropshipping Store Setup | Nexatech Dropshipping'],
          ['hero_visual_domain', 'nexatech.store', 'nexatechds.com'],
          ['whatwedo_title', 'What We Do at NexaTech', 'What We Do at Nexatech Dropshipping'],
          ['whatwedo_title', 'What We Do For You', 'What We Do at Nexatech Dropshipping'],
          ['dropshipping_role', 'Founder, Nexatech', 'Founder, Nexatech Dropshipping'],
          ['followup_from_name', 'Nexatech', 'Nexatech Dropshipping'],
          ['testi_fallback', 'Great experience with Nexatech.', 'Great experience with Nexatech Dropshipping.']
        ];
        for(const [key, oldVal, newVal] of brandUpdates){
          await db.prepare('UPDATE content SET value=? WHERE key=? AND value=?').run(newVal, key, oldVal);
        }
        await db.prepare("INSERT INTO content (key,value,type) VALUES ('brand_standardization_v1','1','text') ON CONFLICT(key) DO UPDATE SET value='1'").run();
      }
    }catch(e){ console.error('Brand migration failed:', e.message); }
  try { await cleanupLegacyTrustData(); } catch(e){ console.error('Trust cleanup migration failed:', e.message); }
  try { await cleanupLegacyCtaData(); } catch(e){ console.error('CTA cleanup migration failed:', e.message); }
  try { await cleanupMilestoneCopyData(); } catch(e){ console.error('Milestone copy migration failed:', e.message); }
  } catch(e){ console.error('migration error', e); }

  // Seed sample themes (preview only - admin uploads the zip per theme)
  try{
    const themeCount = await getCount('themes');
    if(themeCount === 0){
      const samples = [
        ['Elegance Fashion Dropshipping Store Theme','elegance-fashion','Shopify-ready fashion dropshipping store theme with lookbook sections, size guide, quick-add cart and a UGC reviews wall for clothing and accessory stores.',4900,'USD','https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=800',1,0],
        ['GlowLab Beauty Dropshipping Store Theme','glowlab-beauty','Shopify-ready beauty and skincare dropshipping store theme with a quiz funnel, bundles, before-and-after sliders and subscription sections.',3900,'USD','https://images.unsplash.com/photo-1596462502278-27bfdc403348?w=800',1,1],
        ['TechNest Gadget Dropshipping Store Theme','technest-gadget','Shopify-ready gadget and electronics dropshipping store theme with comparison tables, high-ticket upsells, video demos and trust badges.',5900,'USD','https://images.unsplash.com/photo-1468495244123-6c6c332eeece?w=800',1,2],
      ];
      for(const s of samples){
        await db.prepare('INSERT INTO themes (name,slug,description,price_cents,currency,preview_url,published,display_order) VALUES (?,?,?,?,?,?,?,?)').run(s[0],s[1],s[2],s[3],s[4],s[5],s[6],s[7]);
      }
      console.log(`Seeded ${samples.length} sample themes`);
    }
  }catch(e){ console.error('themes seed error', e.message); }

  // One-time SEO metadata upgrade for the three built-in themes.
  try{
    const themeSeoMarker = await db.prepare("SELECT value FROM content WHERE key='theme_seo_v2'").get();
    if(!themeSeoMarker){
      const themeSeoUpdates = [
        ['elegance-fashion', ['Elégance Premium Theme', 'Elegance Fashion Theme'], 'High-converting fashion theme with lookbook sections, size guide, quick-add cart and UGC reviews wall.', 'Elegance Fashion Dropshipping Store Theme', 'Shopify-ready fashion dropshipping store theme with lookbook sections, size guide, quick-add cart and a UGC reviews wall for clothing and accessory stores.'],
        ['glowlab-beauty', ['Aurora Beauty Theme', 'GlowLab Beauty Theme'], 'Skincare/beauty theme with quiz funnel, bundle offers, before-after sliders and subscriptions.', 'GlowLab Beauty Dropshipping Store Theme', 'Shopify-ready beauty and skincare dropshipping store theme with a quiz funnel, bundles, before-and-after sliders and subscription sections.']
      ];
      for(const [slug, oldNames, oldDesc, newName, newDesc] of themeSeoUpdates){
        const row = await db.prepare('SELECT * FROM themes WHERE slug=?').get(slug);
        if(!row) continue;
        const name = oldNames.includes(String(row.name || '').trim()) ? newName : row.name;
        const description = String(row.description || '').trim() === oldDesc ? newDesc : row.description;
        if(name !== row.name || description !== row.description){
          await db.prepare('UPDATE themes SET name=?, description=? WHERE id=?').run(name, description, row.id);
        }
      }
      const gadgetNewName = 'TechNest Gadget Dropshipping Store Theme';
      const gadgetNewDesc = 'Shopify-ready gadget and electronics dropshipping store theme with comparison tables, high-ticket upsells, video demos and trust badges.';
      const gadgetRows = await db.prepare("SELECT * FROM themes WHERE slug IN ('technest-gadget','nexatech-themes') ORDER BY CASE WHEN slug='technest-gadget' THEN 0 ELSE 1 END").all();
      const gadget = gadgetRows && gadgetRows[0];
      if(gadget){
        let slug = gadget.slug;
        let renamedFrom = '';
        if(slug === 'nexatech-themes'){
          const clash = await db.prepare("SELECT id FROM themes WHERE slug='technest-gadget'").get();
          if(!clash){
            slug = 'technest-gadget';
            renamedFrom = 'nexatech-themes';
          }
        }
        const oldName = String(gadget.name || '').trim();
        const name = (!oldName || /^(Nexatech Premium Themes|TechNest Gadget Theme)$/i.test(oldName)) ? gadgetNewName : oldName;
        let description = String(gadget.description || '');
        let demoPassword = String(gadget.demo_password || '').trim();
        const passwordMatch = description.match(/\bpassword\s*[:=-]?\s*([A-Za-z0-9._-]+)/i);
        if(passwordMatch && !demoPassword) demoPassword = passwordMatch[1];
        if(!description.trim() || /Gadget theme with comparison tables/i.test(description) || description.trim() === gadgetNewDesc){
          description = gadgetNewDesc;
        }
        await db.prepare('UPDATE themes SET slug=?, name=?, description=?, demo_password=? WHERE id=?').run(slug, name, description, demoPassword, gadget.id);
        if(renamedFrom){
          await db.prepare("UPDATE orders SET item_ref='technest-gadget' WHERE kind='theme' AND item_ref=?").run(renamedFrom);
        }
      }
      await db.prepare("INSERT INTO content (key,value,type) VALUES ('theme_seo_v2','1','text') ON CONFLICT(key) DO UPDATE SET value='1'").run();
    }
  }catch(e){ console.error('Theme SEO migration failed:', e.message); }
}

export async function reseedDefaults() {
  // Force reseed with default content - used for "deploy with default content" requirement
  process.env.FORCE_DEFAULT_CONTENT = 'true';
  await initDb();
  delete process.env.FORCE_DEFAULT_CONTENT;
  return true;
}

export async function cleanupLegacyTrustData(){

  // Trust and honesty remediation: remove fabricated seed proof/stats and align
  // untouched placeholder copy, FAQs and legal disclaimers with verifiable language.
  try{
    const trustMarker = await db.prepare("SELECT value FROM content WHERE key='trust_cleanup_2026'").get();

      const seedMedia = [
        ['portfolio','https://images.unsplash.com/photo-1483985988355-763728e1935b?w=800'],
        ['portfolio','https://images.unsplash.com/photo-1596462502278-27bfdc403348?w=800'],
        ['portfolio','https://images.unsplash.com/photo-1468495244123-6c6c332eeece?w=800'],
        ['portfolio','https://images.unsplash.com/photo-1571019613454-1cb2f99b2d8b?w=800'],
        ['portfolio','https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=800'],
        ['portfolio','https://images.unsplash.com/photo-1542601906990-b4d3fb778b09?w=800'],
        ['sales_proof','https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=800'],
        ['sales_proof','https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=800'],
        ['sales_proof','https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?w=800'],
        ['testimonials','https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=400'],
        ['testimonials','https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400']
      ];
      for(const [type, url] of seedMedia){
        await db.prepare('DELETE FROM media WHERE type=? AND url=?').run(type, url);
      }
      const seedTeam = [
        ['David Okafor','Founder & Store Architect','https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=400'],
        ['Amara Eze','Product Research Lead','https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=400'],
        ['Chidi Nwosu','Fulfillment & Automation','https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?w=400'],
        ['Zainab Musa','CRO & Performance','https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=400']
      ];
      for(const [name, role, photo] of seedTeam){
        await db.prepare('DELETE FROM team WHERE name=? AND role=? AND photo_url=?').run(name, role, photo);
      }
      await db.prepare("DELETE FROM sections WHERE key='social_proof'").run();
      await db.prepare("DELETE FROM content WHERE key IN ('scarcity_slots_total','scarcity_label','social_proof_title','stat_stores_label','stat_sales_label','stat_clients_label','stat_launch_label')").run();
    await db.prepare("INSERT INTO content (key,value,type) VALUES ('trust_cleanup_2026','1','text') ON CONFLICT(key) DO UPDATE SET value='1'").run();
    if(!trustMarker) console.log('Trust cleanup migration complete');
    await db.prepare("DELETE FROM content WHERE key='hero_badge' AND (value='' OR value LIKE '%remaining%' OR value LIKE 'Only % build slots%')").run();
    await db.prepare('DELETE FROM stats_cache').run();
    const sectionOrder = ['navbar','hero','portfolio','dropshipping','sales_proof','whatwedo','experts','how_it_works','pricing','themes','mentorship','testimonials','reviews','certificates','faq','lead_form','cta_band','footer'];
    for(let i=0;i<sectionOrder.length;i++){
      await db.prepare('UPDATE sections SET display_order=? WHERE key=?').run(i, sectionOrder[i]);
    }
    await db.prepare("DELETE FROM media WHERE type='hero' AND url='https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=900' AND id NOT IN (SELECT MIN(id) FROM media WHERE type='hero' AND url='https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=900')").run();
    const copyUpdates = [
      ['site_name', 'Nexatech Dropshipping Store', 'Nexatech Dropshipping'],
      ['seo_title', 'Nexatech Dropshipping Store Done For You High Converting Stores', 'Done-For-You Dropshipping Store Setup | Nexatech Dropshipping'],
      ['seo_description', 'We build, launch and hand over fully-configured dropshipping stores with winning products and automated fulfillment. You own 100%.', 'We build, launch and hand over your dropshipping store in 7 to 14 days: products, suppliers, payments and design. You own 100%. Serving clients worldwide.'],
      ['hero_subtitle', 'We handle product research, supplier setup, store design & payment integration. You own everything. We launch in 7 to 14 days with proven winning products.', 'Products, suppliers, payments and design, all set up and handed over to you. No hype, no guaranteed-sales promises, just a store built properly.'],
      ['hero_subtitle', 'We source, list and ship winning products so you can focus on growing the store.', 'Products, suppliers, payments and design, all set up and handed over to you. No hype, no guaranteed-sales promises, just a store built properly.'],
      ['chip_1_title', 'New Sale $450', 'Payments Connected'],
      ['chip_1_sub', 'Elegance Mode - just now', 'Local and international'],
      ['chip_2_title', 'Order #1029 Shipped', 'Suppliers Connected'],
      ['chip_2_sub', 'GlowLab - 2m ago', 'Vetted and tested'],
      ['chip_3_title', '3.2% Conversion Rate', 'Full Ownership'],
      ['chip_3_sub', 'TechNest - today', 'You own 100%'],
      ['tagline', "We don't just build stores we engineer high-converting storefronts backed by real, current sales proof.", "We don't just build stores we build, launch and hand over your dropshipping store."],
      ['portfolio_subtitle', "Real stores we've built explore by niche, see the numbers.", 'Client stores we have built - explore by niche.'],
      ['portfolio_subtitle', 'Real dropshipping stores we have built - explore by niche and see the numbers.', 'Client stores we have built - explore by niche.'],
      ['sales_proof_title', 'Revenue Wall Real Results', 'Client Reviews and Proof'],
      ['sales_proof_title', 'Client Reviews and Proof: Real Results', 'Client Reviews and Proof'],
      ['sales_proof_subtitle', 'Dashboard screenshots & payout proofs from stores we launched.', 'Sales and payout screenshots shared by clients.'],
      ['sales_proof_subtitle', 'Dashboard screenshots and payout proofs from stores we launched.', 'Sales and payout screenshots shared by clients.'],
      ['experts_subtitle', 'The team that engineers your storefront.', 'The people behind Nexatech Dropshipping.'],
      ['experts_subtitle', 'The people who research, build and launch your store.', 'The people behind Nexatech Dropshipping.'],
      ['how_it_works_title', 'How It Works 4 Step Launch Engine', 'How Our 4-Step Store Launch Works'],
      ['how_it_works_subtitle', 'From niche to live store in under 2 weeks.', 'A clear path from niche research to handover.'],
      ['how_it_works_step1_desc', 'We deep-dive trending data to isolate a low competition, high demand niche and handpick winning products with proven ROAS.', 'We research a niche and shortlist products using market and supplier checks. You approve the products before the build.'],
      ['how_it_works_step2_desc', 'Premium theme build, conversion-optimized copy, high res creatives, and mobile first design built for trust & speed.', 'We set up the theme, write clear product and store copy, and design mobile-first pages for a professional launch.'],
      ['how_it_works_step3_desc', 'Supplier vetting, DSers/AutoDS integration, tracking automation, and payment gateway wiring hands free fulfillment.', 'We connect vetted suppliers, install fulfillment and tracking tools, and set up your payment gateway.'],
      ['how_it_works_step4_desc', 'Full ownership transfer, Loom walkthroughs, ad-angle playbook, and a 30-day scaling roadmap to your first profitable month.', 'We hand over full store ownership, record a walkthrough, and share a 30-day roadmap. You choose how to market the store.'],
      ['testimonials_title', 'What Clients Say', 'Client Testimonials'],
      ['testimonials_subtitle', 'Honest feedback from store owners.', 'Feedback shared by clients.'],
      ['reviews_title', 'Proof You Can See Reviews & Video Testimonials', 'Client Reviews and Video Testimonials'],
      ['reviews_title', 'Client Reviews and Video Testimonials: Proof You Can See', 'Client Reviews and Video Testimonials'],
      ['reviews_subtitle', 'Real WhatsApp, Trustpilot and video review screenshots Click any to view full screen.', 'Review screenshots shared by clients, shown full screen.'],
      ['reviews_subtitle', 'Real WhatsApp, Trustpilot and video review screenshots - click any to view full screen.', 'Review screenshots shared by clients, shown full screen.'],
      ['certificates_subtitle', 'Verified credentials, partnerships and awards that prove credibility.', 'Certificates and awards we hold.'],
      ['cta_band_title', 'Ready to Own a Store That Sells?', 'Ready to Start Your Store Build?'],
      ['cta_band_subtitle', 'Slots are limited by real capacity apply today and lock your build window.', 'Tell us what you want to build and we will confirm scope, timeline and next steps.'],
      ['cta_band_subtitle', 'Slots are limited by real capacity - apply today and lock your build window.', 'Tell us what you want to build and we will confirm scope, timeline and next steps.'],
      ['footer_tagline', 'We engineer high-converting storefronts backed by real, current sales proof.', 'We build, launch and hand over dropshipping stores. You own the store.'],
      ['footer_built_note', 'Built with honesty all proof numbers are live from our database.', 'No guaranteed sales - results depend on your product, marketing and effort.'],
      ['footer_built_note', 'Built with honesty - all proof numbers are live from our database.', 'No guaranteed sales - results depend on your product, marketing and effort.'],
      ['portfolio_empty', 'No stores in this category yet check back soon or view All.', 'No stores in this category yet - view All to see every store.'],
      ['portfolio_empty', 'No stores in this category yet - check back soon or view All.', 'No stores in this category yet - view All to see every store.'],
      ['modal_fallback_desc', 'A fully-configured dropshipping store built for conversions premium theme, winning products, and automated fulfillment.', 'A dropshipping store built and set up for a client.'],
      ['proof_caption_fallback', 'Verified sales proof', 'Client proof'],
      ['proof_empty', 'Sales proof is being added.', 'No client proof added yet.'],
      ['testi_fallback', 'Great experience with Nexatech.', 'Client testimonial'],
      ['testi_fallback', 'Great experience with Nexatech Dropshipping.', 'Client testimonial'],
      ['testi_role_fallback', 'Verified buyer', 'Client'],
      ['reviews_empty', 'No reviews uploaded yet add them in Admin - Media Manager - Review Screenshots.', 'No customer reviews added yet.'],
      ['reviews_empty', 'Customer reviews are on their way.', 'No customer reviews added yet.'],
      ['certs_empty', 'No certificates uploaded yet - add them in Admin - Media Manager - Certificates & Awards.', 'No certificates added yet.'],
      ['certs_empty', 'Certificates and awards are on their way.', 'No certificates added yet.'],
      ['testimonials_empty', 'Client testimonials are on their way.', 'No client testimonials added yet.'],
      ['team_empty', 'Team profiles are being added.', 'No team profiles added yet.'],
      ['chat_greeting', 'Hi {name}! I am the Nexatech assistant. Ask me about packages, timelines, or proof or tap a quick question below.', 'Hi {name}! I am the Nexatech assistant. Ask me about packages, timelines or how the build works, or tap a quick question below.']
    ];
    for(const [key, from, to] of copyUpdates){
      await db.prepare('UPDATE content SET value=? WHERE key=? AND value=?').run(to, key, from);
    }
    const faqFixes = [
      ["Yes. You own the domain, Shopify/store account, and all assets. We build it in your account nothing is held hostage.", "Yes. You own the store account, domain, and assets we set up for you. We build it in your account."],
      ["7 to 14 days from kickoff, depending on tier. Timeline is in your contract.", "Typically 7 to 14 days from kickoff, depending on the package and how quickly you share brand details and approvals. The timeline is agreed before the build starts."],
      ["We show live, DB-verified proof, offer video walkthroughs of past stores, and you own everything before final payment. No vague promises.", "We explain exactly what is included, show you the work as it is built, and set up the store in your account so you own it. We do not promise sales or revenue."],
      ["Elite includes 60-day CRO support + ad-angle pivots. We don't ghost after handover our roadmap targets your first profitable month.", "We do not guarantee sales. Elite includes 60 days of CRO support, and we can review your store and suggest changes. Results depend on your product, offer, traffic and execution."],
      ["Due to done-for-you labor, deposits are non-refundable, but we revise until handover criteria are met. Support window depends on tier (14/30/60 days).", "Because the work is done for you, deposits are non-refundable. We revise until the handover criteria are met. Full terms are on the terms page, and support windows depend on tier (14/30/60 days)."],
      ["We set up your pixel, first campaigns, and hand you the scaling playbook. Ongoing media buying is optional via mentorship.", "We can help set up your pixel and initial campaign structure depending on your package. Ongoing ad management is optional through mentorship."]
    ];
    const faqRow = await db.prepare("SELECT value FROM content WHERE key='faq_items'").get();
    if(faqRow){
      try{
        const faqList = JSON.parse(faqRow.value);
        const answers = new Map(faqFixes);
        let faqChanged = false;
        if(Array.isArray(faqList)){
          for(const item of faqList){
            if(item && answers.has(item.a)){
              item.a = answers.get(item.a);
              faqChanged = true;
            }
          }
        }
        if(faqChanged){
          await db.prepare("UPDATE content SET value=?, type='json' WHERE key='faq_items'").run(JSON.stringify(faqList));
        }
      }catch(faqErr){ console.error('FAQ trust migration failed:', faqErr.message); }
    }
    const oldDisclaimer = 'We provide real, current sales proof but do not guarantee specific revenue. Success depends on traffic, product-market fit, and execution.';
    const newDisclaimer = 'We do not guarantee specific revenue or results. Success depends on your product, offer, traffic, pricing and execution.';
    await db.prepare("UPDATE content SET value=REPLACE(value, ?, ?) WHERE key='terms_content' AND value LIKE ?").run(oldDisclaimer, newDisclaimer, '%' + oldDisclaimer + '%');
    await db.prepare("UPDATE content SET value=REPLACE(value, ?, ?) WHERE key='privacy_content' AND value LIKE ?").run('saheednexatech@gmail.com', 'support@nexatechds.com', '%saheednexatech@gmail.com%');
    try{
      const emailUpdates = [
        ['We have <b>{{investmentRange}}</b> options and can start your store in 7–14 days. Reply to this email or ping us on WhatsApp to lock your slot.', 'We have <b>{{investmentRange}}</b> options and can discuss whether a 7-14 day build fits your goals. Reply to this email or message us on WhatsApp with any questions.'],
        ['We have <b>{{investmentRange}}</b> options and can start your store in 7-14 days. Reply to this email or ping us on WhatsApp to lock your slot.', 'We have <b>{{investmentRange}}</b> options and can discuss whether a 7-14 day build fits your goals. Reply to this email or message us on WhatsApp with any questions.'],
        ["Many founders come to us after being scammed. Here’s how we’re different:", 'Here is what a done-for-you build with Nexatech includes:'],
        ["Many founders come to us after being scammed. Here's how we're different:", 'Here is what a done-for-you build with Nexatech includes:'],
        ['Video proof + live store walkthroughs', 'A walkthrough and handover so you can run the store'],
        ['Winning product research + supplier automation', 'Product research and supplier setup for your chosen niche'],
        ['30-day scaling roadmap', 'A 30-day roadmap; marketing results are not guaranteed'],
        ['Want the mentorship (results BEFORE payment)? Let us know.', 'Reply if you have questions about scope, timelines or mentorship.']
      ];
      for(const [from, to] of emailUpdates){
        await db.prepare('UPDATE email_templates SET body_html=REPLACE(body_html, ?, ?) WHERE body_html LIKE ?').run(from, to, '%' + from + '%');
      }
    }catch(emailErr){ console.error('Email trust migration failed:', emailErr.message); }
    try{
      const overridePairs = [
        ['We don\'t just build stores we engineer high-converting storefronts backed by real, current sales proof.', "We don't just build stores we build, launch and hand over your dropshipping store."],
        ['We engineer high-converting storefronts backed by real, current sales proof.', 'We build, launch and hand over dropshipping stores. You own the store.'],
        ['Revenue Wall Real Results', 'Client Reviews and Proof'],
        ['Client Reviews and Proof: Real Results', 'Client Reviews and Proof'],
        ['Dashboard screenshots & payout proofs from stores we launched.', 'Sales and payout screenshots shared by clients.'],
        ['Dashboard screenshots and payout proofs from stores we launched.', 'Sales and payout screenshots shared by clients.'],
        ['Proof You Can See Reviews & Video Testimonials', 'Client Reviews and Video Testimonials'],
        ['Client Reviews and Video Testimonials: Proof You Can See', 'Client Reviews and Video Testimonials'],
        ['Real WhatsApp, Trustpilot and video review screenshots — click any to view full screen.', 'Review screenshots shared by clients, shown full screen.'],
        ['Real WhatsApp, Trustpilot and video review screenshots - click any to view full screen.', 'Review screenshots shared by clients, shown full screen.'],
        ['Real WhatsApp, Trustpilot and video review screenshots Click any to view full screen.', 'Review screenshots shared by clients, shown full screen.'],
        ['Honest feedback from store owners.', 'Feedback shared by clients.'],
        ['Verified credentials, partnerships and awards that prove credibility.', 'Certificates and awards we hold.'],
        ['Ready to Own a Store That Sells?', 'Ready to Start Your Store Build?'],
        ['Video proof + live store walkthroughs', 'A walkthrough and handover so you can run the store'],
        ['Winning product research + supplier automation', 'Product research and supplier setup for your chosen niche'],
        ['Want the mentorship (results BEFORE payment)? Let us know.', 'Reply if you have questions about scope, timelines or mentorship.'],
        ['We handle product research, supplier setup, store design & payment integration. You own everything. We launch in 7 to 14 days with proven winning products.', 'Products, suppliers, payments and design, all set up and handed over to you. No hype, no guaranteed-sales promises, just a store built properly.'],
        ['We source, list and ship winning products so you can focus on growing the store.', 'Products, suppliers, payments and design, all set up and handed over to you. No hype, no guaranteed-sales promises, just a store built properly.'],
        ['Slots are limited by real capacity — apply today and lock your build window.', 'Tell us what you want to build and we will confirm scope, timeline and next steps.'],
        ['Slots are limited by real capacity - apply today and lock your build window.', 'Tell us what you want to build and we will confirm scope, timeline and next steps.'],
        ['Built with honesty — all proof numbers are live from our database.', 'No guaranteed sales - results depend on your product, marketing and effort.'],
        ['Built with honesty - all proof numbers are live from our database.', 'No guaranteed sales - results depend on your product, marketing and effort.'],
        ['From niche to live store in under 2 weeks.', 'A clear path from niche research to handover.'],
        ['How It Works 4 Step Launch Engine', 'How Our 4-Step Store Launch Works'],
        ['We show live, DB-verified proof, offer video walkthroughs of past stores, and you own everything before final payment. No vague promises.', 'We explain exactly what is included, show you the work as it is built, and set up the store in your account so you own it. We do not promise sales or revenue.'],
        ["Elite includes 60-day CRO support + ad-angle pivots. We don't ghost after handover our roadmap targets your first profitable month.", 'We do not guarantee sales. Elite includes 60 days of CRO support, and we can review your store and suggest changes. Results depend on your product, offer, traffic and execution.'],
        ['We deep-dive trending data to isolate a low competition, high demand niche and handpick winning products with proven ROAS.', 'We research a niche and shortlist products using market and supplier checks. You approve the products before the build.'],
        ['Premium theme build, conversion-optimized copy, high res creatives, and mobile first design built for trust & speed.', 'We set up the theme, write clear product and store copy, and design mobile-first pages for a professional launch.'],
        ['Supplier vetting, DSers/AutoDS integration, tracking automation, and payment gateway wiring hands free fulfillment.', 'We connect vetted suppliers, install fulfillment and tracking tools, and set up your payment gateway.'],
        ['Full ownership transfer, Loom walkthroughs, ad-angle playbook, and a 30-day scaling roadmap to your first profitable month.', 'We hand over full store ownership, record a walkthrough, and share a 30-day roadmap. You choose how to market the store.'],
        [oldDisclaimer, newDisclaimer],
        ['saheednexatech@gmail.com', 'support@nexatechds.com']
      ];
      const overrideRows = await db.prepare('SELECT page, content FROM page_overrides').all();
      for(const row of overrideRows){
        let html = String(row.content ?? '');
        const before = html;
        for(const [from, to] of overridePairs){
          if(html.includes(from)) html = html.split(from).join(to);
        }
        html = html.replace(/\s*<section\b[^>]*\bid=["']social-proof["'][^>]*>[\s\S]*?<\/section>/i, '');
        if(html !== before){
          await db.prepare("UPDATE page_overrides SET content=?, updated_at=datetime('now') WHERE page=?").run(html, row.page);
        }
      }
    }catch(overrideErr){ console.error('Page override trust migration failed:', overrideErr.message); }
  }catch(e){ console.error('Trust cleanup migration failed:', e.message); }
}

export async function cleanupLegacyCtaData(){
  try{
    const labelUpdates = [
      ['nav_book_label', ['Start a Chat', 'Start a chat', 'Get Started', 'Book a Call', 'Book a Free Call']],
      ['cta_book_label', ['Start a Chat', 'Start a chat', 'Get Started', 'Book a Free Call', 'Book a Call']],
      ['hero_cta_secondary', ['Chat with us', 'Start a Chat', 'Start a chat', 'Get Started', 'Chat on WhatsApp', 'Talk to Us Directly']]
    ];
    let changed = 0;
    for(const [key, olds] of labelUpdates){
      for(const from of olds){
        const run = await db.prepare('UPDATE content SET value=? WHERE key=? AND value=?').run('Get started', key, from);
        if(run && run.changes) changed += run.changes;
      }
    }
    const removed = await db.prepare("DELETE FROM content WHERE key='nav_workspace_label'").run();
    if(removed && removed.changes) changed += removed.changes;
    const legacyLabel = /^(Start a [Cc]hat|Get Started|Chat with us)$/;
    const rows = await db.prepare('SELECT page, content FROM page_overrides').all();
    for(const row of rows){
      let html = String(row.content == null ? '' : row.content);
      const before = html;
      html = html.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (match, attrs, inner) => {
        const plain = inner.replace(/<[^>]*>/g, '').replace(/→/g, '').trim();
        if(/^Client Login$/i.test(plain)) return '';
        if(!legacyLabel.test(plain)) return match;
        const nextAttrs = attrs
          .replace(/\bhref=["'][^"']*["']/i, 'href="/workspace/signup"')
          .replace(/\s(?:target|rel)=["'][^"']*["']/gi, '');
        const arrowMatch = inner.match(/<span\b[^>]*>[\s\S]*?<\/span>/i);
        const arrow = arrowMatch && /→/.test(arrowMatch[0]) ? arrowMatch[0] : (/→/.test(inner) ? '<span aria-hidden="true">→</span>' : '');
        return `<a${nextAttrs}>Get started${arrow ? ' ' + arrow : ''}</a>`;
      });
      html = html.replace(/(<(?:button|span)\b[^>]*>)\s*(?:Start a [Cc]hat|Get Started)\s*(<span\b[^>]*>→<\/span>)?\s*(<\/(?:button|span)>)/gi, (m, open, arrow, close) => `${open}Get started${arrow ? ' ' + arrow : ''}${close}`);
      if(html !== before){
        await db.prepare("UPDATE page_overrides SET content=?, updated_at=datetime('now') WHERE page=?").run(html, row.page);
        changed++;
      }
    }
    if(changed) console.log('CTA cleanup migration complete: ' + changed + ' changes');
  }catch(e){ console.error('CTA cleanup migration failed:', e.message); }
}

const MILESTONE_TERMS_HTML = '<h2>3. Payments &amp; Refunds</h2><p>Package prices are in USD and may be paid in milestone installments shown at checkout and in your Client Workspace: Starter 50% deposit then 50% before launch; Pro 40% deposit, 30% when products and designs are approved, then 30% before launch; Elite 30% deposit, 25% when products are approved, 25% when designs are approved, then 20% before handover. Milestone amounts are fixed from your plan total at purchase. Build work continues while a scheduled milestone is unpaid, but launch and handover are completed only after the pre-launch or handover milestone is paid. Due to done-for-you labor, deposits and paid milestone work are non-refundable once that stage has started. We revise until handover criteria are met. Support windows: Starter 14 days, Pro 30 days, Elite 60 days. Nothing in these terms limits rights you have under applicable consumer law.</p>';

export async function cleanupMilestoneCopyData(){
  try{
    let changed = 0;
    const termsRow = await db.prepare("SELECT value FROM content WHERE key='terms_content'").get();
    if(termsRow && typeof termsRow.value === 'string'){
      const before = termsRow.value;
      let html = before.replace(/<h2>3\. Payments (?:&amp;|&) Refunds<\/h2><p>[\s\S]*?<\/p>/, MILESTONE_TERMS_HTML);
      if(html === before && !/milestone installments/i.test(before)){
        html = before.replace(/<h2>3\. Payments (?:&amp;|&) Refunds<\/h2>/, MILESTONE_TERMS_HTML);
      }
      if(html !== before){
        await db.prepare("UPDATE content SET value=? WHERE key='terms_content'").run(html);
        changed++;
      }
    }
    const payFaq = {
      q: 'How do payments work?',
      a: 'Every package is split into USD milestones shown at checkout and in your Client Workspace. Starter is 50% deposit then 50% before launch; Pro is 40% deposit, 30% when products and designs are approved, then 30% before launch; Elite is 30% deposit, 25% when products are approved, 25% when designs are approved, then 20% before handover. Unpaid milestones do not stop build work, but launch and handover wait for the pre-launch or handover payment.'
    };
    const faqRow = await db.prepare("SELECT value FROM content WHERE key='faq_items'").get();
    if(faqRow && typeof faqRow.value === 'string'){
      try{
        const list = JSON.parse(faqRow.value);
        if(Array.isArray(list)){
          let touched = false;
          let found = false;
          const next = list.map((item) => {
            const q = String(item && item.q || '');
            const a = String(item && item.a || '');
            if(/payment plans|how do payments work/i.test(q)){
              found = true;
              if(a !== payFaq.a || q !== payFaq.q){ touched = true; return { ...item, q: payFaq.q, a: payFaq.a }; }
            }
            return item;
          });
          if(!found){ next.push(payFaq); touched = true; }
          if(touched){
            await db.prepare("UPDATE content SET value=?, type='json' WHERE key='faq_items'").run(JSON.stringify(next));
            changed++;
          }
        }
      }catch{}
    }
    if(changed) console.log('Milestone copy migration complete: ' + changed + ' updates');
  }catch(e){ console.error('Milestone copy migration failed:', e.message); }
}

export function getDb() { return db; }
export { DB_PATH, DATA_DIR, usePg, pgPool, convertSqlForPg };