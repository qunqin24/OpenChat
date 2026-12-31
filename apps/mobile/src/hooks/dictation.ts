import { OpenChatError, type components } from '@openchat/api-client'
import { RecordingPresets, requestRecordingPermissionsAsync, useAudioRecorder, type RecordingOptions } from 'expo-audio'
import { createUploadTask, deleteAsync, FileSystemUploadType } from 'expo-file-system/legacy'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { createStore, type StoreApi } from 'zustand'

import { MIN_RECORDING_MS, type DictationProblem } from '@openchat/chat-core/speech-input'

import { serverUrl } from '@/config'
import i18n from '@/lib/i18n'
import { reportError } from '@/lib/query'
import { currentToken } from '@/lib/token'
import { levelOf, sentSeconds, WAVE_BARS } from '@/lib/voice'

export type DictationState = 'idle' | 'starting' | 'recording' | 'transcribing'

/** How loud and how long, apart from the view's state: it changes ten times a second. */
export type Meter = StoreApi<{ elapsedMs: number; levels: number[] }>

/** AAC in MP4, which the server takes as audio/mp4; speech needs no more, and half an hour of it is well under 25 MB. */
const RECORDING: RecordingOptions = {
  ...RecordingPresets.HIGH_QUALITY,
  sampleRate: 16_000,
  numberOfChannels: 1,
  bitRate: 32_000,
  isMeteringEnabled: true,
}

const SILENCE = () => ({ elapsedMs: 0, levels: Array<number>(WAVE_BARS).fill(0) })

interface Options {
  maxSeconds: number
  /** The recording is about to stop, for whoever needs to know where the caret was. */
  onFinishing: () => void
  onText: (text: string) => void
  onProblem: (problem: DictationProblem | unknown) => void
}

/**
 * The composer's microphone (the web's hooks/use-dictation.ts,
 * docs/design/speech-input-plan.md): it records, and on `finish` sends the
 * recording to be transcribed and hands the text back. Nothing is kept: the
 * file goes once the text is back or the recording is thrown away. Leaving the
 * app, or the system taking the microphone, finishes it with what was heard.
 */
export function useDictation(options: Options) {
  const recorder = useAudioRecorder(RECORDING)
  const [state, setState] = useState<DictationState>('idle')
  const [meter] = useState<Meter>(() => createStore(SILENCE))
  const latest = useRef(options)
  useEffect(() => {
    latest.current = options
  })
  // Each recording has a number; what comes back for an older one is dropped.
  const generation = useRef(0)
  const busy = useRef(false)
  const recording = useRef<{ uri: string | null; timer: ReturnType<typeof setInterval>; elapsedMs: number } | null>(null)
  const upload = useRef<ReturnType<typeof createUploadTask> | null>(null)

  const rest = useCallback(() => {
    busy.current = false
    meter.setState(SILENCE())
    setState('idle')
  }, [meter])

  /** Stops the recorder and gives back where the recording is. */
  const stopRecorder = useCallback(async () => {
    const current = recording.current
    if (!current) return null
    recording.current = null
    clearInterval(current.timer)
    let elapsedMs = current.elapsedMs
    try {
      elapsedMs = Math.max(elapsedMs, recorder.getStatus().durationMillis)
      await recorder.stop()
    } catch {
      // Released with the view, or already stopped by the system.
    }
    return { uri: current.uri, elapsedMs }
  }, [recorder])

  const finish = useCallback(async () => {
    if (!recording.current) return
    const run = generation.current
    latest.current.onFinishing()
    setState('transcribing')
    const done = await stopRecorder()
    const uri = done?.uri
    try {
      if (run !== generation.current) return
      if (!done || !uri || done.elapsedMs < MIN_RECORDING_MS) {
        latest.current.onProblem('too-short')
        return
      }
      const task = createUploadTask(`${serverUrl}/api/v1/transcriptions?seconds=${sentSeconds(done.elapsedMs, latest.current.maxSeconds)}`, uri, {
        httpMethod: 'POST',
        uploadType: FileSystemUploadType.BINARY_CONTENT,
        headers: { Authorization: `Bearer ${currentToken() ?? ''}`, 'Accept-Language': i18n.language, 'Content-Type': 'audio/mp4' },
      })
      upload.current = task
      const result = await task.uploadAsync()
      if (run !== generation.current) return
      if (!result) throw new Error('transcription cancelled')
      let body: unknown
      try {
        body = JSON.parse(result.body)
      } catch {
        body = undefined
      }
      if (result.status !== 200 || !body) {
        throw new OpenChatError(result.status, (body as components['schemas']['Error'] | undefined) ?? { code: 'unknown_error', message: '' })
      }
      const text = (body as { text: string }).text.trim()
      if (text) latest.current.onText(text)
      else latest.current.onProblem('empty')
    } catch (error) {
      if (run !== generation.current) return
      // A session that ended or an account disabled is noticed here too.
      reportError(error)
      latest.current.onProblem(error)
    } finally {
      if (uri) void deleteAsync(uri, { idempotent: true }).catch(() => undefined)
      if (run === generation.current) {
        upload.current = null
        rest()
      }
    }
  }, [rest, stopRecorder])

  const start = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    const run = ++generation.current
    setState('starting')
    let problem: DictationProblem = 'unsupported'
    try {
      const permission = await requestRecordingPermissionsAsync()
      if (run !== generation.current) return
      if (!permission.granted) {
        latest.current.onProblem('denied')
        rest()
        return
      }
      problem = 'no-microphone'
      await recorder.prepareToRecordAsync()
      if (run !== generation.current) return void recorder.stop().catch(() => undefined)
      recorder.record()
      const timer = setInterval(() => {
        const current = recording.current
        if (!current) return
        const status = recorder.getStatus()
        // Stopped or held by the system: what was heard is what there is.
        if (!status.isRecording) return void finish()
        current.elapsedMs = status.durationMillis
        meter.setState(({ levels }) => ({ elapsedMs: status.durationMillis, levels: [...levels.slice(1), levelOf(status.metering)] }))
        if (status.durationMillis >= latest.current.maxSeconds * 1000) void finish()
      }, 100)
      recording.current = { uri: recorder.uri, timer, elapsedMs: 0 }
      setState('recording')
    } catch {
      if (run !== generation.current) return
      latest.current.onProblem(problem)
      void recorder.stop().catch(() => undefined)
      rest()
    }
  }, [finish, meter, recorder, rest])

  /** Throws the recording away, or stops waiting for its text. */
  const cancel = useCallback(() => {
    generation.current++
    void upload.current?.cancelAsync().catch(() => undefined)
    upload.current = null
    void stopRecorder().then((done) => {
      if (done?.uri) void deleteAsync(done.uri, { idempotent: true }).catch(() => undefined)
    })
    rest()
  }, [rest, stopRecorder])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'background') void finish()
    })
    return () => subscription.remove()
  }, [finish])
  // The view going away lets go of the microphone.
  useEffect(() => cancel, [cancel])

  return { state, meter, start, finish, cancel }
}
