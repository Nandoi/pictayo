
import { useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { CameraPreview } from '../camera/CameraPreview'
import {
  CAMERA_EFFECTS,
  capturePhoto,
  getCameraEffect,
} from '../camera/camera'
import type { CameraEffectId } from '../camera/camera'
import { useCamera } from '../camera/useCamera'
import {
  downloadStoryVideo,
  renderStoryStrip,
  StoryCapture,
} from '../camera/storyCapture'
import type { StoryClip } from '../camera/storyCapture'
import {
  drawStripFooter,
  downloadStrip,
  PHOTO_COUNT,
  PHOTO_LAYOUTS,
  THEMES,
} from './strip'
import type {
  PhotoLayout,
  PhotoLayoutId,
  PhotoRect,
  PhotoSlots,
  StripTheme,
} from './strip'

const FLASH_DURATION = 750
const SAVED_FEEDBACK_DURATION = 1800

type TimerOption = 0 | 10

const TIMER_OPTIONS: TimerOption[] = [0, 10]

const sleep = (ms: number) =>
  new Promise<void>((resolve) => window.setTimeout(resolve, ms))

function photoRectStyle(
  layout: PhotoLayout,
  rect: PhotoRect,
): CSSProperties {
  return {
    position: 'absolute',
    left: `${(rect.x / layout.width) * 100}%`,
    top: `${(rect.y / layout.height) * 100}%`,
    width: `${(rect.width / layout.width) * 100}%`,
    height: `${(rect.height / layout.height) * 100}%`,
  }
}

function LayoutPicker({
  onSelect,
}: {
  onSelect: (id: PhotoLayoutId) => void
}) {
  return (
    <section
      className="layout-picker-page"
      aria-labelledby="layout-picker-title"
    >
      <div className="layout-picker-header">
        <h1 id="layout-picker-title">
          Choose Layout
        </h1>
      </div>

      <div
        className="layout-picker-grid"
        role="group"
        aria-label="Choose a photo layout"
      >
        {PHOTO_LAYOUTS.map((option) => (
          <button
            key={option.id}
            type="button"
            className="layout-picker-card"
            onClick={() => onSelect(option.id)}
            aria-label={`${option.name} layout. Continue to camera.`}
          >
            <span
              className="layout-picker-illustration"
              aria-hidden="true"
            >
              <span
                className="layout-picker-paper"
                style={{
                  width: `min(100%, ${Math.round(
                    132 * option.width / option.height
                  )}px)`,
                  aspectRatio:
                    `${option.width} / ${option.height}`,
                }}
              >
                {option.slots.map((rect, index) => (
                  <span
                    key={index}
                    className="layout-picker-photo"
                    style={photoRectStyle(option, rect)}
                  />
                ))}
              </span>
            </span>

            <span className="layout-picker-card-title">
              {option.name}
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

type CameraSessionProps = {
  photos: PhotoSlots
  layout: PhotoLayout
  effect: CameraEffectId
  onEffectChange: (effect: CameraEffectId) => void
  onStoryShot: (index: number, clip: StoryClip) => void
  onStoryError: (message: string) => void
  retakeSlot: number | null
  onPhoto: (index: number, dataUrl: string) => void
  onDesign: () => void
  onCancelRetake: () => void
  onReset: () => void
}

function CameraSession({
  photos,
  layout,
  effect,
  onEffectChange,
  onStoryShot,
  onStoryError,
  retakeSlot,
  onPhoto,
  onDesign,
  onCancelRetake,
  onReset,
}: CameraSessionProps) {
  const { videoRef, error, loading, retry } = useCamera()

  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [countdown, setCountdown] =
    useState<number | 'flash' | null>(null)
  const [currentShot, setCurrentShot] =
    useState<number | null>(null)
  const [captureError, setCaptureError] =
    useState<string | null>(null)
  const [selectedRetake, setSelectedRetake] =
    useState<number | null>(null)
  const [savedPhoto, setSavedPhoto] =
    useState<number | null>(null)
  const [freshPhoto, setFreshPhoto] =
    useState<number | null>(null)

  const [timerSeconds, setTimerSeconds] =
    useState<TimerOption>(10)
  const [effectsOpen, setEffectsOpen] = useState(false)

  const runId = useRef(0)
  const feedbackTimer = useRef<number | null>(null)
  const capturing = useRef(false)
  const storyCapture = useRef<StoryCapture | null>(null)

  const completed =
    photos.length === layout.count && photos.every(Boolean)

  const taken = photos.filter(Boolean).length
  const nextShot = photos.findIndex((photo) => photo === null)
  const selectedPhoto = retakeSlot ?? selectedRetake

  useEffect(() => () => {
    runId.current += 1

    if (feedbackTimer.current !== null) {
      window.clearTimeout(feedbackTimer.current)
    }
    storyCapture.current?.discard()
    storyCapture.current = null
  }, [])

  function clearFeedback() {
    if (feedbackTimer.current !== null) {
      window.clearTimeout(feedbackTimer.current)
      feedbackTimer.current = null
    }

    setSavedPhoto(null)
    setFreshPhoto(null)
  }

  function handleReset() {
    clearFeedback()
    setSelectedRetake(null)
    onReset()
  }

  function selectRetake(index: number) {
    if (
      capturing.current ||
      busy ||
      retakeSlot !== null ||
      !photos[index]
    ) {
      return
    }

    clearFeedback()
    setCaptureError(null)

    setSelectedRetake((previous) =>
      previous === index ? null : index
    )
  }

  function cancelRetake() {
    if (capturing.current || busy) return

    clearFeedback()
    setCaptureError(null)

    if (retakeSlot !== null) {
      onCancelRetake()
    } else {
      setSelectedRetake(null)
    }
  }

  async function takeShot(
    index: number,
    finishAfter = false,
  ) {
    if (
      capturing.current ||
      busy ||
      loading ||
      error ||
      !ready ||
      index < 0
    ) {
      return
    }

    const video = videoRef.current

    if (!video) return

    const id = ++runId.current
    capturing.current = true

    clearFeedback()
    setBusy(true)
    setCurrentShot(index)
    setCaptureError(null)

    let activeStory: StoryCapture | null = null
    try {
      // Record each shutter moment by default. A recording failure must
      // never prevent the normal still photo from being captured.
      try {
        activeStory = new StoryCapture(video)
        storyCapture.current = activeStory
        activeStory.startShot(getCameraEffect(effect).filter)
      } catch (storyCause) {
        storyCapture.current?.discard()
        storyCapture.current = null
        activeStory = null
        onStoryError(
          storyCause instanceof Error
            ? storyCause.message
            : 'Could not start Story recording.',
        )
      }

      for (
        let second = timerSeconds;
        second >= 1;
        second--
      ) {
        setCountdown(second)

        await sleep(1000)

        if (runId.current !== id) return
      }

      const image = capturePhoto(video, effect)

      onPhoto(index, image)
      setFreshPhoto(index)

      setCountdown('flash')

      await sleep(FLASH_DURATION)

      if (runId.current !== id) return

      setCountdown(null)
      setSelectedRetake(null)

      if (activeStory) {
        try {
          const clip = await activeStory.finishShot()
          storyCapture.current = null
          if (runId.current !== id) return
          onStoryShot(index, clip)
        } catch (storyCause) {
          activeStory.discard()
          storyCapture.current = null
          if (runId.current !== id) return
          onStoryError(
            storyCause instanceof Error
              ? storyCause.message
              : 'Could not save the captured video.',
          )
        }
      }

      if (finishAfter) {
        onDesign()
      } else {
        setSavedPhoto(index)

        feedbackTimer.current = window.setTimeout(() => {
          setSavedPhoto(null)
          setFreshPhoto(null)
          feedbackTimer.current = null
        }, SAVED_FEEDBACK_DURATION)
      }
    } catch (cause) {
      if (activeStory) {
        activeStory.discard()
        storyCapture.current = null
      }
      if (runId.current === id) {
        setCaptureError(
          cause instanceof Error
            ? cause.message
            : 'Could not capture photo.'
        )
      }
    } finally {
      if (runId.current === id) {
        setCountdown(null)
        setCurrentShot(null)
        capturing.current = false
        setBusy(false)
      }
    }
  }

  function handleCapture() {
    setEffectsOpen(false)
    if (retakeSlot !== null) {
      void takeShot(retakeSlot, true)
    } else if (selectedRetake !== null) {
      void takeShot(selectedRetake)
    } else if (nextShot !== -1) {
      void takeShot(nextShot)
    }
  }

  const captureDisabled =
    busy ||
    loading ||
    !ready ||
    Boolean(error) ||
    (completed && selectedPhoto === null)

  const shutterLabel = busy
    ? `Capturing photo ${(currentShot ?? 0) + 1}`
    : selectedPhoto !== null
      ? `Retake photo ${selectedPhoto + 1}`
      : completed
        ? 'All photos taken'
        : `Take photo ${nextShot + 1}`

  return (
    <section
      className="booth-session"
      aria-label="Photobooth capture"
      style={{
        '--camera-effect': getCameraEffect(effect).filter,
      } as CSSProperties}
    >
      <button
        type="button"
        className="booth-window-close"
        onClick={handleReset}
        disabled={busy}
        aria-label="Start over"
        title="Start over"
      />

      <div className="booth-camera-frame">
        <CameraPreview
          videoRef={videoRef}
          loading={loading}
          error={error}
          onRetry={() => {
            setReady(false)
            retry()
          }}
          onReady={() => setReady(true)}
          countdown={countdown}
        />

        {savedPhoto !== null && (
          <div
            className="booth-saved-feedback"
            role="status"
            aria-live="polite"
          >
            <span
              className="booth-saved-check"
              aria-hidden="true"
            >
              ✓
            </span>

            Photo {savedPhoto + 1} saved
          </div>
        )}
      </div>

      <aside
        className="booth-controls"
        aria-label="Capture controls"
      >
        <div className="booth-controls-top">
          <div
            className="booth-progress"
            aria-live="polite"
          >
            {taken} / {layout.count}
          </div>

          <div className="digicam-timer">
            <span
              className="digicam-timer-label"
              id="digicam-timer-label"
            >
              TIMER
            </span>

            <div
              className="digicam-timer-options"
              role="group"
              aria-labelledby="digicam-timer-label"
            >
              {TIMER_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`digicam-timer-button ${
                    timerSeconds === option
                      ? 'digicam-timer-button-active'
                      : ''
                  }`}
                  aria-pressed={timerSeconds === option}
                  onClick={() => setTimerSeconds(option)}
                  disabled={busy}
                >
                  {`${option}s`}
                </button>
              ))}
            </div>
          </div>

          <p
            className="booth-help"
            aria-live="polite"
          >
            {selectedPhoto !== null
              ? `Photo ${selectedPhoto + 1} selected for retake.`
              : completed
                ? 'All photos taken.'
                : 'Press the shutter when ready.'}
          </p>
        </div>

        <div className="booth-controls-bottom">
          <button
            type="button"
            className="button button-primary booth-shutter"
            onClick={handleCapture}
            disabled={captureDisabled}
            aria-label={shutterLabel}
            title={shutterLabel}
          >
            <svg
              className="booth-camera-icon"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" />
              <circle cx="12" cy="13" r="3.5" />
            </svg>
          </button>

          <button
            type="button"
            className="booth-effects-toggle"
            onClick={() => setEffectsOpen((open) => !open)}
            aria-expanded={effectsOpen}
            aria-controls={
              effectsOpen
                ? 'booth-effects-panel'
                : undefined
            }
            disabled={busy}
          >
            Effects
          </button>

          {effectsOpen && (
            <div
              id="booth-effects-panel"
              className="booth-effects-panel"
              role="group"
              aria-label="Camera effects"
            >
              {CAMERA_EFFECTS.map((option) => (
                <button
                  type="button"
                  key={option.id}
                  className="booth-effect-option"
                  aria-pressed={effect === option.id}
                  onClick={() => {
                    onEffectChange(option.id)
                    setEffectsOpen(false)
                  }}
                  disabled={busy}
                >
                  <span
                    className="booth-effect-swatch"
                    style={{ filter: option.filter }}
                    aria-hidden="true"
                  />
                  {option.label}
                </button>
              ))}
            </div>
          )}

          {selectedPhoto !== null && (
            <button
              type="button"
              className="button button-outline booth-cancel-retake"
              onClick={cancelRetake}
              disabled={busy}
            >
              Cancel retake
            </button>
          )}

          {completed && selectedPhoto === null && (
            <button
              type="button"
              className="button button-dark booth-next-button"
              onClick={onDesign}
              disabled={busy}
            >
              Continue
            </button>
          )}

          {captureError && (
            <p
              className="inline-error"
              role="alert"
            >
              {captureError}
            </p>
          )}
        </div>
      </aside>

      <div
        className="booth-gallery"
        aria-label="Captured photos"
      >
        <div
          className="shots-row booth-shots-row"
          style={{
            gridTemplateColumns:
              `repeat(${layout.count}, minmax(0, 1fr))`,
          }}
        >
          {Array.from(
            { length: layout.count },
            (_, index) => (
              <button
                key={index}
                type="button"
                className={`shot-thumb ${
                  photos[index]
                    ? 'shot-thumb-filled'
                    : ''
                } ${
                  currentShot === index
                    ? 'shot-thumb-active'
                    : ''
                } ${
                  selectedPhoto === index
                    ? 'shot-thumb-selected'
                    : ''
                } ${
                  freshPhoto === index
                    ? 'shot-thumb-new'
                    : ''
                }`}
                disabled={
                  !photos[index] ||
                  busy ||
                  loading ||
                  Boolean(error) ||
                  !ready ||
                  retakeSlot !== null
                }
                onClick={() => selectRetake(index)}
                aria-pressed={
                  photos[index]
                    ? selectedPhoto === index
                    : undefined
                }
                aria-label={
                  photos[index]
                    ? selectedPhoto === index
                      ? `Photo ${index + 1} selected for retake`
                      : `Select photo ${index + 1} to retake`
                    : `Photo ${index + 1} not taken`
                }
              >
                {photos[index] ? (
                  <img
                    src={photos[index]}
                    alt={`Photo ${index + 1}`}
                  />
                ) : (
                  <span className="shot-thumb-number">
                    {index + 1}
                  </span>
                )}

                {photos[index] && (
                  <span
                    className="shot-retake-indicator"
                    aria-hidden="true"
                  >
                    <span className="booth-retake-symbol">
                      ↻
                    </span>

                    <span className="booth-retake-text">
                      {selectedPhoto === index
                        ? 'Selected'
                        : 'Retake'}
                    </span>
                  </span>
                )}
              </button>
            )
          )}
        </div>
      </div>
    </section>
  )
}

function LayoutPhotos({
  photos,
  layout,
  mini = false,
}: {
  photos: PhotoSlots
  layout: PhotoLayout
  mini?: boolean
}) {
  return (
    <div
      className={
        mini
          ? 'layout-mini-slots'
          : 'layout-strip-slots'
      }
    >
      {layout.slots.map((rect, index) => (
        <div
          key={index}
          className={
            mini
              ? 'layout-mini-slot'
              : 'layout-strip-slot'
          }
          style={photoRectStyle(layout, rect)}
        >
          {photos[index] ? (
            <img
              src={photos[index]}
              alt={
                mini
                  ? ''
                  : `Strip photo ${index + 1}`
              }
            />
          ) : !mini ? (
            <span className="strip-empty">
              {index + 1}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  )
}

/** Preview the exact per-shot clips in their final strip slots. */
function MovingStripSlots({
  clips,
  layout,
}: {
  clips: (StoryClip | null)[]
  layout: PhotoLayout
}) {
  const [sources, setSources] = useState<string[]>([])

  useEffect(() => {
    if (clips.length !== layout.count || clips.some((clip) => !clip)) {
      return
    }

    const urls = clips.map((clip) => URL.createObjectURL(clip!.blob))
    setSources(urls)
    return () => urls.forEach((url) => URL.revokeObjectURL(url))
  }, [clips, layout.count])

  return (
    <div className="layout-strip-slots" aria-label="Animated strip preview">
      {layout.slots.map((rect, index) => (
        <div
          key={index}
          className="layout-strip-slot"
          style={photoRectStyle(layout, rect)}
        >
          {sources[index] && (
            <video
              key={sources[index]}
              src={sources[index]}
              muted
              autoPlay
              loop
              playsInline
              preload="auto"
              aria-label={`Moving photo ${index + 1}`}
            />
          )}
        </div>
      ))}
    </div>
  )
}

type StripPreviewProps = {
  photos: PhotoSlots
  storyClips: (StoryClip | null)[]
  animated: boolean
  onRetake: (index: number) => void
  saving: boolean
  layout: PhotoLayout
  theme: StripTheme
  caption: string
  showDate: boolean
  createdAt: Date
}

function StripPreview({
  photos,
  storyClips,
  animated,
  onRetake,
  saving,
  layout,
  theme,
  caption,
  showDate,
  createdAt,
}: StripPreviewProps) {
  const footerCanvasRef = useRef<HTMLCanvasElement>(null)
  const [revealedSlot, setRevealedSlot] = useState<number | null>(null)

  useEffect(() => {
    const canvas = footerCanvasRef.current
    const ctx = canvas?.getContext('2d')

    if (!ctx) return

    ctx.clearRect(
      0,
      0,
      layout.width,
      layout.height,
    )

    drawStripFooter(
      ctx,
      theme,
      caption,
      showDate,
      createdAt,
      layout,
    )
  }, [layout, theme, caption, showDate, createdAt])

  return (
    <div
      className="strip"
      style={{
        backgroundColor: theme.background,
        color: theme.ink,
        aspectRatio: `${layout.width} / ${layout.height}`,
        '--strip-ratio': layout.width / layout.height,
      } as CSSProperties}
      aria-label={`${layout.name} photo preview`}
    >
      {animated ? (
        <MovingStripSlots clips={storyClips} layout={layout} />
      ) : (
        <LayoutPhotos photos={photos} layout={layout} />
      )}

      {/* Interactive controls are deliberately separate from the export canvas. */}
      <div className="strip-retake-layer" aria-label="Retake a photo">
        {layout.slots.map((rect, index) => (
          <button
            key={index}
            type="button"
            className={`strip-retake-target${revealedSlot === index ? ' strip-retake-revealed' : ''}`}
            style={photoRectStyle(layout, rect)}
            aria-label={`Retake photo ${index + 1}`}
            aria-haspopup="dialog"
            disabled={saving || !photos[index]}
            onClick={(event) => {
              // On touch, reveal the icon first; a second tap confirms intent.
              const touch = window.matchMedia('(hover: none), (pointer: coarse)').matches
              if (touch && event.detail !== 0 && revealedSlot !== index) {
                setRevealedSlot(index)
                return
              }
              setRevealedSlot(null)
              onRetake(index)
            }}
          >
            <span className="strip-retake-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 11a8 8 0 1 0-2.3 5.7" />
                <path d="M20 4v7h-7" />
              </svg>
            </span>
          </button>
        ))}
      </div>

      <canvas
        ref={footerCanvasRef}
        className="strip-text-layer"
        width={layout.width}
        height={layout.height}
        aria-hidden="true"
      />
    </div>
  )
}

export function Photobooth() {
  const [photos, setPhotos] = useState<PhotoSlots>(
    () => Array(PHOTO_COUNT).fill(null)
  )

  const [stage, setStage] =
    useState<'layout' | 'camera' | 'design'>('layout')

  const [layoutId, setLayoutId] =
    useState<PhotoLayoutId>('4-cut')
  const [cameraEffect, setCameraEffect] =
    useState<CameraEffectId>('original')
  const [storyClips, setStoryClips] = useState<(StoryClip | null)[]>(
    () => Array(PHOTO_COUNT).fill(null),
  )
  const [storyExporting, setStoryExporting] = useState(false)
  const [showStoryPreview, setShowStoryPreview] = useState(true)
  const [storyError, setStoryError] = useState<string | null>(null)

  const [retakeSlot, setRetakeSlot] =
    useState<number | null>(null)

  const [themeId, setThemeId] =
    useState<StripTheme['id']>(THEMES[0].id)

  const [caption, setCaption] = useState('')
  const [showDate, setShowDate] = useState(false)
  const [createdAt, setCreatedAt] =
    useState(() => new Date())

  const [downloadStatus, setDownloadStatus] =
    useState<
      'idle' | 'preparing' | 'requested' | 'error'
    >('idle')

  const [saveError, setSaveError] =
    useState<string | null>(null)

  const downloadLock = useRef(false)
  const [restartOpen, setRestartOpen] = useState(false)
  const [pendingRetake, setPendingRetake] = useState<number | null>(null)
  const confirmationOpen = restartOpen || pendingRetake !== null
  const restartDialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = restartDialogRef.current
    if (!dialog) return

    if (confirmationOpen && !dialog.open) {
      dialog.showModal()
    } else if (!confirmationOpen && dialog.open) {
      dialog.close()
    }
  }, [confirmationOpen])

  const theme =
    THEMES.find((item) => item.id === themeId)
    ?? THEMES[0]

  const layout =
    PHOTO_LAYOUTS.find((item) => item.id === layoutId)
    ?? PHOTO_LAYOUTS[0]

  const complete =
    photos.length === layout.count
    && photos.every(Boolean)

  const saving = downloadStatus === 'preparing' || storyExporting
  const storyComplete =
    storyClips.length === layout.count && storyClips.every(Boolean)

  function clearDownloadFeedback() {
    setDownloadStatus('idle')
    setSaveError(null)
  }

  function chooseLayout(id: PhotoLayoutId) {
    if (stage !== 'layout') return

    const chosen = PHOTO_LAYOUTS.find(
      (item) => item.id === id
    )

    if (!chosen) return

    setLayoutId(chosen.id)
    setShowStoryPreview(true)
    setStoryClips(Array(chosen.count).fill(null))
    setStoryError(null)
    setPhotos(Array(chosen.count).fill(null))
    setRetakeSlot(null)
    setCreatedAt(new Date())
    setStage('camera')
    clearDownloadFeedback()
  }

  function savePhoto(index: number, image: string) {
    setPhotos((previous) =>
      previous.map((photo, slot) =>
        slot === index ? image : photo
      )
    )
    // Never export an earlier video with a newly retaken still photo.
    // The completed recording for this shot is assigned a moment later.
    setStoryClips((previous) =>
      previous.map((clip, slot) => (slot === index ? null : clip)),
    )
  }

  function resetSession() {
    setShowStoryPreview(true)
    setStoryClips(Array(PHOTO_COUNT).fill(null))
    setStoryError(null)
    setLayoutId('4-cut')
    setCameraEffect('original')
    setPhotos(Array(PHOTO_COUNT).fill(null))
    setRetakeSlot(null)
    setStage('layout')
    setCreatedAt(new Date())
    setThemeId(THEMES[0].id)
    setCaption('')
    setShowDate(false)
    clearDownloadFeedback()
  }

  function requestReset() {
    if (saving) return

    if (photos.some(Boolean)) {
      setRestartOpen(true)
    } else {
      resetSession()
    }
  }

  function confirmReset() {
    setRestartOpen(false)
    resetSession()
  }

  function designStrip() {
    setRetakeSlot(null)
    setStage('design')
  }

  function requestRetake(index: number) {
    if (saving || confirmationOpen || !photos[index]) return
    setPendingRetake(index)
  }

  function dismissConfirmation() {
    setRestartOpen(false)
    setPendingRetake(null)
  }

  function confirmRetake() {
    if (pendingRetake === null || saving) return
    const index = pendingRetake
    dismissConfirmation()
    clearDownloadFeedback()
    // Preserve the previous photo and clip until a new still is captured.
    setRetakeSlot(index)
    setStage('camera')
  }

  function cancelReviewRetake() {
    setRetakeSlot(null)
    setStage('design')
  }

  async function saveAnimatedStrip() {
    if (!complete || !storyComplete || saving || confirmationOpen) return

    setStoryExporting(true)
    setStoryError(null)
    try {
      const video = await renderStoryStrip(
        storyClips, layout, theme, caption, showDate, createdAt,
      )
      downloadStoryVideo(video)
    } catch (cause) {
      setStoryError(
        cause instanceof Error
          ? cause.message
          : 'Could not prepare the animated photo strip.',
      )
    } finally {
      setStoryExporting(false)
    }
  }

  async function save() {
    if (
      !complete ||
      downloadLock.current ||
      confirmationOpen
    ) return

    downloadLock.current = true
    setSaveError(null)
    setDownloadStatus('preparing')

    try {
      await downloadStrip(
        photos,
        theme,
        caption,
        showDate,
        createdAt,
        layout,
      )

      setDownloadStatus('requested')
    } catch (cause) {
      setSaveError(
        cause instanceof Error
          ? cause.message
          : 'Could not prepare your PNG. Please try again.'
      )
      setDownloadStatus('error')
    } finally {
      downloadLock.current = false
    }
  }

  return (
    <main
      className={`site-shell ${
        stage === 'camera'
          ? 'booth-capture-page'
          : ''
      }`}
    >
      {stage === 'layout' ? (
        <LayoutPicker onSelect={chooseLayout} />
      ) : stage === 'camera' ? (
        <div className="booth-page">
          <CameraSession
            photos={photos}
            layout={layout}
            retakeSlot={retakeSlot}
            effect={cameraEffect}
            onEffectChange={setCameraEffect}
            onStoryShot={(index, clip) => {
              setStoryClips((previous) =>
                previous.map((oldClip, slot) =>
                  slot === index ? clip : oldClip,
                ),
              )
              setStoryError(null)
            }}
            onStoryError={(message) => setStoryError(message)}
            onPhoto={savePhoto}
            onDesign={designStrip}
            onCancelRetake={cancelReviewRetake}
            onReset={requestReset}
          />
        </div>
      ) : (
        <div className="strip-workspace">
          <button
            type="button"
            className="strip-window-close"
            onClick={requestReset}
            disabled={saving}
            aria-label="Start over"
            title="Start over"
          />
          <aside
            className="preview-card"
            aria-label="Photo strip customization"
          >
            <div className="preview-stage">
              <StripPreview
                photos={photos}
                storyClips={storyClips}
                animated={storyComplete && showStoryPreview}
                onRetake={requestRetake}
                saving={saving}
                layout={layout}
                theme={theme}
                caption={caption}
                showDate={showDate}
                createdAt={createdAt}
              />
              {storyComplete && (
                <button
                  type="button"
                  className="booth-story-preview-toggle"
                  onClick={() => setShowStoryPreview((current) => !current)}
                  aria-pressed={showStoryPreview}
                  disabled={saving}
                >
                  {showStoryPreview ? 'Show still strip' : 'Preview moving strip'}
                </button>
              )}
            </div>

            <div className="customizer">
              <span className="field-label">
                Background
              </span>

              <div className="theme-options">
                {THEMES.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={`theme-option ${
                      themeId === option.id
                        ? 'theme-option-selected'
                        : ''
                    }`}
                    onClick={() => {
                      setThemeId(option.id)
                      clearDownloadFeedback()
                    }}
                    disabled={saving}
                    aria-pressed={themeId === option.id}
                    title={option.detail}
                  >
                    <div
                      className="theme-swatch"
                      style={{
                        backgroundColor:
                          option.background,
                        aspectRatio: `${layout.width} / ${layout.height}`,
                        '--strip-ratio': layout.width / layout.height,
                      } as CSSProperties}
                      aria-hidden="true"
                    >
                      <LayoutPhotos
                        photos={photos}
                        layout={layout}
                        mini
                      />
                    </div>

                    <span className="theme-name">
                      {option.name}
                    </span>
                  </button>
                ))}
              </div>

              <label
                className="field-label"
                htmlFor="strip-caption"
              >
                Caption
              </label>

              <input
                id="strip-caption"
                className="caption-input"
                value={caption}
                onChange={(event) => {
                  setCaption(event.target.value)
                  clearDownloadFeedback()
                }}
                disabled={saving}
                maxLength={38}
                placeholder="Optional"
              />

              <label className="date-toggle">
                <input
                  type="checkbox"
                  checked={showDate}
                  onChange={(event) => {
                    setShowDate(event.target.checked)
                    clearDownloadFeedback()
                  }}
                  disabled={saving}
                />

                <span>Date</span>
              </label>

              <button
                type="button"
                className="button button-download"
                onClick={() => void save()}
                disabled={!complete || saving}
                aria-busy={saving}
              >
                <span className="download-button-content">
                  {saving && (
                    <span
                      className="download-spinner"
                      aria-hidden="true"
                    />
                  )}

                  {downloadStatus === 'preparing'
                    ? 'Preparing PNG…'
                    : downloadStatus === 'requested'
                      ? 'Download again'
                      : downloadStatus === 'error'
                        ? 'Try download again'
                        : 'Download PNG'}
                </span>
              </button>

              {storyComplete && (
                <button
                  type="button"
                  className="button booth-story-download"
                  onClick={() => void saveAnimatedStrip()}
                  disabled={saving}
                  aria-busy={storyExporting}
                >
                  {storyExporting
                    ? 'Creating animated strip…'
                    : 'Download Story Video'}
                </button>
              )}

              {storyComplete && (
                <p className="booth-story-note">
                  All photo slots move together in the original strip shape.
                  Video format depends on browser support.
                </p>
              )}

              {(storyError || (complete && !storyComplete)) && (
                <p className="download-feedback" role="status">
                  Story video unavailable: {storyError || 'Retake any photo whose recording failed.'}
                </p>
              )}

              {downloadStatus === 'preparing' && (
                <p
                  className="download-feedback"
                  role="status"
                  aria-live="polite"
                >
                  Creating your high-quality photo strip…
                </p>
              )}

              {downloadStatus === 'requested' && (
                <p
                  className="download-feedback download-feedback-requested"
                  role="status"
                  aria-live="polite"
                >
                  <span aria-hidden="true">
                    ✓{' '}
                  </span>
                  Download requested. Check your browser's Downloads.
                </p>
              )}

              {downloadStatus === 'error' && (
                <div
                  className="download-feedback download-feedback-error"
                  role="alert"
                >
                  <strong>
                    Couldn't prepare your PNG.
                  </strong>
                  <span>{saveError}</span>
                  <span>
                    Your photos are still here.
                    Select Try download again.
                  </span>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      <dialog
        ref={restartDialogRef}
        className="restart-confirmation"
        role="alertdialog"
        aria-labelledby="restart-confirmation-title"
        aria-describedby="restart-confirmation-description"
        onCancel={dismissConfirmation}
        onClose={dismissConfirmation}
      >
        <div className="restart-confirmation-content">
          <h2 id="restart-confirmation-title">
            {pendingRetake === null ? 'Start over?' : `Retake photo ${pendingRetake + 1}?`}
          </h2>

          <p id="restart-confirmation-description">
            {pendingRetake === null
              ? "This will erase your photos and videos and reset your strip settings. You won't be able to recover them afterward."
              : 'Return to the camera to replace this photo and its video. Your other photos will stay the same.'}
          </p>

          <div className="restart-confirmation-actions">
            <button
              type="button"
              className="button button-outline restart-confirmation-cancel"
              autoFocus
              onClick={dismissConfirmation}
            >
              {pendingRetake === null ? 'Keep my photos' : 'Cancel'}
            </button>

            <button
              type="button"
              className="button restart-confirmation-delete"
              onClick={pendingRetake === null ? confirmReset : confirmRetake}
            >
              {pendingRetake === null ? 'Delete & start over' : 'Retake photo'}
            </button>
          </div>
        </div>
      </dialog>
    </main>
  )
}
