/**
 * PicTayo animated strip recording.
 *
 * Each shutter press records a separate short, silent camera clip. On export,
 * all clips play inside their matching strip slots. The video canvas is
 * exactly the shape of the strip, with no outer background or shadow.
 */
import { CAPTURE_WIDTH, CAPTURE_HEIGHT } from './camera'
import { drawStripFooter } from '../photobooth/strip'
import type {
  PhotoLayout,
  StripTheme,
} from '../photobooth/strip'

export type StoryClip = {
  blob: Blob
  durationMs: number
}

export type StoryVideo = {
  blob: Blob
  extension: 'mp4' | 'webm'
}

// 40% of the PNG geometry: 480px wide; both heights remain even.
const STORY_SCALE = 0.4
const CLIP_WIDTH = 640
const CLIP_HEIGHT = CLIP_WIDTH * CAPTURE_HEIGHT / CAPTURE_WIDTH
const FPS = 24
const VIDEO_BITS_PER_SECOND = 3_000_000

function recordingType(): string | null {
  if (typeof MediaRecorder === 'undefined') return null

  return [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp8',
    'video/webm',
  ].find((type) => MediaRecorder.isTypeSupported(type)) ?? null
}

export function canRecordStory(): boolean {
  return Boolean(
    recordingType() &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function',
  )
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  x: number,
  y: number,
  width: number,
  height: number,
  mirror = false,
  filter = 'none',
): void {
  const sourceWidth = video.videoWidth
  const sourceHeight = video.videoHeight
  if (!sourceWidth || !sourceHeight) return

  const targetRatio = width / height
  const sourceRatio = sourceWidth / sourceHeight
  const cropWidth = sourceRatio > targetRatio
    ? sourceHeight * targetRatio
    : sourceWidth
  const cropHeight = sourceRatio > targetRatio
    ? sourceHeight
    : sourceWidth / targetRatio
  const sourceX = (sourceWidth - cropWidth) / 2
  const sourceY = (sourceHeight - cropHeight) / 2

  ctx.save()
  ctx.filter = filter

  if (mirror) {
    ctx.translate(x + width, y)
    ctx.scale(-1, 1)
    ctx.drawImage(
      video,
      sourceX, sourceY, cropWidth, cropHeight,
      0, 0, width, height,
    )
  } else {
    ctx.drawImage(
      video,
      sourceX, sourceY, cropWidth, cropHeight,
      x, y, width, height,
    )
  }

  ctx.restore()
}

/** Records exactly one shot, including its countdown and shutter moment. */
export class StoryCapture {
  private readonly video: HTMLVideoElement
  private readonly canvas: HTMLCanvasElement
  private readonly context: CanvasRenderingContext2D
  private readonly mimeType: string
  private chunks: Blob[] = []
  private recorder: MediaRecorder | null = null
  private stream: MediaStream | null = null
  private animationFrame = 0
  private filter = 'none'
  private startedAt = 0
  private discarded = false
  private recordingError: Error | null = null

  constructor(video: HTMLVideoElement) {
    const mimeType = recordingType()
    if (!mimeType || !canRecordStory()) {
      throw new Error('Story recording is not supported in this browser.')
    }

    this.video = video
    this.mimeType = mimeType
    this.canvas = document.createElement('canvas')
    this.canvas.width = CLIP_WIDTH
    this.canvas.height = CLIP_HEIGHT

    const context = this.canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('Unable to create the video canvas.')
    this.context = context
  }

  private drawFrame = (): void => {
    if (this.discarded) return

    const ctx = this.context
    ctx.fillStyle = '#111111'
    ctx.fillRect(0, 0, CLIP_WIDTH, CLIP_HEIGHT)

    if (this.video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
      drawCover(
        ctx, this.video,
        0, 0, CLIP_WIDTH, CLIP_HEIGHT,
        true, this.filter,
      )
    }

    this.animationFrame = requestAnimationFrame(this.drawFrame)
  }

  startShot(filter: string): void {
    if (this.discarded || this.recorder) {
      throw new Error('Story recording is already active or has ended.')
    }
    if (!this.video.videoWidth || !this.video.videoHeight) {
      throw new Error('The camera is not ready to record video.')
    }

    this.filter = filter
    this.drawFrame()
    this.stream = this.canvas.captureStream(FPS)

    try {
      this.recorder = new MediaRecorder(this.stream, {
        mimeType: this.mimeType,
        videoBitsPerSecond: 1_500_000,
      })
      this.recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0 && !this.discarded) {
          this.chunks.push(event.data)
        }
      })
      this.recorder.addEventListener('error', () => {
        this.recordingError = new Error('The browser could not record this moment.')
      })
      this.startedAt = performance.now()
      this.recorder.start(300)
    } catch (error) {
      this.discard()
      throw error
    }
  }

  async finishShot(): Promise<StoryClip> {
    const recorder = this.recorder
    if (!recorder || recorder.state !== 'recording') {
      throw new Error('There is no active story recording.')
    }

    const durationMs = Math.max(250, performance.now() - this.startedAt)
    cancelAnimationFrame(this.animationFrame)
    this.animationFrame = 0

    try {
      const blob = await new Promise<Blob>((resolve, reject) => {
        recorder.addEventListener('stop', () => {
          if (this.discarded) {
            reject(new Error('Story recording was cancelled.'))
            return
          }
          if (this.recordingError) {
            reject(this.recordingError)
            return
          }
          const file = new Blob(this.chunks, {
            type: recorder.mimeType || this.mimeType,
          })
          if (!file.size) {
            reject(new Error('The captured video clip was empty.'))
            return
          }
          resolve(file)
        }, { once: true })

        try {
          recorder.stop()
        } catch (error) {
          reject(error)
        }
      })
      return { blob, durationMs }
    } finally {
      this.stream?.getTracks().forEach((track) => track.stop())
      this.stream = null
      this.recorder = null
      this.chunks = []
    }
  }

  discard(): void {
    this.discarded = true
    cancelAnimationFrame(this.animationFrame)
    this.animationFrame = 0
    if (this.recorder && this.recorder.state !== 'inactive') {
      try { this.recorder.stop() } catch { /* best effort */ }
    }
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
    this.chunks = []
  }
}

type LoadedClip = {
  element: HTMLVideoElement
  url: string
}

async function loadClip(clip: StoryClip): Promise<LoadedClip> {
  const url = URL.createObjectURL(clip.blob)
  const element = document.createElement('video')
  element.muted = true
  element.loop = true
  element.playsInline = true
  element.preload = 'auto'
  element.style.cssText =
    'position:fixed;left:-9999px;top:0;width:1px;height:1px;pointer-events:none;opacity:0'

  document.body.appendChild(element)

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        reject(new Error('A recorded clip could not be loaded.'))
      }, 12_000)
      const settle = () => window.clearTimeout(timeout)
      element.addEventListener('loadeddata', () => {
        settle()
        resolve()
      }, { once: true })
      element.addEventListener('error', () => {
        settle()
        reject(new Error('Your browser could not decode a recorded clip.'))
      }, { once: true })
      element.src = url
      element.load()
    })
    return { element, url }
  } catch (error) {
    element.remove()
    URL.revokeObjectURL(url)
    throw error
  }
}

/**
 * Exports only the strip itself, at its exact aspect ratio.
 * All cells play at the same time and loop when possible.
 * The currently selected strip background, caption and date are preserved.
 */
export async function renderStoryStrip(
  clips: (StoryClip | null)[],
  layout: PhotoLayout,
  theme: StripTheme,
  caption: string,
  showDate: boolean,
  createdAt: Date,
): Promise<StoryVideo> {
  if (!canRecordStory()) {
    throw new Error('Story video export is unsupported in this browser.')
  }
  if (clips.length !== layout.count || clips.some((clip) => !clip)) {
    throw new Error('Record every photo slot before exporting your video strip.')
  }

  const readyClips = clips.filter((clip): clip is StoryClip => Boolean(clip))
  const loaded: LoadedClip[] = []
  let outputStream: MediaStream | null = null
  let outputRecorder: MediaRecorder | null = null
  let frame = 0

  try {
    for (const clip of readyClips) {
      loaded.push(await loadClip(clip))
    }

    const canvas = document.createElement('canvas')
    canvas.width = Math.round(layout.width * STORY_SCALE)
    canvas.height = Math.round(layout.height * STORY_SCALE)
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('Unable to render the animated strip.')

    const drawFrame = () => {
      // Draw directly into the strip-shaped video; no surrounding canvas.
      ctx.save()
      ctx.scale(canvas.width / layout.width, canvas.height / layout.height)
      ctx.fillStyle = theme.background
      ctx.fillRect(0, 0, layout.width, layout.height)
      layout.slots.forEach((slot, index) => {
        const video = loaded[index].element
        if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
          drawCover(ctx, video, slot.x, slot.y, slot.width, slot.height)
        }
      })
      drawStripFooter(ctx, theme, caption, showDate, createdAt, layout)
      ctx.restore()
    }

    await Promise.all(loaded.map(({ element }) => element.play()))
    drawFrame()

    outputStream = canvas.captureStream(FPS)
    const mimeType = recordingType()!
    outputRecorder = new MediaRecorder(outputStream, {
      mimeType,
      videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
    })
    const chunks: Blob[] = []
    const recorder = outputRecorder

    const recording = new Promise<StoryVideo>((resolve, reject) => {
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size > 0) chunks.push(event.data)
      })
      recorder.addEventListener('stop', () => {
        const blob = new Blob(chunks, {
          type: recorder.mimeType || mimeType,
        })
        if (!blob.size) {
          reject(new Error('The animated video could not be encoded.'))
        } else {
          resolve({
            blob,
            extension: (recorder.mimeType || mimeType).includes('mp4')
              ? 'mp4'
              : 'webm',
          })
        }
      }, { once: true })
      recorder.addEventListener('error', () => {
        reject(new Error('The browser failed to export the animated strip.'))
      }, { once: true })
    })

    recorder.start(300)
    const animate = () => {
      drawFrame()
      frame = requestAnimationFrame(animate)
    }
    frame = requestAnimationFrame(animate)

    // Preserve the full longest capture (10-second countdown + shutter).
    // Shorter clips loop; instant captures still yield a playable video.
    const durationMs = Math.max(1000, ...readyClips.map((clip) => clip.durationMs))
    await new Promise<void>((resolve) =>
      window.setTimeout(resolve, durationMs),
    )
    cancelAnimationFrame(frame)
    frame = 0
    if (recorder.state !== 'inactive') recorder.stop()
    return await recording
  } finally {
    if (frame) cancelAnimationFrame(frame)
    if (outputRecorder && outputRecorder.state !== 'inactive') {
      try { outputRecorder.stop() } catch { /* best effort */ }
    }
    outputStream?.getTracks().forEach((track) => track.stop())
    loaded.forEach(({ element, url }) => {
      element.pause()
      element.removeAttribute('src')
      element.load()
      element.remove()
      URL.revokeObjectURL(url)
    })
  }
}

export function downloadStoryVideo(video: StoryVideo): void {
  const url = URL.createObjectURL(video.blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `pictayo-animated-strip-${new Date().toISOString().slice(0, 10)}.${video.extension}`
  document.body.appendChild(anchor)
  try {
    anchor.click()
  } finally {
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}
