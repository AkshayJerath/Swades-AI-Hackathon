async function getChunksDir(recordingId: string): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory()
  const chunksDir = await root.getDirectoryHandle("chunks", { create: true })
  return chunksDir.getDirectoryHandle(recordingId, { create: true })
}

export async function opfsWrite(
  recordingId: string,
  chunkId: string,
  blob: Blob
): Promise<void> {
  const dir = await getChunksDir(recordingId)
  const fh = await dir.getFileHandle(`${chunkId}.wav`, { create: true })
  const writable = await fh.createWritable()
  await writable.write(blob)
  await writable.close()
}

export async function opfsRead(
  recordingId: string,
  chunkId: string
): Promise<Blob | null> {
  try {
    const dir = await getChunksDir(recordingId)
    const fh = await dir.getFileHandle(`${chunkId}.wav`)
    const file = await fh.getFile()
    return new Blob([await file.arrayBuffer()], { type: "audio/wav" })
  } catch {
    return null
  }
}

export async function opfsDelete(
  recordingId: string,
  chunkId: string
): Promise<void> {
  try {
    const dir = await getChunksDir(recordingId)
    await dir.removeEntry(`${chunkId}.wav`)
  } catch {
    // already gone
  }
}

export async function opfsListChunkIds(recordingId: string): Promise<string[]> {
  try {
    const dir = await getChunksDir(recordingId)
    const ids: string[] = []
    for await (const [name] of dir.entries()) {
      if (name.endsWith(".wav")) ids.push(name.replace(".wav", ""))
    }
    return ids
  } catch {
    return []
  }
}