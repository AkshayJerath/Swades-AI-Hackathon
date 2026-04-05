# Reliable Recording Chunking Pipeline

A reliable audio recording pipeline that ensures zero data loss in all cases — tab crashes, network drops, server restarts.

---

## How It Works

```
Client (Browser)
    │
    ├── 1. Record & chunk audio (16kHz PCM WAV, 5s chunks)
    ├── 2. Write chunk to OPFS (durable client-side buffer)
    ├── 3. Upload chunk to server bucket
    ├── 4. On success → ack written to DB
    │        └── chunk deleted from OPFS
    │
    └── Recovery (on page load)
        └── DB has ack but chunk missing from bucket?
            └── Re-upload from OPFS → bucket
```

**Main objective:** Recording data is never lost. OPFS acts as a durable client-side buffer — chunks are only cleared after both the bucket and DB are confirmed in sync.

---

## Flow Details

1. **Client-side chunking**
   Audio is captured via Web Audio API, resampled to 16kHz, encoded as 16-bit PCM WAV, and split into 5-second chunks.

2. **OPFS storage**
   Each chunk is written to the Origin Private File System before any network call — survives tab crashes and network drops.

3. **Bucket upload**
   Chunks are uploaded to a local file bucket (can be replaced with S3/MinIO).

4. **DB acknowledgment**
   Once uploaded, an acknowledgment is written to the `chunks` table in PostgreSQL.

5. **OPFS cleanup**
   Chunk is deleted only after both upload and DB ack succeed.

6. **Reconciliation**
   On page load, missing chunks are re-uploaded automatically from OPFS.

---

## Tech Stack

* Next.js — Frontend
* Hono — Backend API
* Bun — Runtime
* Drizzle ORM + PostgreSQL — Database
* TailwindCSS + shadcn/ui — UI
* Turborepo — Monorepo
* OPFS — Client-side storage

---

## Getting Started

```bash
npm install
```

---

## Environment Setup

### `apps/server/.env`

```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/myapp
CORS_ORIGIN=http://localhost:3001
NODE_ENV=development
```

### `apps/web/.env.local`

```env
NEXT_PUBLIC_SERVER_URL=http://localhost:3000
```

---

## Database Setup

```bash
npm run db:start
npm run db:push
```

---

## Run Development

```bash
npm run dev
```

* Web: http://localhost:3001/recorder
* API: http://localhost:3000

---

## API Routes

| Method | Route                   | Description                |
| ------ | ----------------------- | -------------------------- |
| POST   | `/api/chunks/upload`    | Upload chunk → store → ack |
| GET    | `/api/chunks/reconcile` | Find missing chunks        |
| POST   | `/api/chunks/reupload`  | Re-upload from OPFS        |

---

## Database Schema

### recordings

| Column     | Type      |
| ---------- | --------- |
| id         | text (PK) |
| created_at | timestamp |

### chunks

| Column          | Type                   |
| --------------- | ---------------------- |
| id              | text (PK)              |
| recording_id    | text                   |
| bucket_key      | text                   |
| sequence_number | integer                |
| duration_ms     | integer                |
| status          | pending/uploaded/acked |
| created_at      | timestamp              |
| acked_at        | timestamp              |

---

## Testing

### Manual Test

1. Open http://localhost:3001/recorder
2. Record for 15+ seconds
3. Observe: `queued → uploading → synced`
4. Check WAV files in `apps/server/bucket/`
5. Verify DB via:

```bash
npm run db:studio
```

---

### Recovery Test

1. Start recording
2. Kill server (`Ctrl+C`)
3. Continue recording → chunks fail
4. Restart server
5. Refresh → auto re-upload

---

### Load Test

```bash
# Install k6
brew install k6        # Mac
winget install k6      # Windows

# Run test
k6 run load-test.js
```

**Expected:**

* status 200 → 100%
* ~300k requests
* 0 dropped iterations
* <500ms avg response

---

## Validation Checklist

* No data loss
* OPFS recovery works
* Handles 5K req/sec
* DB and storage stay consistent

---

## Project Structure

```
recoding-assignment/
├── apps/
│   ├── web/
│   └── server/
├── packages/
│   ├── ui/
│   ├── db/
│   ├── env/
│   └── config/
└── load-test.js
```

---

## Available Scripts

```bash
npm run dev
npm run build
npm run dev:web
npm run dev:server
npm run check-types
npm run db:push
npm run db:generate
npm run db:migrate
npm run db:studio
npm run db:start
npm run db:stop
```
