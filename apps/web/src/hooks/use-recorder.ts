import { useCallback, useEffect, useRef, useState } from "react"
import { opfsWrite, opfsDelete, opfsRead, opfsListChunkIds } from "@/lib/opfs"
import { uploadChunk, fetchMissingChunks } from "@/lib/upload"

const SAMPLE_RATE = 16000
const BUFFER_SIZE = 4096

export interface WavChunk {
  id: string
  blob: Blob
  url: string
  duration: number
  timestamp: number
  sequenceNumber: number
  uploadStatus: "pending" | "uploading" | "done" | "error"
}

export type RecorderStatus = "idle" | "requesting" | "recording" | "paused"

interface UseRecorderOptions {
  chunkDuration?: number
  deviceId?: string
}

function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
  }
  writeStr(0, "RIFF")
  view.setUint32(4, 36 + samples.length * 2, true)
  writeStr(8, "WAVE")
  writeStr(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, "data")
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  return new Blob([buffer], { type: "audio/wav" })
}

function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input
  const ratio = fromRate / toRate
  const length = Math.round(input.length / ratio)
  const output = new Float32Array(length)
  for (let i = 0; i < length; i++) {
    const srcIndex = i * ratio
    const low = Math.floor(srcIndex)
    const high = Math.min(low + 1, input.length - 1)
    const frac = srcIndex - low
    output[i] = input[low] * (1 - frac) + input[high] * frac
  }
  return output
}

export function useRecorder(options: UseRecorderOptions = {}) {
  const { chunkDuration = 5, deviceId } = options

  const [status, setStatus] = useState<RecorderStatus>("idle")
  const [chunks, setChunks] = useState<WavChunk[]>([])
  const [elapsed, setElapsed] = useState(0)
  const [stream, setStream] = useState<MediaStream | null>(null)

  const recordingIdRef = useRef<string>(crypto.randomUUID())
  const sequenceRef = useRef(0)
  const streamRef = useRef<MediaStream | null>(null)
  const audioCtxRef = useRef<AudioContext | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const samplesRef = useRef<Float32Array[]>([])
  const sampleCountRef = useRef(0)
  const chunkThreshold = SAMPLE_RATE * chunkDuration
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const startTimeRef = useRef(0)
  const pausedElapsedRef = useRef(0)
  const statusRef = useRef<RecorderStatus>("idle")
  statusRef.current = status

  const processChunk = useCallback(
    async (blob: Blob, chunkId: string, sequenceNumber: number) => {
      const recordingId = recordingIdRef.current
      const durationMs = Math.round((blob.size / (SAMPLE_RATE * 2)) * 1000)

      // 1. Write to OPFS before any network call
      await opfsWrite(recordingId, chunkId, blob)

      // 2. Mark uploading
      setChunks((prev) =>
        prev.map((c) => (c.id === chunkId ? { ...c, uploadStatus: "uploading" } : c))
      )

      try {
        // 3. Upload to server (bucket + DB ack server-side)
        await uploadChunk({ chunkId, recordingId, sequenceNumber, durationMs, blob })

        // 4. Delete from OPFS only after confirmed ack
        await opfsDelete(recordingId, chunkId)

        setChunks((prev) =>
          prev.map((c) => (c.id === chunkId ? { ...c, uploadStatus: "done" } : c))
        )
      } catch {
        // stays in OPFS for reconciliation on next mount
        setChunks((prev) =>
          prev.map((c) => (c.id === chunkId ? { ...c, uploadStatus: "error" } : c))
        )
      }
    },
    []
  )

  const flushSamples = useCallback(
    (sampleBuffers: Float32Array[]) => {
      if (sampleBuffers.length === 0) return

      const totalLen = sampleBuffers.reduce((n, b) => n + b.length, 0)
      const merged = new Float32Array(totalLen)
      let offset = 0
      for (const buf of sampleBuffers) {
        merged.set(buf, offset)
        offset += buf.length
      }

      const blob = encodeWav(merged, SAMPLE_RATE)
      const url = URL.createObjectURL(blob)
      const chunkId = crypto.randomUUID()
      const sequenceNumber = sequenceRef.current++

      const chunk: WavChunk = {
        id: chunkId,
        blob,
        url,
        duration: merged.length / SAMPLE_RATE,
        timestamp: Date.now(),
        sequenceNumber,
        uploadStatus: "pending",
      }

      setChunks((prev) => [...prev, chunk])
      processChunk(blob, chunkId, sequenceNumber)
    },
    [processChunk]
  )

  const start = useCallback(async () => {
    if (statusRef.current === "recording") return

    recordingIdRef.current = crypto.randomUUID()
    sequenceRef.current = 0

    setStatus("requesting")
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId
          ? { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true }
          : { echoCancellation: true, noiseSuppression: true },
      })

      const audioCtx = new AudioContext()
      const source = audioCtx.createMediaStreamSource(mediaStream)
      const processor = audioCtx.createScriptProcessor(BUFFER_SIZE, 1, 1)
      const nativeSampleRate = audioCtx.sampleRate

      processor.onaudioprocess = (e) => {
        if (statusRef.current !== "recording") return
        const input = e.inputBuffer.getChannelData(0)
        const resampled = resample(new Float32Array(input), nativeSampleRate, SAMPLE_RATE)
        samplesRef.current.push(resampled)
        sampleCountRef.current += resampled.length

        if (sampleCountRef.current >= chunkThreshold) {
          const captured = samplesRef.current
          samplesRef.current = []
          sampleCountRef.current = 0
          flushSamples(captured)
        }
      }

      source.connect(processor)
      processor.connect(audioCtx.destination)

      streamRef.current = mediaStream
      audioCtxRef.current = audioCtx
      processorRef.current = processor
      setStream(mediaStream)
      samplesRef.current = []
      sampleCountRef.current = 0
      pausedElapsedRef.current = 0
      startTimeRef.current = Date.now()
      setElapsed(0)
      setStatus("recording")

      timerRef.current = setInterval(() => {
        if (statusRef.current === "recording") {
          setElapsed(
            pausedElapsedRef.current + (Date.now() - startTimeRef.current) / 1000
          )
        }
      }, 100)
    } catch {
      setStatus("idle")
    }
  }, [deviceId, chunkThreshold, flushSamples])

  const stop = useCallback(() => {
    const remaining = samplesRef.current
    samplesRef.current = []
    sampleCountRef.current = 0
    flushSamples(remaining)

    processorRef.current?.disconnect()
    streamRef.current?.getTracks().forEach((t) => t.stop())
    if (audioCtxRef.current?.state !== "closed") audioCtxRef.current?.close()
    if (timerRef.current) clearInterval(timerRef.current)

    processorRef.current = null
    audioCtxRef.current = null
    streamRef.current = null
    setStream(null)
    setStatus("idle")
  }, [flushSamples])

  const pause = useCallback(() => {
    if (statusRef.current !== "recording") return
    pausedElapsedRef.current += (Date.now() - startTimeRef.current) / 1000
    setStatus("paused")
  }, [])

  const resume = useCallback(() => {
    if (statusRef.current !== "paused") return
    startTimeRef.current = Date.now()
    setStatus("recording")
  }, [])

  const clearChunks = useCallback(() => {
    for (const c of chunks) URL.revokeObjectURL(c.url)
    setChunks([])
  }, [chunks])

  // Reconcile on mount
  useEffect(() => {
    async function reconcile() {
      const recordingId = recordingIdRef.current
      const localChunkIds = await opfsListChunkIds(recordingId)
      if (localChunkIds.length === 0) return

      const missingIds = await fetchMissingChunks(recordingId)
      for (const chunkId of missingIds) {
        const blob = await opfsRead(recordingId, chunkId)
        if (!blob) continue
        try {
          await uploadChunk({
            chunkId,
            recordingId,
            sequenceNumber: 0,
            durationMs: 0,
            blob,
            endpoint: "reupload",
          })
          await opfsDelete(recordingId, chunkId)
        } catch {
          // retry next mount
        }
      }
    }
    reconcile()
  }, [])

  useEffect(() => {
    return () => {
      processorRef.current?.disconnect()
      streamRef.current?.getTracks().forEach((t) => t.stop())
      if (audioCtxRef.current?.state !== "closed") audioCtxRef.current?.close()
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [])

  return {
    status,
    start,
    stop,
    pause,
    resume,
    chunks,
    elapsed,
    stream,
    clearChunks,
    recordingId: recordingIdRef.current,
  }
}