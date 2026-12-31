/** The microphone's numbers (hooks/dictation.ts). */

/** How many bars the waveform shows, newest last. */
export const WAVE_BARS = 36

/** Loudness as a bar's height, 0 to 1, from the recorder's metering in dB (-160 silent, 0 the loudest). */
export const levelOf = (decibels: number | undefined) => Math.min(1, Math.max(0, ((decibels ?? -160) + 50) / 45))

/**
 * A recording's length as the server is told it: whole seconds, at least one,
 * and no more than the limit - the timer that stops there is not exact, and a
 * recording said to run past it would be refused and lost.
 */
export const sentSeconds = (elapsedMs: number, maxSeconds: number) => Math.min(maxSeconds, Math.max(1, Math.round(elapsedMs / 1000)))
