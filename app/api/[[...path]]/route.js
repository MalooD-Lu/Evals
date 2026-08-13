import { NextResponse } from 'next/server';
import { getDb } from '@/lib/mongodb';
import { callClaude } from '@/lib/claude';
import { uploadBuffer, fetchText } from '@/lib/blob';
import { list } from '@vercel/blob';
import { neon } from '@neondatabase/serverless';
import { AI_METRICS, HUMAN_METRICS, INDUSTRY_METRICS, buildLabelingPrompt } from '@/lib/metrics';
import { hashPassword, verifyPassword } from '@/lib/auth';
import { v4 as uuidv4 } from 'uuid';
import { cookies } from 'next/headers';
import unzipper from 'adm-zip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300; // large zip uploads + Claude labeling can take time
export const config = { api: { bodyParser: { sizeLimit: '50mb' } } }; // Note: honored by Pages Router. For App Router large uploads, use client-direct Blob upload — see DEPLOYMENT.md

// Whether evaluators need to review AI-generated metrics, and whether Industry
// Metrics apply, are now captured per-campaign at upload time (campaigns.needs_ai_review
// / campaigns.needs_industry_review) rather than as a single global switch here.

function json(data, status = 200) {
  return NextResponse.json(data, { status });
}

async function getSessionUser() {
  const c = await cookies();
  const uid = c.get('vep_uid')?.value;
  if (!uid) return null;
  const db = await getDb();
  const u = await db.collection('users').findOne({ id: uid });
  if (!u) return null;
  return { id: u.id, email: u.email, name: u.name, role: u.role, status: u.status };
}
function requireAuth(user) { if (!user) return json({ error: 'unauthorized' }, 401); return null; }
function requireAdmin(user) {
  if (!user) return json({ error: 'unauthorized' }, 401);
  if (user.role !== 'admin') return json({ error: 'forbidden' }, 403);
  return null;
}

const AUDIO_EXT_MIME = {
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'audio/mp4',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
};

// Reads the actual audio file's real duration (not an approximation) via its
// format headers — works across mp3/wav/mp4/m4a/aac/ogg/flac, no native binaries needed.
async function getAudioDurationSec(buffer, mimeType) {
  try {
    const { parseBuffer } = await import('music-metadata');
    const metadata = await parseBuffer(buffer, mimeType);
    const dur = metadata?.format?.duration;
    return dur && dur > 0 ? Math.round(dur) : null;
  } catch (e) {
    console.error('audio duration parse failed', e);
    return null;
  }
}

// Fallback only: if audio parsing fails for some reason, approximate from transcript
// timestamps like "@2026-05-10 12:07:54 assistant: ..." (last minus first).
function computeDurationSec(transcript) {
  if (!transcript) return null;
  const matches = [...transcript.matchAll(/@(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})/g)];
  if (matches.length < 2) return null;
  const times = matches.map(m => new Date(m[1].replace(' ', 'T')).getTime()).filter(t => !isNaN(t));
  if (times.length < 2) return null;
  const dur = Math.round((Math.max(...times) - Math.min(...times)) / 1000);
  return dur > 0 ? dur : null;
}

// Backfills duration_sec for calls created before this feature existed. Tries the
// real audio file first, falls back to the transcript-timestamp approximation.
async function backfillDurationSec(db, call) {
  if (call.duration_sec != null) return call.duration_sec;
  let dur = null;
  if (call.audio_url) {
    try {
      const r = await fetch(call.audio_url);
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        const extMatch = call.audio_url.match(/\.([a-z0-9]+)(?:\?|$)/i);
        const mime = extMatch ? AUDIO_EXT_MIME['.' + extMatch[1].toLowerCase()] : null;
        dur = await getAudioDurationSec(buf, mime || 'audio/mpeg');
      }
    } catch (e) { console.error('backfill audio fetch failed', e); }
  }
  if (dur == null && call.transcript_url) {
    const transcript = await fetchText(call.transcript_url).catch(() => '');
    dur = computeDurationSec(transcript);
  }
  if (dur != null) await db.collection('calls').updateOne({ id: call.id }, { $set: { duration_sec: dur } });
  return dur;
}


async function runAILabeling(callId) {
  const db = await getDb();
  try {
    const call = await db.collection('calls').findOne({ id: callId });
    if (!call) return;
    const campaign = await db.collection('campaigns').findOne({ id: call.campaign_id });
    if (!campaign) return;
    if (!call.transcript_url) {
      await db.collection('calls').updateOne({ id: callId }, { $set: { upload_status: 'error', error: 'no transcript_url' } });
      return;
    }
    const transcript = await fetchText(call.transcript_url).catch(() => '');
    if (!transcript) {
      await db.collection('calls').updateOne({ id: callId }, { $set: { upload_status: 'error', error: 'transcript fetch failed' } });
      return;
    }
    // duration_sec is normally set at upload time from the real audio file (see POST
    // /campaigns) — only fall back to the transcript approximation if that's missing.
    const duration_sec = call.duration_sec != null ? call.duration_sec : computeDurationSec(transcript);
    const prompt = buildLabelingPrompt(campaign.agent_prompt || '', transcript);
    const { json: labels, text } = await callClaude({
      system: 'You are evaluating a voice agent call transcript against a set of metrics. Return ONLY a JSON object with no preamble.',
      user: prompt,
      maxTokens: 3000,
    });
    if (!labels) {
      await db.collection('calls').updateOne({ id: callId }, { $set: { upload_status: 'error', error: 'label parse fail', raw: (text || '').slice(0, 500), duration_sec } });
      return;
    }
    const now = new Date();
    const ailabels = AI_METRICS.map(m => ({
      id: uuidv4(),
      call_id: callId,
      metric_name: m.key,
      ai_value: labels[m.key]?.value ?? null,
      ai_rationale: labels[m.key]?.rationale ?? '',
      evaluator_verdict: null,
      reviewed_by: null,
      reviewed_at: null,
      created_at: now,
    }));
    await db.collection('ailabels').insertMany(ailabels);
    await db.collection('calls').updateOne({ id: callId }, { $set: { upload_status: 'ready', labeled_at: now, duration_sec } });
  } catch (e) {
    console.error('AI labeling error for', callId, e);
    await db.collection('calls').updateOne({ id: callId }, { $set: { upload_status: 'error', error: String(e).slice(0, 500) } });
  }
}

async function generateJTBD(agentPrompt) {
  try {
    const { text } = await callClaude({
      system: 'You summarize agent system prompts into a 1-2 sentence JTBD (Job-To-Be-Done) description. Return only the summary text.',
      user: `Agent system prompt:\n"""\n${agentPrompt}\n"""\n\nWrite a 1-2 sentence JTBD summary describing what this agent does.`,
      maxTokens: 200,
      jsonMode: false,
    });
    return (text || '').trim().replace(/^"|"$/g, '');
  } catch (e) { return ''; }
}

export async function GET(request) {
  const { pathname } = new URL(request.url);
  const p = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const user = await getSessionUser();
  try {
    if (p[0] === 'auth' && p[1] === 'me') return json({ user });

    if (p[0] === 'health') {
      const { searchParams } = new URL(request.url);
      const deep = searchParams.get('deep') === '1';
      const checks = { postgres: {}, blob: {}, anthropic: {}, cron: {} };

      // Postgres
      try {
        const connStr = process.env.DATABASE_URL || process.env.POSTGRES_URL;
        if (!connStr) throw new Error('DATABASE_URL not set');
        const sqlp = neon(connStr);
        const rows = await sqlp`SELECT 1 AS ok`;
        checks.postgres = { ok: rows[0]?.ok === 1, provider: 'Neon', configured: true };
      } catch (e) {
        checks.postgres = { ok: false, configured: !!(process.env.DATABASE_URL || process.env.POSTGRES_URL), error: String(e.message || e).slice(0, 200) };
      }

      // Vercel Blob
      try {
        if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error('BLOB_READ_WRITE_TOKEN not set');
        const l = await list({ limit: 1 });
        checks.blob = { ok: true, provider: 'Vercel Blob', configured: true, sample_blobs: l.blobs.length };
      } catch (e) {
        checks.blob = { ok: false, provider: 'Vercel Blob', configured: !!process.env.BLOB_READ_WRITE_TOKEN, error: String(e.message || e).slice(0, 200) };
      }

      // Anthropic
      if (!process.env.ANTHROPIC_API_KEY) {
        checks.anthropic = { ok: false, configured: false, error: 'ANTHROPIC_API_KEY not set' };
      } else if (deep) {
        try {
          const r = await callClaude({ user: 'Reply with the single word: OK', maxTokens: 10, jsonMode: false });
          checks.anthropic = { ok: /ok/i.test(r.text), configured: true, model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5', sample: r.text?.slice(0, 40) };
        } catch (e) {
          checks.anthropic = { ok: false, configured: true, error: String(e.message || e).slice(0, 200) };
        }
      } else {
        checks.anthropic = { ok: true, configured: true, model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5', note: 'key present (pass ?deep=1 to test call)' };
      }

      // Cron secret
      checks.cron = { ok: !!process.env.CRON_SECRET, configured: !!process.env.CRON_SECRET, endpoint: '/api/cron/label', schedule: '*/5 * * * *' };

      const allOk = Object.values(checks).every(c => c.ok);
      return json({ ok: allOk, status: allOk ? 'healthy' : 'degraded', checks, deep }, allOk ? 200 : 503);
    }

    if (p[0] === 'users' && !p[1]) {
      const err = requireAdmin(user); if (err) return err;
      const db = await getDb();
      const users = await db.collection('users').find({}).sort({ created_at: -1 }).toArray();
      return json({ users: users.map(u => ({ id: u.id, email: u.email, name: u.name, role: u.role, status: u.status })) });
    }
    if (p[0] === 'evaluators') {
      const err = requireAdmin(user); if (err) return err;
      const db = await getDb();
      const evs = await db.collection('users').find({ role: 'evaluator' }).toArray();
      const results = [];
      for (const e of evs) {
        const ai = await db.collection('ailabels').find({ reviewed_by: e.id, qa_verdict: { $ne: null } }).toArray();
        const humans = await db.collection('humananswers').find({ evaluator_id: e.id, review_verdict: { $ne: null } }).toArray();
        const items = [...ai.map(a => a.qa_verdict), ...humans.map(h => h.review_verdict)].filter(Boolean);
        const correct = items.filter(v => v === 'correct').length;
        const lockedEvals = await db.collection('evaluations').find({ evaluator_id: e.id, status: 'locked' }).toArray();
        // Total minutes of call audio this evaluator has completed (locked calls only).
        // duration_sec is set automatically at upload time from the real audio file; for
        // calls uploaded before this existed, backfill it here once and cache it.
        let totalSec = 0;
        for (const lev of lockedEvals) {
          const call = await db.collection('calls').findOne({ id: lev.call_id });
          if (!call) continue;
          const dur = await backfillDurationSec(db, call);
          totalSec += dur || 0;
        }
        results.push({ id: e.id, name: e.name, email: e.email, status: e.status, calls_evaluated: lockedEvals.length, accuracy: items.length ? Math.round((correct / items.length) * 100) : null, qa_count: items.length, minutes_evaluated: Math.round(totalSec / 60) });
      }
      return json({ evaluators: results });
    }
    if (p[0] === 'failures' && p[1] === 'overview') {
      const err = requireAdmin(user); if (err) return err;
      const db = await getDb();
      const fails = await db.collection('failureevents').find({}).toArray();
      const total_failures = fails.length;
      const byCall = {};
      fails.forEach(f => { byCall[f.call_id] = (byCall[f.call_id] || 0) + 1; });
      const callIds = Object.keys(byCall);
      const calls = callIds.length ? await db.collection('calls').find({ id: { $in: callIds } }).toArray() : [];
      const campaignIds = [...new Set(calls.map(c => c.campaign_id))];
      const campaigns = campaignIds.length ? await db.collection('campaigns').find({ id: { $in: campaignIds } }).toArray() : [];
      const evaluations = callIds.length ? await db.collection('evaluations').find({ call_id: { $in: callIds } }).toArray() : [];
      const rows = calls.map(c => {
        const campaign = campaigns.find(cp => cp.id === c.campaign_id);
        const ev = evaluations.find(e => e.call_id === c.id);
        return {
          call_id: c.id,
          external_id: c.external_id,
          campaign_id: c.campaign_id,
          campaign_name: campaign?.name || '—',
          failure_count: byCall[c.id],
          evaluation_id: ev?.id || null,
        };
      }).sort((a, b) => b.failure_count - a.failure_count);
      return json({ total_failures, calls: rows });
    }
    if (p[0] === 'campaigns' && !p[1]) {
      const err = requireAdmin(user); if (err) return err;
      const db = await getDb();
      const campaigns = await db.collection('campaigns').find({}).sort({ created_at: -1 }).toArray();
      const result = [];
      for (const c of campaigns) {
        const total = await db.collection('calls').countDocuments({ campaign_id: c.id });
        const ready = await db.collection('calls').countDocuments({ campaign_id: c.id, upload_status: 'ready' });
        const processing = await db.collection('calls').countDocuments({ campaign_id: c.id, upload_status: 'pending' });
        const callIds = (await db.collection('calls').find({ campaign_id: c.id }, { projection: { id: 1 } }).toArray()).map(x => x.id);
        const evaluated = callIds.length ? await db.collection('evaluations').countDocuments({ status: 'locked', call_id: { $in: callIds } }) : 0;
        result.push({ ...c, _id: undefined, total_calls: total, ready_calls: ready, processing_calls: processing, evaluated_calls: evaluated });
      }
      return json({ campaigns: result });
    }
    if (p[0] === 'campaigns' && p[1] && !p[2]) {
      const err = requireAdmin(user); if (err) return err;
      const db = await getDb();
      const c = await db.collection('campaigns').findOne({ id: p[1] });
      if (!c) return json({ error: 'not found' }, 404);
      const calls = await db.collection('calls').find({ campaign_id: c.id }).sort({ created_at: 1 }).toArray();
      const enriched = [];
      for (const call of calls) {
        const jc = await db.collection('jobcalls').findOne({ call_id: call.id });
        let evaluator = null;
        if (jc) {
          const job = await db.collection('jobs').findOne({ id: jc.job_id });
          if (job) {
            const ev = await db.collection('users').findOne({ id: job.evaluator_id });
            evaluator = ev ? { id: ev.id, name: ev.name, email: ev.email } : null;
          }
        }
        const evaluation = await db.collection('evaluations').findOne({ call_id: call.id });
        enriched.push({ ...call, _id: undefined, transcript_path: undefined, audio_path: undefined, assigned_to: evaluator, evaluation_status: evaluation?.status || null, evaluation_id: evaluation?.id || null });
      }
      return json({ campaign: { ...c, _id: undefined }, calls: enriched });
    }
    if (p[0] === 'campaigns' && p[1] && p[2] === 'insights') {
      const err = requireAdmin(user); if (err) return err;
      const db = await getDb();
      const calls = await db.collection('calls').find({ campaign_id: p[1] }).toArray();
      const callIds = calls.map(c => c.id);
      const ailabels = callIds.length ? await db.collection('ailabels').find({ call_id: { $in: callIds } }).toArray() : [];
      const humans = callIds.length ? await db.collection('humananswers').find({ call_id: { $in: callIds } }).toArray() : [];
      const fails = callIds.length ? await db.collection('failureevents').find({ call_id: { $in: callIds } }).toArray() : [];
      const aiDist = {};
      for (const m of AI_METRICS) {
        const items = ailabels.filter(l => l.metric_name === m.key);
        if (m.type === 'boolean') {
          aiDist[m.key] = { label: m.label, pass: items.filter(i => i.ai_value === true).length, fail: items.filter(i => i.ai_value === false).length, total: items.length };
        } else {
          const buckets = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
          items.forEach(i => { const v = Math.round(Number(i.ai_value)); if (v >= 1 && v <= 5) buckets[v] += 1; });
          aiDist[m.key] = { label: m.label, buckets, total: items.length };
        }
      }
      const humanDist = {};
      for (const m of [...HUMAN_METRICS, ...INDUSTRY_METRICS]) {
        const items = humans.filter(h => h.metric_name === m.key);
        if (m.type === 'passfail') {
          humanDist[m.key] = { label: m.label, pass: items.filter(i => i.value === 'pass').length, fail: items.filter(i => i.value === 'fail').length, total: items.length };
        } else {
          const buckets = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
          items.forEach(i => { const v = Number(i.value); if (v >= 1 && v <= 5) buckets[v] += 1; });
          humanDist[m.key] = { label: m.label, buckets, total: items.length };
        }
      }
      const failuresByType = {};
      fails.forEach(f => { failuresByType[f.root_failure_type] = (failuresByType[f.root_failure_type] || 0) + 1; });
      return json({ ai: aiDist, human: humanDist, failures_by_type: failuresByType, total_failures: fails.length, total_calls: calls.length });
    }

    if (p[0] === 'campaigns' && p[1] && p[2] === 'export') {
      const err = requireAdmin(user); if (err) return err;
      const XLSX = await import('xlsx');
      const db = await getDb();
      const campaign = await db.collection('campaigns').findOne({ id: p[1] });
      if (!campaign) return json({ error: 'not found' }, 404);
      const calls = await db.collection('calls').find({ campaign_id: p[1] }).sort({ created_at: 1 }).toArray();
      const callIds = calls.map(c => c.id);
      const ailabels = callIds.length ? await db.collection('ailabels').find({ call_id: { $in: callIds } }).toArray() : [];
      const humans = callIds.length ? await db.collection('humananswers').find({ call_id: { $in: callIds } }).toArray() : [];
      const fails = callIds.length ? await db.collection('failureevents').find({ call_id: { $in: callIds } }).toArray() : [];
      const evaluations = callIds.length ? await db.collection('evaluations').find({ call_id: { $in: callIds } }).toArray() : [];
      const jobcalls = callIds.length ? await db.collection('jobcalls').find({ call_id: { $in: callIds } }).toArray() : [];
      const jobIds = [...new Set(jobcalls.map(jc => jc.job_id))];
      const jobs = jobIds.length ? await db.collection('jobs').find({ id: { $in: jobIds } }).toArray() : [];
      const evaluatorIds = [...new Set(jobs.map(j => j.evaluator_id))];
      const evaluators = evaluatorIds.length ? await db.collection('users').find({ id: { $in: evaluatorIds } }).toArray() : [];

      // ---- Sheet 1: one row per call — human/industry metrics + AI verdicts, flattened ----
      const callRows = calls.map(call => {
        const jc = jobcalls.find(x => x.call_id === call.id);
        const job = jc ? jobs.find(j => j.id === jc.job_id) : null;
        const evaluator = job ? evaluators.find(e => e.id === job.evaluator_id) : null;
        const ev = evaluations.find(e => e.call_id === call.id);
        const row = {
          call_id: call.external_id,
          labeling_status: call.upload_status,
          assigned_to: evaluator ? `${evaluator.name} <${evaluator.email}>` : '',
          evaluation_status: ev?.status || 'not started',
          time_spent_sec: ev?.time_spent_sec ?? '',
        };
        for (const m of HUMAN_METRICS) {
          const a = humans.find(h => h.call_id === call.id && h.metric_name === m.key);
          row[`human_${m.key}`] = a ? a.value : '';
        }
        if (campaign.needs_industry_review) {
          for (const m of INDUSTRY_METRICS) {
            const a = humans.find(h => h.call_id === call.id && h.metric_name === m.key);
            row[`industry_${m.key}`] = a ? a.value : '';
          }
        }
        if (campaign.needs_ai_review) {
          for (const m of AI_METRICS) {
            const a = ailabels.find(l => l.call_id === call.id && l.metric_name === m.key);
            row[`ai_${m.key}_value`] = a ? a.ai_value : '';
            row[`ai_${m.key}_verdict`] = a?.evaluator_verdict || '';
          }
        }
        const callFailures = fails.filter(f => f.call_id === call.id);
        row.failure_count = callFailures.length;
        row.failure_summary = callFailures.map(f => `${f.root_failure_type} / ${f.root_failure_subtype} (turn ${f.root_failure_turn})`).join('; ');
        return row;
      });

      // ---- Sheet 2: one row per failure event — every field the evaluator filled in ----
      const failureRows = fails.map(f => {
        const call = calls.find(c => c.id === f.call_id);
        return {
          call_id: call?.external_id || f.call_id,
          failure_event_id: f.failure_event_id,
          root_failure_type: f.root_failure_type,
          root_failure_subtype: f.root_failure_subtype,
          root_failure_turn: f.root_failure_turn,
          cascade_depth: f.cascade_depth,
          cascade_turn_ids: f.cascade_turn_ids,
          caller_triggered: f.caller_triggered ? 'Yes' : 'No',
          recovery_attempted: f.recovery_attempted ? 'Yes' : 'No',
          recovery_type: f.recovery_type || '',
          recovery_outcome: f.recovery_outcome || '',
          failure_surfaced_to_caller: f.failure_surfaced_to_caller ? 'Yes' : 'No',
          caller_sentiment_shift: f.caller_sentiment_shift || '',
          policy_gap_or_violation: f.policy_gap_or_violation || '',
          annotator_confidence: f.annotator_confidence || '',
          vertical_context: f.vertical_context || '',
        };
      });

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(callRows), 'Calls');
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(failureRows), 'Failures');
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
      const safeName = (campaign.name || 'campaign').replace(/[^a-z0-9_-]+/gi, '_');
      return new NextResponse(buf, {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="${safeName}_export.xlsx"`,
        },
      });
    }

    if (p[0] === 'jobs' && !p[1]) {
      const err = requireAuth(user); if (err) return err;
      const db = await getDb();
      const query = user.role === 'admin' ? {} : { evaluator_id: user.id };
      const jobs = await db.collection('jobs').find(query).sort({ created_at: -1 }).toArray();
      const enriched = [];
      for (const j of jobs) {
        const jcs = await db.collection('jobcalls').find({ job_id: j.id }).toArray();
        const callIds = jcs.map(x => x.call_id);
        const total = callIds.length;
        const locked = callIds.length ? await db.collection('evaluations').countDocuments({ call_id: { $in: callIds }, evaluator_id: j.evaluator_id, status: 'locked' }) : 0;
        const inProg = callIds.length ? await db.collection('evaluations').countDocuments({ call_id: { $in: callIds }, evaluator_id: j.evaluator_id, status: 'in_progress' }) : 0;
        const campaign = await db.collection('campaigns').findOne({ id: j.campaign_id });
        const ev = await db.collection('users').findOne({ id: j.evaluator_id });
        enriched.push({ ...j, _id: undefined, total_calls: total, locked_calls: locked, in_progress: inProg, campaign_name: campaign?.name, evaluator_name: ev?.name || ev?.email });
      }
      return json({ jobs: enriched });
    }
    if (p[0] === 'jobs' && p[1] && !p[2]) {
      const err = requireAuth(user); if (err) return err;
      const db = await getDb();
      const job = await db.collection('jobs').findOne({ id: p[1] });
      if (!job) return json({ error: 'not found' }, 404);
      if (user.role !== 'admin' && job.evaluator_id !== user.id) return json({ error: 'forbidden' }, 403);
      const jcs = await db.collection('jobcalls').find({ job_id: job.id }).toArray();
      const callIds = jcs.map(x => x.call_id);
      const calls = await db.collection('calls').find({ id: { $in: callIds } }).toArray();
      const enriched = [];
      for (const c of calls) {
        const evaluation = await db.collection('evaluations').findOne({ call_id: c.id, evaluator_id: job.evaluator_id });
        enriched.push({ ...c, _id: undefined, transcript_path: undefined, audio_path: undefined, evaluation_status: evaluation?.status || null, evaluation_id: evaluation?.id || null });
      }
      const campaign = await db.collection('campaigns').findOne({ id: job.campaign_id });
      return json({ job: { ...job, _id: undefined }, calls: enriched, campaign: campaign ? { ...campaign, _id: undefined } : null });
    }

    if (p[0] === 'calls' && p[1] && p[2] === 'audio') {
      const err = requireAuth(user); if (err) return err;
      const db = await getDb();
      const call = await db.collection('calls').findOne({ id: p[1] });
      if (!call || !call.audio_url) return json({ error: 'not found' }, 404);
      return NextResponse.redirect(call.audio_url, 302);
    }
    if (p[0] === 'calls' && p[1] && !p[2]) {
      const err = requireAuth(user); if (err) return err;
      const db = await getDb();
      const call = await db.collection('calls').findOne({ id: p[1] });
      if (!call) return json({ error: 'not found' }, 404);
      const campaign = await db.collection('campaigns').findOne({ id: call.campaign_id });
      const ailabels = await db.collection('ailabels').find({ call_id: call.id }).toArray();
      const transcript = call.transcript_url ? await fetchText(call.transcript_url).catch(() => '') : '';
      return json({
        call: { ...call, _id: undefined },
        campaign: campaign ? { ...campaign, _id: undefined } : null,
        ailabels: ailabels.map(a => ({ ...a, _id: undefined })),
        transcript,
      });
    }

    // Vercel Cron endpoint — hit by Vercel on schedule (see vercel.json)
    // Also invocable manually via Authorization: Bearer CRON_SECRET
    if (p[0] === 'cron' && p[1] === 'label') {
      const authHeader = request.headers.get('authorization') || '';
      if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
        return json({ error: 'unauthorized' }, 401);
      }
      const db = await getDb();
      // Cron now runs every 5 min instead of every 1 min (see vercel.json) — each wake keeps
      // the Neon compute awake, so fewer, less-frequent wakes let it actually scale to zero
      // between runs. To compensate, each wake works through as much of the backlog as it
      // safely can within the function's time budget, instead of a tiny fixed batch of 3.
      const TIME_BUDGET_MS = 4 * 60 * 1000; // leave ~1 min headroom under maxDuration: 300
      const CHUNK_SIZE = Number(process.env.LABEL_BATCH_SIZE || 5);
      const startedAt = Date.now();
      const results = [];
      while (Date.now() - startedAt < TIME_BUDGET_MS) {
        const chunk = await db.collection('calls').find({ upload_status: 'pending' }).limit(CHUNK_SIZE).toArray();
        if (chunk.length === 0) break; // backlog cleared — stop early, no point burning more compute
        for (const c of chunk) {
          if (Date.now() - startedAt >= TIME_BUDGET_MS) break;
          try { await runAILabeling(c.id); results.push({ id: c.id, ok: true }); }
          catch (e) { results.push({ id: c.id, ok: false, error: String(e).slice(0, 200) }); }
        }
      }
      return json({ processed: results.length, results });
    }

    if (p[0] === 'evaluations' && p[1] && !p[2]) {
      const err = requireAuth(user); if (err) return err;
      const db = await getDb();
      const ev = await db.collection('evaluations').findOne({ id: p[1] });
      if (!ev) return json({ error: 'not found' }, 404);
      if (user.role !== 'admin' && ev.evaluator_id !== user.id) return json({ error: 'forbidden' }, 403);
      const humans = await db.collection('humananswers').find({ evaluation_id: ev.id }).toArray();
      const fails = await db.collection('failureevents').find({ evaluation_id: ev.id }).toArray();
      const ailabels = await db.collection('ailabels').find({ call_id: ev.call_id }).toArray();
      return json({
        evaluation: { ...ev, _id: undefined },
        human_answers: humans.map(h => ({ ...h, _id: undefined })),
        failure_events: fails.map(f => ({ ...f, _id: undefined })),
        ailabels: ailabels.map(a => ({ ...a, _id: undefined })),
      });
    }

    return json({ error: 'not found', path: p }, 404);
  } catch (e) {
    console.error('GET error', e);
    return json({ error: String(e.message || e) }, 500);
  }
}

export async function POST(request) {
  const { pathname } = new URL(request.url);
  const p = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const user = await getSessionUser();
  try {
    if (p[0] === 'auth' && p[1] === 'login') {
      const body = await request.json();
      const { email, name, role, password } = body;
      if (!email) return json({ error: 'email required' }, 400);
      if (!password) return json({ error: 'password required' }, 400);
      const db = await getDb();
      let u = await db.collection('users').findOne({ email: email.toLowerCase() });
      if (!u) {
        const count = await db.collection('users').countDocuments();
        if (count > 0) return json({ error: 'account not found — ask your admin to add you' }, 404);
        // First-ever user: self-registers as admin with the password they just chose.
        u = { id: uuidv4(), email: email.toLowerCase(), name: name || email.split('@')[0], role: 'admin', status: 'active', password_hash: hashPassword(password), created_at: new Date() };
        await db.collection('users').insertOne(u);
      } else {
        if (!u.password_hash) {
          // Legacy account created before password support existed — claim it
          // with whatever password is entered now, instead of locking it out.
          await db.collection('users').updateOne({ id: u.id }, { $set: { password_hash: hashPassword(password) } });
        } else if (!verifyPassword(password, u.password_hash)) {
          return json({ error: 'incorrect password' }, 401);
        }
      }
      const c = await cookies();
      c.set('vep_uid', u.id, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30, secure: process.env.NODE_ENV === 'production' });
      return json({ user: { id: u.id, email: u.email, name: u.name, role: u.role } });
    }
    if (p[0] === 'auth' && p[1] === 'logout') {
      const c = await cookies();
      c.delete('vep_uid');
      return json({ ok: true });
    }
    if (p[0] === 'auth' && p[1] === 'switch') {
      const err = requireAdmin(user); if (err) return err;
      const body = await request.json();
      const db = await getDb();
      const target = await db.collection('users').findOne({ id: body.user_id });
      if (!target) return json({ error: 'user not found' }, 404);
      const c = await cookies();
      c.set('vep_uid', target.id, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 30, secure: process.env.NODE_ENV === 'production' });
      return json({ user: { id: target.id, email: target.email, name: target.name, role: target.role } });
    }

    if (p[0] === 'users' && p[1] && !p[2]) {
      const err = requireAdmin(user); if (err) return err;
      const body = await request.json();
      const db = await getDb();
      const updates = {};
      if (body.role && ['admin', 'evaluator'].includes(body.role)) updates.role = body.role;
      if (body.status && ['active', 'inactive'].includes(body.status)) updates.status = body.status;
      if (body.name) updates.name = body.name;
      if (body.password) updates.password_hash = hashPassword(body.password);
      if (Object.keys(updates).length === 0) return json({ error: 'no updates' }, 400);
      await db.collection('users').updateOne({ id: p[1] }, { $set: updates });
      const u = await db.collection('users').findOne({ id: p[1] });
      return json({ user: { id: u.id, email: u.email, name: u.name, role: u.role, status: u.status } });
    }

    if (p[0] === 'users' && !p[1]) {
      const err = requireAdmin(user); if (err) return err;
      const body = await request.json();
      if (!body.email) return json({ error: 'email required' }, 400);
      if (!body.password) return json({ error: 'password required' }, 400);
      const db = await getDb();
      const existing = await db.collection('users').findOne({ email: body.email.toLowerCase() });
      if (existing) return json({ error: 'user exists', user: { id: existing.id, email: existing.email, role: existing.role } }, 400);
      const u = { id: uuidv4(), email: body.email.toLowerCase(), name: body.name || body.email.split('@')[0], role: body.role === 'admin' ? 'admin' : 'evaluator', status: 'active', password_hash: hashPassword(body.password), created_at: new Date() };
      await db.collection('users').insertOne(u);
      return json({ user: { id: u.id, email: u.email, name: u.name, role: u.role, status: u.status } });
    }

    if (p[0] === 'blob' && p[1] === 'upload-token') {
      const err = requireAdmin(user); if (err) return err;
      const { handleUpload } = await import('@vercel/blob/client');
      const body = await request.json();
      try {
        const jsonResponse = await handleUpload({
          body,
          request,
          onBeforeGenerateToken: async () => ({
            allowedContentTypes: ['application/zip', 'application/x-zip-compressed', 'application/octet-stream'],
            maximumSizeInBytes: 500 * 1024 * 1024, // 500 MB
            addRandomSuffix: true,
            tokenPayload: JSON.stringify({ uid: user.id }),
          }),
          onUploadCompleted: async () => {},
        });
        return NextResponse.json(jsonResponse);
      } catch (e) {
        return json({ error: String(e.message || e) }, 400);
      }
    }

    if (p[0] === 'campaigns' && p[1] && p[2] === 'review-flags') {
      const err = requireAdmin(user); if (err) return err;
      const body = await request.json();
      const db = await getDb();
      const updates = {};
      if (typeof body.needs_ai_review === 'boolean') updates.needs_ai_review = body.needs_ai_review;
      if (typeof body.needs_industry_review === 'boolean') updates.needs_industry_review = body.needs_industry_review;
      if (Object.keys(updates).length === 0) return json({ error: 'no updates' }, 400);
      await db.collection('campaigns').updateOne({ id: p[1] }, { $set: updates });
      const c = await db.collection('campaigns').findOne({ id: p[1] });
      return json({ campaign: { ...c, _id: undefined } });
    }

    if (p[0] === 'campaigns' && !p[1]) {
      const err = requireAdmin(user); if (err) return err;
      // Accept either legacy multipart (small zips) OR new JSON with zip_url (client-direct upload).
      const ct = request.headers.get('content-type') || '';
      let name, agent_name, vertical, agent_prompt, zipBuf, zipBlobUrl, needs_ai_review, needs_industry_review;
      if (ct.includes('application/json')) {
        const body = await request.json();
        name = body.name; agent_name = body.agent_name; vertical = body.vertical || '';
        agent_prompt = body.agent_prompt || '';
        needs_ai_review = !!body.needs_ai_review;
        needs_industry_review = !!body.needs_industry_review;
        zipBlobUrl = body.zip_url;
        if (!zipBlobUrl) return json({ error: 'zip_url required' }, 400);
        const r = await fetch(zipBlobUrl);
        if (!r.ok) return json({ error: `failed to fetch zip blob: ${r.status}` }, 400);
        zipBuf = Buffer.from(await r.arrayBuffer());
      } else {
        const form = await request.formData();
        name = form.get('name'); agent_name = form.get('agent_name'); vertical = form.get('vertical') || '';
        agent_prompt = form.get('agent_prompt') || '';
        needs_ai_review = form.get('needs_ai_review') === 'true';
        needs_industry_review = form.get('needs_industry_review') === 'true';
        const promptFile = form.get('agent_prompt_file');
        const zipFile = form.get('zip');
        if (promptFile && promptFile instanceof File && promptFile.size > 0) agent_prompt = await promptFile.text();
        if (!(zipFile instanceof File) || zipFile.size === 0) return json({ error: 'zip file or zip_url required' }, 400);
        zipBuf = Buffer.from(await zipFile.arrayBuffer());
      }
      if (!name || !agent_name) return json({ error: 'name and agent_name required' }, 400);
      if (!agent_prompt) return json({ error: 'agent_prompt required' }, 400);

      const db = await getDb();
      const campaign = { id: uuidv4(), name: String(name), agent_name: String(agent_name), agent_prompt: String(agent_prompt), vertical: String(vertical), jtbd_summary: '', needs_ai_review, needs_industry_review, created_by: user.id, status: 'active', created_at: new Date() };
      await db.collection('campaigns').insertOne(campaign);

      // Extract ZIP fully in memory. NO local filesystem writes anywhere.
      const archive = new unzipper(zipBuf);
      const entries = archive.getEntries();

      const callMap = {};
      for (const entry of entries) {
        if (entry.isDirectory) continue;
        const parts = entry.entryName.split('/').filter(Boolean);
        if (parts.length < 2) continue;
        if (parts[0].startsWith('__MACOSX') || parts[parts.length - 1].startsWith('._')) continue;
        const folder = parts[0];
        const fname = parts[parts.length - 1].toLowerCase();
        if (!callMap[folder]) callMap[folder] = {};
        const ext = Object.keys(AUDIO_EXT_MIME).find(e => fname.endsWith(e));
        // Accept any single .txt file as the transcript, not just an exact "transcript.txt" match —
        // some exports name it differently per call.
        if (ext) callMap[folder].audio = entry;
        else if (fname.endsWith('.txt')) callMap[folder].transcript = entry;
      }

      const createdCalls = [];
      const skippedFolders = [];
      for (const [folder, files] of Object.entries(callMap)) {
        if (!files.audio || !files.transcript) { skippedFolders.push(folder); continue; }
        const callId = uuidv4();
        const audioFname = files.audio.entryName.toLowerCase();
        const audioExt = Object.keys(AUDIO_EXT_MIME).find(e => audioFname.endsWith(e)) || '.mp3';
        const audioMime = AUDIO_EXT_MIME[audioExt] || 'audio/mpeg';
        // In-memory extraction to Buffer, then upload straight to Vercel Blob.
        const audioBuf = files.audio.getData();
        const transBuf = files.transcript.getData();
        // Read the real duration straight from the in-memory audio buffer — no extra fetch needed.
        const duration_sec = await getAudioDurationSec(audioBuf, audioMime);
        const audioKey = `campaigns/${campaign.id}/${callId}${audioExt}`;
        const transKey = `campaigns/${campaign.id}/${callId}.txt`;
        const audio_url = await uploadBuffer(audioKey, audioBuf, audioMime);
        const transcript_url = await uploadBuffer(transKey, transBuf, 'text/plain; charset=utf-8');
        const call = { id: callId, campaign_id: campaign.id, external_id: folder, audio_url, transcript_url, upload_status: 'pending', duration_sec, created_at: new Date() };
        await db.collection('calls').insertOne(call);
        createdCalls.push(callId);
      }

      // JTBD is one cheap Claude call — inline. Per-call AI labeling runs via Vercel Cron.
      try {
        const jtbd = await generateJTBD(campaign.agent_prompt);
        if (jtbd) await db.collection('campaigns').updateOne({ id: campaign.id }, { $set: { jtbd_summary: jtbd } });
      } catch (e) { console.error('JTBD err', e); }

      // Surface it loudly if folders were found but couldn't be turned into calls —
      // this used to fail completely silently (campaign created, 0 calls, no explanation).
      const warning = skippedFolders.length > 0
        ? `${skippedFolders.length} folder(s) were found in the zip but skipped — each folder needs exactly one audio file (.mp3/.wav/.mp4/.m4a/.aac/.ogg/.flac) and one .txt transcript file. Skipped: ${skippedFolders.slice(0, 5).join(', ')}${skippedFolders.length > 5 ? '…' : ''}`
        : null;
      return json({ campaign: { ...campaign, _id: undefined }, calls_created: createdCalls.length, folders_found: Object.keys(callMap).length, warning });
    }

    if (p[0] === 'jobs' && !p[1]) {
      const err = requireAdmin(user); if (err) return err;
      const body = await request.json();
      const { campaign_id, evaluator_id, call_ids, name } = body;
      if (!campaign_id || !evaluator_id || !Array.isArray(call_ids) || call_ids.length === 0) return json({ error: 'campaign_id, evaluator_id, call_ids required' }, 400);
      const db = await getDb();
      const ev = await db.collection('users').findOne({ id: evaluator_id, role: 'evaluator' });
      if (!ev) return json({ error: 'evaluator not found' }, 404);
      const existing = await db.collection('jobcalls').find({ call_id: { $in: call_ids } }).toArray();
      const already = new Set(existing.map(e => e.call_id));
      const fresh = call_ids.filter(id => !already.has(id));
      if (fresh.length === 0) return json({ error: 'all calls already assigned' }, 400);
      const job = { id: uuidv4(), campaign_id, evaluator_id, name: name || `Job ${new Date().toISOString().slice(0, 16)}`, status: 'assigned', created_at: new Date() };
      await db.collection('jobs').insertOne(job);
      await db.collection('jobcalls').insertMany(fresh.map(cid => ({ job_id: job.id, call_id: cid })));
      return json({ job: { ...job, _id: undefined }, assigned: fresh.length });
    }

    if (p[0] === 'evaluations' && p[1] === 'start') {
      const err = requireAuth(user); if (err) return err;
      const body = await request.json();
      const { call_id, job_id } = body;
      const db = await getDb();
      const jc = await db.collection('jobcalls').findOne({ job_id, call_id });
      if (!jc) return json({ error: 'call not in job' }, 404);
      const job = await db.collection('jobs').findOne({ id: job_id });
      if (!job || (user.role !== 'admin' && job.evaluator_id !== user.id)) return json({ error: 'forbidden' }, 403);
      let ev = await db.collection('evaluations').findOne({ call_id, job_id, evaluator_id: job.evaluator_id });
      if (!ev) {
        const call = await db.collection('calls').findOne({ id: call_id });
        const campaign = call ? await db.collection('campaigns').findOne({ id: call.campaign_id }) : null;
        ev = { id: uuidv4(), call_id, job_id, evaluator_id: job.evaluator_id, status: 'in_progress', ai_review_complete: !campaign?.needs_ai_review, human_metrics_complete: false, failure_events_complete: false, started_at: new Date(), locked_at: null };
        await db.collection('evaluations').insertOne(ev);
      }
      return json({ evaluation: { ...ev, _id: undefined } });
    }

    if (p[0] === 'evaluations' && p[1] && p[2] === 'ai-verdict') {
      const err = requireAuth(user); if (err) return err;
      const body = await request.json();
      const { ailabel_id, verdict } = body;
      const db = await getDb();
      const ev = await db.collection('evaluations').findOne({ id: p[1] });
      if (!ev) return json({ error: 'not found' }, 404);
      if (user.role !== 'admin' && ev.evaluator_id !== user.id) return json({ error: 'forbidden' }, 403);
      await db.collection('ailabels').updateOne({ id: ailabel_id, call_id: ev.call_id }, { $set: { evaluator_verdict: verdict, reviewed_by: ev.evaluator_id, reviewed_at: new Date() } });
      const remaining = await db.collection('ailabels').countDocuments({ call_id: ev.call_id, evaluator_verdict: null });
      await db.collection('evaluations').updateOne({ id: ev.id }, { $set: { ai_review_complete: remaining === 0 } });
      return json({ ok: true, ai_review_complete: remaining === 0 });
    }

    if (p[0] === 'evaluations' && p[1] && p[2] === 'human-answer') {
      const err = requireAuth(user); if (err) return err;
      const body = await request.json();
      const { metric_name, value } = body;
      const db = await getDb();
      const ev = await db.collection('evaluations').findOne({ id: p[1] });
      if (!ev) return json({ error: 'not found' }, 404);
      if (user.role !== 'admin' && ev.evaluator_id !== user.id) return json({ error: 'forbidden' }, 403);
      const existing = await db.collection('humananswers').findOne({ evaluation_id: ev.id, metric_name });
      if (existing) {
        await db.collection('humananswers').updateOne({ id: existing.id }, { $set: { value, updated_at: new Date() } });
      } else {
        await db.collection('humananswers').insertOne({ id: uuidv4(), call_id: ev.call_id, job_id: ev.job_id, evaluator_id: ev.evaluator_id, evaluation_id: ev.id, metric_name, value, review_verdict: null, reviewed_by: null, reviewed_at: null, created_at: new Date() });
      }
      const call = await db.collection('calls').findOne({ id: ev.call_id });
      const campaign = await db.collection('campaigns').findOne({ id: call.campaign_id });
      const required = [...HUMAN_METRICS.map(m => m.key), ...(campaign?.vertical ? INDUSTRY_METRICS.map(m => m.key) : [])];
      const answered = await db.collection('humananswers').find({ evaluation_id: ev.id }).toArray();
      const answeredSet = new Set(answered.map(a => a.metric_name));
      const complete = required.every(k => answeredSet.has(k));
      await db.collection('evaluations').updateOne({ id: ev.id }, { $set: { human_metrics_complete: complete } });
      return json({ ok: true, human_metrics_complete: complete });
    }

    if (p[0] === 'evaluations' && p[1] && p[2] === 'failure-event') {
      const err = requireAuth(user); if (err) return err;
      const body = await request.json();
      const db = await getDb();
      const ev = await db.collection('evaluations').findOne({ id: p[1] });
      if (!ev) return json({ error: 'not found' }, 404);
      if (user.role !== 'admin' && ev.evaluator_id !== user.id) return json({ error: 'forbidden' }, 403);
      const count = await db.collection('failureevents').countDocuments({ evaluation_id: ev.id });
      const fe = {
        id: uuidv4(), call_id: ev.call_id, job_id: ev.job_id, evaluator_id: ev.evaluator_id, evaluation_id: ev.id,
        failure_event_id: `${ev.call_id.slice(0, 8)}-${count + 1}`,
        root_failure_turn: Number(body.root_failure_turn) || 0,
        root_failure_type: body.root_failure_type,
        root_failure_subtype: body.root_failure_subtype,
        caller_triggered: !!body.caller_triggered,
        cascade_depth: Number(body.cascade_depth) || 0,
        cascade_turn_ids: body.cascade_turn_ids || '',
        recovery_attempted: !!body.recovery_attempted,
        recovery_type: body.recovery_type || null,
        recovery_outcome: body.recovery_outcome || null,
        failure_surfaced_to_caller: !!body.failure_surfaced_to_caller,
        caller_sentiment_shift: body.caller_sentiment_shift || null,
        policy_gap_or_violation: body.policy_gap_or_violation || 'N/A',
        vertical_context: body.vertical_context || '',
        annotator_mode: 'human',
        annotator_confidence: body.annotator_confidence || 'Medium',
        created_at: new Date(),
      };
      await db.collection('failureevents').insertOne(fe);
      await db.collection('evaluations').updateOne({ id: ev.id }, { $set: { failure_events_complete: true } });
      return json({ failure_event: { ...fe, _id: undefined } });
    }

    if (p[0] === 'evaluations' && p[1] && p[2] === 'mark-no-failures') {
      const err = requireAuth(user); if (err) return err;
      const db = await getDb();
      const ev = await db.collection('evaluations').findOne({ id: p[1] });
      if (!ev) return json({ error: 'not found' }, 404);
      if (user.role !== 'admin' && ev.evaluator_id !== user.id) return json({ error: 'forbidden' }, 403);
      await db.collection('evaluations').updateOne({ id: ev.id }, { $set: { failure_events_complete: true } });
      return json({ ok: true });
    }

    if (p[0] === 'evaluations' && p[1] && p[2] === 'lock') {
      const err = requireAuth(user); if (err) return err;
      const db = await getDb();
      const ev = await db.collection('evaluations').findOne({ id: p[1] });
      if (!ev) return json({ error: 'not found' }, 404);
      if (user.role !== 'admin' && ev.evaluator_id !== user.id) return json({ error: 'forbidden' }, 403);
      // Re-check the AI-review requirement fresh (rather than trusting ev.ai_review_complete,
      // which was only a snapshot taken when the evaluation started) — the campaign's
      // needs_ai_review flag can be toggled at any time, even mid-evaluation.
      const call = await db.collection('calls').findOne({ id: ev.call_id });
      const campaign = call ? await db.collection('campaigns').findOne({ id: call.campaign_id }) : null;
      let aiReviewOk = true;
      if (campaign?.needs_ai_review) {
        const remaining = await db.collection('ailabels').countDocuments({ call_id: ev.call_id, evaluator_verdict: null });
        aiReviewOk = remaining === 0;
      }
      if (!aiReviewOk || !ev.human_metrics_complete || !ev.failure_events_complete) return json({ error: 'not all passes complete' }, 400);
      const timeSpent = ev.started_at ? Math.round((Date.now() - new Date(ev.started_at).getTime()) / 1000) : 0;
      await db.collection('evaluations').updateOne({ id: ev.id }, { $set: { status: 'locked', locked_at: new Date(), time_spent_sec: timeSpent, ai_review_complete: aiReviewOk } });
      return json({ ok: true });
    }

    if (p[0] === 'evaluations' && p[1] && p[2] === 'unlock') {
      const err = requireAdmin(user); if (err) return err;
      const db = await getDb();
      const ev = await db.collection('evaluations').findOne({ id: p[1] });
      if (!ev) return json({ error: 'not found' }, 404);
      // Unlocking never touches human answers or failure events — those are separate
      // rows keyed by evaluation id and are untouched by this. It just reopens the call
      // for editing (e.g. so a newly-required AI review pass can be completed).
      await db.collection('evaluations').updateOne({ id: ev.id }, { $set: { status: 'in_progress', locked_at: null } });
      return json({ ok: true });
    }

    if (p[0] === 'qa' && p[1] === 'human-answer') {
      const err = requireAdmin(user); if (err) return err;
      const body = await request.json();
      const db = await getDb();
      await db.collection('humananswers').updateOne({ id: body.answer_id }, { $set: { review_verdict: body.verdict, reviewed_by: user.id, reviewed_at: new Date() } });
      return json({ ok: true });
    }
    if (p[0] === 'qa' && p[1] === 'ai-verdict') {
      const err = requireAdmin(user); if (err) return err;
      const body = await request.json();
      const db = await getDb();
      await db.collection('ailabels').updateOne({ id: body.ailabel_id }, { $set: { qa_verdict: body.verdict, qa_reviewed_by: user.id, qa_reviewed_at: new Date() } });
      return json({ ok: true });
    }

    return json({ error: 'not found', path: p }, 404);
  } catch (e) {
    console.error('POST error', e);
    return json({ error: String(e.message || e) }, 500);
  }
}

export async function DELETE(request) {
  const { pathname } = new URL(request.url);
  const p = pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const user = await getSessionUser();
  try {
    if (p[0] === 'users' && p[1] && !p[2]) {
      const err = requireAdmin(user); if (err) return err;
      const db = await getDb();
      if (p[1] === user.id) return json({ error: "you can't delete your own account while logged in as them" }, 400);
      const target = await db.collection('users').findOne({ id: p[1] });
      if (!target) return json({ error: 'user not found' }, 404);
      if (target.role === 'admin') {
        const adminCount = await db.collection('users').countDocuments({ role: 'admin' });
        if (adminCount <= 1) return json({ error: 'cannot delete the last remaining admin' }, 400);
      }
      await db.collection('users').deleteOne({ id: p[1] });
      return json({ ok: true });
    }

    return json({ error: 'not found', path: p }, 404);
  } catch (e) {
    console.error('DELETE error', e);
    return json({ error: String(e.message || e) }, 500);
  }
}
