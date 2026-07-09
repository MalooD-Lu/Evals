# Deploying to Vercel

This app is deployment-ready for Vercel. Follow these steps:

## 1. Push to GitHub

```bash
git init && git add . && git commit -m "initial"
gh repo create voice-eval --private --source=. --push
```

## 2. Create Vercel project

1. Go to https://vercel.com/new
2. Import your GitHub repo
3. Framework preset: **Next.js** (auto-detected)
4. Don't deploy yet — set env vars first (next step)

## 3. Add integrations & env vars

### Neon Postgres (Serverless)
1. Create a project at https://console.neon.tech (or via **Vercel Storage → Create Database → Neon**)
2. Copy the **pooled** connection string. Add to Vercel env vars:
   - `DATABASE_URL` = `postgres://...?sslmode=require`
   - `DB_NAME` = `voice_eval_platform` (informational; unused by Postgres driver)

Tables are auto-created on first request. The schema uses one table per "collection" with a JSONB `data` column; indexes are created on hot query paths (email, campaign_id, call_id, etc.). No migrations required for MVP.

### Anthropic (Claude)
1. Get an API key at https://console.anthropic.com/settings/keys
2. Add to Vercel env vars:
   - `ANTHROPIC_API_KEY` = `sk-ant-...`

### Vercel Blob (audio & transcript storage)
1. In your Vercel project, go to **Storage → Create Database → Blob**
2. Vercel auto-populates `BLOB_READ_WRITE_TOKEN` in your project's env vars — no manual setup needed.

### Cron secret
1. Add `CRON_SECRET` env var = any long random string (e.g. `openssl rand -hex 32`).
2. Vercel will automatically send this as `Authorization: Bearer <CRON_SECRET>` when triggering the cron endpoint.

## 4. Deploy

Click **Deploy**. First user to sign in becomes admin.

## 5. What runs where

- **Uploads**: audio/transcripts stored in **Vercel Blob**, referenced by URL in MongoDB
- **AI labeling**: Vercel Cron hits `/api/cron/label` every minute, processing 3 pending calls per run (configurable via `LABEL_BATCH_SIZE`)
- **JTBD summary**: generated inline during campaign creation (single Claude call, ~2s)
- **Audio playback**: `/api/calls/:id/audio` 302-redirects to the public Blob URL

## 6. Function timeouts

`vercel.json` sets `maxDuration: 300` for the API route. This requires Vercel **Pro** ($20/mo) or higher. On the Hobby plan, functions cap at **60s** — which is enough for JTBD + 1-2 labels but risky for larger zip uploads. Recommendations:
- **Hobby**: keep `LABEL_BATCH_SIZE=1` and upload small zips
- **Pro/Enterprise**: bump `LABEL_BATCH_SIZE` to 5-10

## 7. Cron schedule tuning

`vercel.json` runs the label job every minute (`* * * * *`). Vercel Hobby plan limits crons to **1/day**. Pro allows unlimited. If on Hobby, either:
- Upgrade to Pro
- Or replace Vercel Cron with **Upstash QStash** (free tier: 500 requests/day) and POST to `/api/cron/label` from there

## Files not needed in production

- `/app/.env` (local dev only) — Vercel uses its own env vars
- `/app/uploads/` (local dev only) — files go to Vercel Blob in prod

## Nothing else Emergent-specific remains.

Removed:
- ~~`EMERGENT_LLM_KEY`~~ → replaced with `ANTHROPIC_API_KEY`
- ~~`https://integrations.emergentagent.com/...`~~ → replaced with `https://api.anthropic.com/v1/messages`
- ~~local `/app/uploads` file storage~~ → replaced with Vercel Blob
- ~~fire-and-forget labeling~~ → replaced with Vercel Cron polling
- ~~MongoDB~~ → replaced with **Neon Postgres** (JSONB tables via `@neondatabase/serverless`)
