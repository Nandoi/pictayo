/** Browser camera operations. No React dependencies. */

// Match the aspect ratio of each photo in the final strip.
export const CAPTURE_WIDTH = 1040
export const CAPTURE_HEIGHT = 780

// Preserve detail without storing excessively large photos.
const MAX_CAPTURE_WIDTH = 1920
const JPEG_QUALITY = 0.95

export type CameraEffectId =
  | 'original'
  | 'mono'
  | 'sepia'
  | 'vintage'
  | 'warm'
  | 'cool'

export const CAMERA_EFFECTS: ReadonlyArray<{
  id: CameraEffectId
  label: string
  filter: string
}> = [
  { id: 'original', label: 'Original', filter: 'none' },
  { id: 'mono', label: 'Mono', filter: 'grayscale(1)' },
  { id: 'sepia', label: 'Sepia', filter: 'sepia(0.95)' },
  {
    id: 'vintage',
    label: 'Vintage',
    filter: 'sepia(0.45) saturate(0.78) contrast(1.08) brightness(1.04)',
  },
  {
    id: 'warm',
    label: 'Warm',
    filter: 'sepia(0.22) saturate(1.14) brightness(1.02)',
  },
  {
    id: 'cool',
    label: 'Cool',
    filter: 'hue-rotate(12deg) saturate(0.82) brightness(1.04)',
  },
]

export function getCameraEffect(id: CameraEffectId) {
  return CAMERA_EFFECTS.find((effect) => effect.id === id) ?? CAMERA_EFFECTS[0]
}

export async function startCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error(
      'Camera access requires a supported browser on HTTPS or localhost.'
    )
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',

        // Ideal values, not strict requirements.
        // Lower-resolution webcams can still connect.
        width: { ideal: 1440 },
        height: { ideal: 1080 },
        aspectRatio: { ideal: CAPTURE_WIDTH / CAPTURE_HEIGHT },
      },
    })
  } catch (error) {
    if (error instanceof DOMException) {
      if (
        error.name === 'NotAllowedError' ||
        error.name === 'PermissionDeniedError'
      ) {
        throw new Error(
          'Camera permission was blocked. Allow access in your browser settings and try again.',
          { cause: error }
        )
      }

      if (
        error.name === 'NotFoundError' ||
        error.name === 'DevicesNotFoundError'
      ) {
        throw new Error(
          'No camera was found. Connect a webcam and try again.',
          { cause: error }
        )
      }

      if (
        error.name === 'NotReadableError' ||
        error.name === 'TrackStartError'
      ) {
        throw new Error(
          'Your camera is in use by another app. Close it and try again.',
          { cause: error }
        )
      }
    }

    throw new Error(
      'Could not start your camera. Check its connection and try again.',
      { cause: error }
    )
  }
}

export function stopCamera(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop()
  }
}

/**
 * Capture the same centered composition and selected filter shown by the
 * viewfinder. The effect is baked into the saved JPEG; strip.ts only draws
 * these photos and does not need to apply filters a second time.
 *
 * Preserve native cropped resolution whenever possible.
 * A low-resolution camera should not be artificially upscaled.
 */
export function capturePhoto(
  video: HTMLVideoElement,
  effectId: CameraEffectId = 'original',
): string {
  if (
    video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
    !video.videoWidth ||
    !video.videoHeight
  ) {
    throw new Error('Camera is not ready. Please wait a moment.')
  }

  const sourceWidth = video.videoWidth
  const sourceHeight = video.videoHeight
  const targetRatio = CAPTURE_WIDTH / CAPTURE_HEIGHT

  let cropWidth = sourceWidth
  let cropHeight = sourceHeight
  let cropX = 0
  let cropY = 0

  // Center-crop the camera image to the photo-strip ratio.
  if (sourceWidth / sourceHeight > targetRatio) {
    // Wide camera: remove excess left/right areas.
    cropWidth = sourceHeight * targetRatio
    cropX = (sourceWidth - cropWidth) / 2
  } else {
    // Tall camera: remove excess top/bottom areas.
    cropHeight = sourceWidth / targetRatio
    cropY = (sourceHeight - cropHeight) / 2
  }

  // Keep native cropped dimensions when possible.
  // Only downscale if the photo exceeds our width limit.
  const scale = Math.min(
    1,
    MAX_CAPTURE_WIDTH / cropWidth
  )

  // Use whole 4:3 units so the saved JPEG always has the exact ratio.
  const units = Math.max(1, Math.floor(cropWidth * scale / 4))
  const outputWidth = units * 4
  const outputHeight = units * 3

  const canvas = document.createElement('canvas')

  canvas.width = outputWidth
  canvas.height = outputHeight

  const context = canvas.getContext('2d')

  if (!context) {
    throw new Error('Your browser could not capture the photo.')
  }

  // High-quality image scaling when downsampling is necessary.
  context.imageSmoothingEnabled = true
  context.imageSmoothingQuality = 'high'

  // Apply the same CSS filter that is visible on the live video.
  context.filter = getCameraEffect(effectId).filter

  // Preserve the mirrored selfie appearance.
  context.translate(outputWidth, 0)
  context.scale(-1, 1)

  context.drawImage(
    video,
    cropX,
    cropY,
    cropWidth,
    cropHeight,
    0,
    0,
    outputWidth,
    outputHeight,
  )

  return canvas.toDataURL('image/jpeg', JPEG_QUALITY)
}
