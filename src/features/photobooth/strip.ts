/** PicTayo strip geometry and export: shared by photo PNG and animated Story. */
import { CAPTURE_WIDTH, CAPTURE_HEIGHT } from '../camera/camera'

export const STRIP_WIDTH = 1200
export const STRIP_HEIGHT = 3640
export const PHOTO_COUNT = 4

export type PhotoSlots = (string | null)[]

export type StripTheme = {
  id: 'white' | 'black' | 'oat' | 'stone' | 'rose' | 'sage'
  name: string
  detail: string
  background: string
  ink: string
  font: string
}

export type PhotoLayoutId = '4-cut' | '3-cut'

export type PhotoRect = {
  x: number
  y: number
  width: number
  height: number
}

export type PhotoLayout = {
  id: PhotoLayoutId
  name: string
  count: number
  width: number
  height: number
  slots: PhotoRect[]
  captionY: number
  dateY: number
}

// Reference-inspired 4:3 photos, narrow side margins,
// small gaps, and balanced blank paper margins. No fixed branding.
const PHOTO_WIDTH = CAPTURE_WIDTH
const PHOTO_HEIGHT = CAPTURE_HEIGHT
const SIDE_MARGIN = 80
const PHOTO_GAP = 60
const PAPER_MARGIN = 170

function makeLayout(id: PhotoLayoutId, count: number): PhotoLayout {
  const height = PAPER_MARGIN * 2 + PHOTO_HEIGHT * count + PHOTO_GAP * (count - 1)
  return {
    id,
    name: id,
    count,
    width: STRIP_WIDTH,
    height,
    slots: Array.from({ length: count }, (_, index) => ({
      x: SIDE_MARGIN,
      y: PAPER_MARGIN + index * (PHOTO_HEIGHT + PHOTO_GAP),
      width: PHOTO_WIDTH,
      height: PHOTO_HEIGHT,
    })),
    captionY: height - 90,
    dateY: height - 35,
  }
}

export const PHOTO_LAYOUTS: PhotoLayout[] = [
  makeLayout('4-cut', 4),
  makeLayout('3-cut', 3),
]

export const THEMES: StripTheme[] = [
  {
    id: 'white',
    name: 'White',
    detail: 'Crisp and classic',
    background: '#FFFFFF',
    ink: '#202020',
    font: 'Arial, sans-serif',
  },
  {
    id: 'black',
    name: 'Black',
    detail: 'Clean contrast',
    background: '#151515',
    ink: '#FFFFFF',
    font: 'Arial, sans-serif',
  },
  {
    id: 'oat',
    name: 'Oat',
    detail: 'Warm off-white',
    background: '#F1EADC',
    ink: '#473F35',
    font: 'Georgia, serif',
  },
  {
    id: 'stone',
    name: 'Stone',
    detail: 'Cool soft gray',
    background: '#DADCDD',
    ink: '#303235',
    font: 'Arial, sans-serif',
  },
  {
    id: 'rose',
    name: 'Rose',
    detail: 'Muted blush',
    background: '#EAD8DA',
    ink: '#513F45',
    font: 'Georgia, serif',
  },
  {
    id: 'sage',
    name: 'Sage',
    detail: 'Soft green',
    background: '#D7DFD3',
    ink: '#334038',
    font: 'Arial, sans-serif',
  },
]

export function dateLabel(date: Date = new Date()): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

function downloadFilename(date: Date = new Date()): string {
  const pad = (value: number, length = 2) =>
    String(value).padStart(length, '0')

  return (
    `pictayo-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-` +
    `${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}-` +
    `${pad(date.getMilliseconds(), 3)}.png`
  )
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
    throw new Error('A captured photo is invalid. Please retake it.')
  }

  const imageAspect = image.naturalWidth / image.naturalHeight
  const targetAspect = width / height

  let sx = 0
  let sy = 0
  let sw = image.naturalWidth
  let sh = image.naturalHeight

  if (imageAspect > targetAspect) {
    sw = image.naturalHeight * targetAspect
    sx = (image.naturalWidth - sw) / 2
  } else {
    sh = image.naturalWidth / targetAspect
    sy = (image.naturalHeight - sh) / 2
  }

  ctx.drawImage(image, sx, sy, sw, sh, x, y, width, height)
}

function loadPhoto(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()

    image.onload = () => {
      if (image.naturalWidth <= 0 || image.naturalHeight <= 0) {
        reject(new Error('A captured photo is invalid. Please retake it.'))
        return
      }
      resolve(image)
    }

    image.onerror = () => {
      reject(new Error('A captured photo could not be loaded. Please retake it.'))
    }

    image.src = source
  })
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('Unable to prepare your PNG. Please try again.'))
    }, 'image/png')
  })
}

function drawCaption(
  ctx: CanvasRenderingContext2D,
  caption: string,
  theme: StripTheme,
  layout: PhotoLayout,
): void {
  const maxWidth = layout.width - 150
  let fontSize = 56

  while (fontSize > 34) {
    ctx.font = `bold ${fontSize}px ${theme.font}`
    if (ctx.measureText(caption).width <= maxWidth) break
    fontSize -= 2
  }

  ctx.font = `bold ${fontSize}px ${theme.font}`
  ctx.fillText(caption, layout.width / 2, layout.captionY, maxWidth)
}

/** Same painter for the live strip preview, PNG and animated strip. */
export function drawStripFooter(
  ctx: CanvasRenderingContext2D,
  theme: StripTheme,
  caption: string,
  showDate: boolean,
  createdAt: Date,
  layout: PhotoLayout = PHOTO_LAYOUTS[0],
): void {
  ctx.save()

  try {
    ctx.fillStyle = theme.ink
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'

    if (caption.trim()) {
      drawCaption(ctx, caption.trim(), theme, layout)
    }
    if (showDate) {
      ctx.font = '30px Arial, sans-serif'
      ctx.fillText(dateLabel(createdAt).toUpperCase(), layout.width / 2, layout.dateY)
    }
  } finally {
    ctx.restore()
  }
}

export async function renderStrip(
  photos: PhotoSlots,
  theme: StripTheme,
  caption: string,
  showDate: boolean,
  createdAt: Date,
  layout: PhotoLayout = PHOTO_LAYOUTS[0],
): Promise<Blob> {
  if (photos.length !== layout.count || photos.some((photo) => !photo)) {
    throw new Error(`Take all ${layout.count} photos before downloading.`)
  }

  const images = await Promise.all(
    photos.map((source) => {
      if (!source) throw new Error('A captured photo is missing.')
      return loadPhoto(source)
    }),
  )

  const canvas = document.createElement('canvas')
  canvas.width = layout.width
  canvas.height = layout.height

  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Canvas export is not available in this browser.')
  }

  ctx.fillStyle = theme.background
  ctx.fillRect(0, 0, layout.width, layout.height)

  layout.slots.forEach((slot, index) => {
    drawCover(
      ctx,
      images[index],
      slot.x,
      slot.y,
      slot.width,
      slot.height,
    )
  })

  drawStripFooter(ctx, theme, caption, showDate, createdAt, layout)
  return canvasBlob(canvas)
}

export async function downloadStrip(
  photos: PhotoSlots,
  theme: StripTheme,
  caption: string,
  showDate: boolean,
  createdAt: Date,
  layout: PhotoLayout = PHOTO_LAYOUTS[0],
): Promise<void> {
  const blob = await renderStrip(
    photos,
    theme,
    caption,
    showDate,
    createdAt,
    layout,
  )

  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  let requested = false

  try {
    anchor.href = url
    anchor.download = downloadFilename()
    document.body.appendChild(anchor)
    anchor.click()
    requested = true
  } finally {
    anchor.remove()
    if (requested) {
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
    } else {
      URL.revokeObjectURL(url)
    }
  }
}
