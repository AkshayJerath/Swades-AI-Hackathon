const SERVER_URL = process.env.NEXT_PUBLIC_SERVER_URL!

export interface UploadChunkParams {
  chunkId: string
  recordingId: string
  sequenceNumber: number
  durationMs: number
  blob: Blob
  endpoint?: "upload" | "reupload"
}

export async function uploadChunk({
  chunkId,
  recordingId,
  sequenceNumber,
  durationMs,
  blob,
  endpoint = "upload",
}: UploadChunkParams): Promise<void> {
  const form = new FormData()
  form.append("chunkId", chunkId)
  form.append("recordingId", recordingId)
  form.append("sequenceNumber", String(sequenceNumber))
  form.append("durationMs", String(durationMs))
  form.append("file", new File([blob], `${chunkId}.wav`, { type: "audio/wav" }))

  const res = await fetch(`${SERVER_URL}/api/chunks/${endpoint}`, {
    method: "POST",
    body: form,
  })

  if (!res.ok) throw new Error(`Upload failed: ${res.status}`)
}

export async function fetchMissingChunks(recordingId: string): Promise<string[]> {
  const res = await fetch(
    `${SERVER_URL}/api/chunks/reconcile?recordingId=${recordingId}`
  )
  if (!res.ok) return []
  const data = await res.json()
  return data.missing ?? []
}