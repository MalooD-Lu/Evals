// Flat Postgres schema for Neon. No JSONB anywhere.
// Every "collection" is a real table with real typed columns.
import { neon } from '@neondatabase/serverless';

function getSql() {
  const CONN = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!CONN) throw new Error('[db] DATABASE_URL not set');
  return neon(CONN);
}

const SCHEMA = {
  users: {
    columns: ['id','email','name','role','status','password_hash','created_at'],
    ddl: `CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, role TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', password_hash TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    indexes: [`CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)`],
  },
  campaigns: {
    columns: ['id','name','agent_name','agent_prompt','vertical','jtbd_summary','needs_ai_review','needs_industry_review','created_by','status','created_at'],
    ddl: `CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, agent_name TEXT NOT NULL,
      agent_prompt TEXT NOT NULL, vertical TEXT, jtbd_summary TEXT,
      needs_ai_review BOOLEAN NOT NULL DEFAULT FALSE, needs_industry_review BOOLEAN NOT NULL DEFAULT FALSE,
      created_by TEXT, status TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    indexes: [],
  },
  calls: {
    columns: ['id','campaign_id','external_id','audio_url','transcript_url','upload_status','error','labeled_at','duration_sec','created_at'],
    ddl: `CREATE TABLE IF NOT EXISTS calls (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, external_id TEXT,
      audio_url TEXT, transcript_url TEXT, upload_status TEXT, error TEXT,
      labeled_at TIMESTAMPTZ, duration_sec INTEGER, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    indexes: [
      `CREATE INDEX IF NOT EXISTS idx_calls_campaign ON calls(campaign_id)`,
      `CREATE INDEX IF NOT EXISTS idx_calls_status ON calls(upload_status)`,
    ],
  },
  jobs: {
    columns: ['id','campaign_id','evaluator_id','name','status','created_at'],
    ddl: `CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, evaluator_id TEXT NOT NULL,
      name TEXT, status TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    indexes: [`CREATE INDEX IF NOT EXISTS idx_jobs_evaluator ON jobs(evaluator_id)`],
  },
  jobcalls: {
    columns: ['job_id','call_id'],
    ddl: `CREATE TABLE IF NOT EXISTS jobcalls (
      job_id TEXT NOT NULL, call_id TEXT NOT NULL, PRIMARY KEY (job_id, call_id)
    )`,
    indexes: [`CREATE INDEX IF NOT EXISTS idx_jobcalls_call ON jobcalls(call_id)`],
    noIdPk: true,
  },
  ailabels: {
    columns: ['id','call_id','metric_name','ai_value','ai_rationale','evaluator_verdict','reviewed_by','reviewed_at','qa_verdict','qa_reviewed_by','qa_reviewed_at','created_at'],
    ddl: `CREATE TABLE IF NOT EXISTS ailabels (
      id TEXT PRIMARY KEY, call_id TEXT NOT NULL, metric_name TEXT NOT NULL,
      ai_value TEXT, ai_rationale TEXT,
      evaluator_verdict TEXT, reviewed_by TEXT, reviewed_at TIMESTAMPTZ,
      qa_verdict TEXT, qa_reviewed_by TEXT, qa_reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    indexes: [
      `CREATE INDEX IF NOT EXISTS idx_ailabels_call ON ailabels(call_id)`,
      `CREATE INDEX IF NOT EXISTS idx_ailabels_reviewed_by ON ailabels(reviewed_by)`,
    ],
  },
  humananswers: {
    columns: ['id','call_id','job_id','evaluator_id','evaluation_id','metric_name','value','review_verdict','reviewed_by','reviewed_at','created_at','updated_at'],
    ddl: `CREATE TABLE IF NOT EXISTS humananswers (
      id TEXT PRIMARY KEY, call_id TEXT NOT NULL, job_id TEXT, evaluator_id TEXT NOT NULL,
      evaluation_id TEXT NOT NULL, metric_name TEXT NOT NULL, value TEXT,
      review_verdict TEXT, reviewed_by TEXT, reviewed_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ
    )`,
    indexes: [
      `CREATE INDEX IF NOT EXISTS idx_humananswers_eval ON humananswers(evaluation_id)`,
      `CREATE INDEX IF NOT EXISTS idx_humananswers_evaluator ON humananswers(evaluator_id)`,
    ],
  },
  failureevents: {
    columns: ['id','call_id','job_id','evaluator_id','evaluation_id','failure_event_id','root_failure_turn','root_failure_type','root_failure_subtype','caller_triggered','cascade_depth','cascade_turn_ids','recovery_attempted','recovery_type','recovery_outcome','failure_surfaced_to_caller','caller_sentiment_shift','policy_gap_or_violation','vertical_context','annotator_mode','annotator_confidence','created_at'],
    ddl: `CREATE TABLE IF NOT EXISTS failureevents (
      id TEXT PRIMARY KEY, call_id TEXT NOT NULL, job_id TEXT, evaluator_id TEXT,
      evaluation_id TEXT NOT NULL, failure_event_id TEXT,
      root_failure_turn INTEGER, root_failure_type TEXT, root_failure_subtype TEXT,
      caller_triggered BOOLEAN, cascade_depth INTEGER, cascade_turn_ids TEXT,
      recovery_attempted BOOLEAN, recovery_type TEXT, recovery_outcome TEXT,
      failure_surfaced_to_caller BOOLEAN, caller_sentiment_shift TEXT,
      policy_gap_or_violation TEXT, vertical_context TEXT,
      annotator_mode TEXT, annotator_confidence TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    indexes: [
      `CREATE INDEX IF NOT EXISTS idx_failureevents_eval ON failureevents(evaluation_id)`,
      `CREATE INDEX IF NOT EXISTS idx_failureevents_call ON failureevents(call_id)`,
    ],
  },
  evaluations: {
    columns: ['id','call_id','job_id','evaluator_id','status','ai_review_complete','human_metrics_complete','failure_events_complete','started_at','locked_at','time_spent_sec'],
    ddl: `CREATE TABLE IF NOT EXISTS evaluations (
      id TEXT PRIMARY KEY, call_id TEXT NOT NULL, job_id TEXT NOT NULL, evaluator_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'in_progress',
      ai_review_complete BOOLEAN NOT NULL DEFAULT FALSE,
      human_metrics_complete BOOLEAN NOT NULL DEFAULT FALSE,
      failure_events_complete BOOLEAN NOT NULL DEFAULT FALSE,
      started_at TIMESTAMPTZ, locked_at TIMESTAMPTZ, time_spent_sec INTEGER
    )`,
    indexes: [
      `CREATE INDEX IF NOT EXISTS idx_evaluations_call ON evaluations(call_id)`,
      `CREATE INDEX IF NOT EXISTS idx_evaluations_evaluator ON evaluations(evaluator_id)`,
    ],
  },
};

let initPromise = null;
async function ensureInit() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    const sql = getSql();
    for (const t of Object.keys(SCHEMA)) {
      await sql(SCHEMA[t].ddl);
      for (const idx of SCHEMA[t].indexes) await sql(idx);
    }
    // Migration: users table may already exist from before password support was added.
    await sql(`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT`);
    // Migration: campaigns table may already exist from before these review flags were added.
    await sql(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS needs_ai_review BOOLEAN NOT NULL DEFAULT FALSE`);
    await sql(`ALTER TABLE campaigns ADD COLUMN IF NOT EXISTS needs_industry_review BOOLEAN NOT NULL DEFAULT FALSE`);
    await sql(`ALTER TABLE calls ADD COLUMN IF NOT EXISTS duration_sec INTEGER`);
  })().catch(e => { initPromise = null; throw e; });
  return initPromise;
}

function encodeVal(v) {
  if (v === undefined || v === null) return null;
  if (v instanceof Date) return v.toISOString();
  return v;
}

function decodeRow(row) {
  if (!row) return null;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) out[k] = v.toISOString();
    else out[k] = v;
  }
  return out;
}

function buildWhere(cols, query, startIdx = 1) {
  const clauses = [];
  const params = [];
  let idx = startIdx;
  for (const [k, v] of Object.entries(query || {})) {
    if (!cols.has(k)) { clauses.push('FALSE'); continue; }
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
      if ('$in' in v) {
        if (v.$in.length === 0) { clauses.push('FALSE'); continue; }
        const ph = v.$in.map(() => `$${idx++}`).join(',');
        clauses.push(`${k} IN (${ph})`);
        params.push(...v.$in.map(encodeVal));
      } else if ('$ne' in v) {
        if (v.$ne === null) clauses.push(`${k} IS NOT NULL`);
        else { clauses.push(`${k} != $${idx++}`); params.push(encodeVal(v.$ne)); }
      }
    } else if (v === null) {
      clauses.push(`${k} IS NULL`);
    } else {
      clauses.push(`${k} = $${idx++}`);
      params.push(encodeVal(v));
    }
  }
  return { where: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', params, nextIdx: idx };
}

class Cursor {
  constructor(table, query) { this.table = table; this.query = query; this._sort = null; this._limit = null; }
  sort(spec) { this._sort = spec; return this; }
  limit(n) { this._limit = n; return this; }
  project(p) { return this; }
  async toArray() {
    await ensureInit();
    const sql = getSql();
    const cols = new Set(SCHEMA[this.table].columns);
    const { where, params } = buildWhere(cols, this.query);
    let s = `SELECT * FROM ${this.table} ${where}`;
    if (this._sort) {
      const [[k, dir]] = Object.entries(this._sort);
      if (cols.has(k)) s += ` ORDER BY ${k} ${dir === -1 ? 'DESC' : 'ASC'}`;
    }
    if (this._limit) s += ` LIMIT ${Number(this._limit)}`;
    const rows = await sql(s, params);
    return rows.map(decodeRow);
  }
}

class Collection {
  constructor(name) {
    if (!SCHEMA[name]) throw new Error(`Unknown table: ${name}`);
    this.name = name;
    this.cols = SCHEMA[name].columns;
    this.colSet = new Set(this.cols);
  }
  async findOne(query) {
    await ensureInit();
    const sql = getSql();
    const { where, params } = buildWhere(this.colSet, query);
    const rows = await sql(`SELECT * FROM ${this.name} ${where} LIMIT 1`, params);
    return decodeRow(rows[0]);
  }
  find(query) { return new Cursor(this.name, query); }
  async insertOne(doc) {
    await ensureInit();
    const sql = getSql();
    const cols = [], vals = [], params = [];
    let i = 1;
    for (const c of this.cols) {
      if (c in doc) { cols.push(c); vals.push(`$${i++}`); params.push(encodeVal(doc[c])); }
    }
    await sql(`INSERT INTO ${this.name} (${cols.join(',')}) VALUES (${vals.join(',')}) ON CONFLICT DO NOTHING`, params);
    return { insertedId: doc.id ?? null };
  }
  async insertMany(docs) {
    await ensureInit();
    if (docs.length === 0) return { insertedCount: 0 };
    for (const d of docs) await this.insertOne(d);
    return { insertedCount: docs.length };
  }
  async updateOne(query, update) {
    await ensureInit();
    const sql = getSql();
    if (!update.$set) throw new Error('only $set supported');
    const setParts = [], params = [];
    let i = 1;
    for (const [k, v] of Object.entries(update.$set)) {
      if (!this.colSet.has(k)) continue;
      setParts.push(`${k} = $${i++}`);
      params.push(encodeVal(v));
    }
    if (setParts.length === 0) return { modifiedCount: 0 };
    const { where, params: whereParams } = buildWhere(this.colSet, query, i);
    params.push(...whereParams);
    await sql(`UPDATE ${this.name} SET ${setParts.join(', ')} ${where}`, params);
    return { modifiedCount: 1 };
  }
  async countDocuments(query) {
    await ensureInit();
    const sql = getSql();
    const { where, params } = buildWhere(this.colSet, query || {});
    const rows = await sql(`SELECT COUNT(*)::int AS c FROM ${this.name} ${where}`, params);
    return rows[0]?.c ?? 0;
  }
  async deleteOne(query) {
    await ensureInit();
    const sql = getSql();
    const { where, params } = buildWhere(this.colSet, query);
    await sql(`DELETE FROM ${this.name} ${where}`, params);
    return { deletedCount: 1 };
  }
}

const _db = { collection: (name) => new Collection(name) };
export async function getDb() { return _db; }
