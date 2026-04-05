import { env } from "@my-better-t-app/env/server"
import { db, chunks, recordings } from "@my-better-t-app/db"
import { eq, and } from "drizzle-orm"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { logger } from "hono/logger"
import { writeFile, mkdir } from "node:fs/promises"
import { existsSync } from "node:fs"
import path from "node:path"

const BUCKET_DIR = path.resolve("./bucket")

async function bucketWrite(key: string, data: Buffer): Promise<void> {
  const dir = path.dirname(path.join(BUCKET_DIR, key))
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(BUCKET_DIR, key), data)
}

async function bucketExists(key: string): Promise<boolean> {
  return existsSync(path.join(BUCKET_DIR, key))
}

const app = new Hono()

app.use(logger())
app.use(
  "/*",
  cors({
    origin: env.CORS_ORIGIN,
    allowMethods: ["GET", "POST", "OPTIONS"],
  })
)

app.get("/", (c) => c.text("OK"))

app.post("/api/chunks/upload", async (c) => {
  const form = await c.req.formData()
  const chunkId = form.get("chunkId") as string
  const recordingId = form.get("recordingId") as string
  const sequenceNumber = Number(form.get("sequenceNumber"))
  const durationMs = Number(form.get("durationMs"))
  const file = form.get("file") as File

  if (!chunkId || !recordingId || !file) {
    return c.json({ error: "missing fields" }, 400)
  }

  const bucketKey = `recordings/${recordingId}/${chunkId}.wav`
  const buffer = Buffer.from(await file.arrayBuffer())

  const existing = await db.query.recordings.findFirst({
    where: eq(recordings.id, recordingId),
  })
  if (!existing) {
    await db.insert(recordings).values({ id: recordingId })
  }

  await bucketWrite(bucketKey, buffer)

  await db
    .insert(chunks)
    .values({
      id: chunkId,
      recordingId,
      bucketKey,
      sequenceNumber,
      durationMs,
      status: "acked",
      ackedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: chunks.id,
      set: { status: "acked", ackedAt: new Date(), bucketKey },
    })

  return c.json({ ok: true, chunkId, bucketKey })
})

app.get("/api/chunks/reconcile", async (c) => {
  const recordingId = c.req.query("recordingId")
  if (!recordingId) return c.json({ error: "missing recordingId" }, 400)

  const ackedChunks = await db.query.chunks.findMany({
    where: and(
      eq(chunks.recordingId, recordingId),
      eq(chunks.status, "acked")
    ),
  })

  const missing = await Promise.all(
    ackedChunks.map(async (chunk) => {
      const exists = await bucketExists(chunk.bucketKey)
      return exists ? null : chunk.id
    })
  )

  return c.json({ missing: missing.filter(Boolean) })
})

app.post("/api/chunks/reupload", async (c) => {
  const form = await c.req.formData()
  const chunkId = form.get("chunkId") as string
  const recordingId = form.get("recordingId") as string
  const sequenceNumber = Number(form.get("sequenceNumber"))
  const durationMs = Number(form.get("durationMs"))
  const file = form.get("file") as File

  if (!chunkId || !recordingId || !file) {
    return c.json({ error: "missing fields" }, 400)
  }

  const bucketKey = `recordings/${recordingId}/${chunkId}.wav`
  const buffer = Buffer.from(await file.arrayBuffer())

  await bucketWrite(bucketKey, buffer)

  await db
    .insert(chunks)
    .values({
      id: chunkId,
      recordingId,
      bucketKey,
      sequenceNumber,
      durationMs,
      status: "acked",
      ackedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: chunks.id,
      set: { status: "acked", ackedAt: new Date(), bucketKey },
    })

  return c.json({ ok: true, chunkId, restored: true })
})

export default app