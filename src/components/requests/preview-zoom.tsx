'use client'

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Minus, Plus, RotateCcw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslations } from '@/lib/i18n/client'
import { cn } from '@/lib/utils'

const MAX_ZOOM = 4
const STEP = 0.25

type Point = { x: number; y: number }
type Anchor = { point: Point; content: Point }

function touchPair(touches: TouchList) {
  const a = touches[0]
  const b = touches[1]
  return {
    point: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 },
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  }
}

function anchorAt(content: HTMLElement, zoom: number, point: Point): Anchor {
  const rect = content.getBoundingClientRect()
  return { point, content: { x: (point.x - rect.left) / zoom, y: (point.y - rect.top) / zoom } }
}

function clampZoom(value: number) {
  return Math.max(1, Math.min(MAX_ZOOM, Math.round(value * 100) / 100))
}

type PreviewZoomProps =
  | { kind: 'image'; url: string; error: ReactNode }
  | { kind?: 'document' | 'pdf'; children: ReactNode }

export function PreviewZoom(props: PreviewZoomProps) {
  const t = useTranslations()
  const isImage = props.kind === 'image'
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const [image, setImage] = useState<{ width: number; height: number } | null>()
  const failed = image === null
  const [view, setView] = useState<{ zoom: number; anchor?: Anchor }>({ zoom: 1 })
  const { zoom } = view
  const currentZoom = useRef(zoom)

  // Keep the same part of the file under the fingers, even when a centered
  // image grows past the viewport and starts scrolling in a new direction.
  useLayoutEffect(() => {
    currentZoom.current = zoom
    if (!view.anchor || !viewport.current || !content.current) return
    const { point, content: offset } = view.anchor
    const rect = content.current.getBoundingClientRect()
    viewport.current.scrollBy(rect.left + offset.x * zoom - point.x, rect.top + offset.y * zoom - point.y)
  }, [view, zoom])

  function changeZoom(value: number) {
    const frame = viewport.current!
    const rect = frame.getBoundingClientRect()
    const center = { x: rect.left + frame.clientWidth / 2, y: rect.top + frame.clientHeight / 2 }
    setView({ zoom: clampZoom(value), anchor: anchorAt(content.current!, zoom, center) })
  }

  useEffect(() => {
    if (failed) return
    const frame = viewport.current!
    const surface = content.current!
    let pinch: { anchor: Anchor; distance: number; zoom: number } | undefined
    let trackpad: { anchor: Anchor; zoom: number } | undefined

    function start(event: TouchEvent) {
      if (event.touches.length !== 2) return
      if (event.cancelable) event.preventDefault()
      trackpad = undefined
      const { distance, point } = touchPair(event.touches)
      const zoom = currentZoom.current
      if (distance) pinch = { anchor: anchorAt(surface, zoom, point), distance, zoom }
    }

    function move(event: TouchEvent) {
      if (!pinch || event.touches.length !== 2) return
      if (event.cancelable) event.preventDefault()
      const { distance, point } = touchPair(event.touches)
      setView({ zoom: clampZoom(pinch.zoom * distance / pinch.distance), anchor: { ...pinch.anchor, point } })
    }

    function end() {
      pinch = undefined
      trackpad = undefined
    }

    // Safari on macOS emits gesture events for trackpad pinches. On iOS
    // prefer the two touches above, which also provide a moving midpoint.
    function gesture(event: Event) {
      event.preventDefault()
      if (pinch) return
      const { clientX: x, clientY: y, scale } = event as MouseEvent & { scale: number }
      if (event.type === 'gesturestart') {
        const zoom = currentZoom.current
        trackpad = { zoom, anchor: anchorAt(surface, zoom, { x, y }) }
      } else if (trackpad) {
        setView({ zoom: clampZoom(trackpad.zoom * scale), anchor: trackpad.anchor })
      }
    }

    function wheel(event: WheelEvent) {
      if ((!isImage && !event.ctrlKey) || !event.deltaY) return
      event.preventDefault()
      const zoom = currentZoom.current
      const delta = event.deltaY * (event.deltaMode === 0 ? 1 : 16)
      setView({
        zoom: clampZoom(zoom * Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002))),
        anchor: anchorAt(surface, zoom, { x: event.clientX, y: event.clientY }),
      })
    }

    // React makes touchmove and wheel passive. Only intercept a pinch or
    // zoom wheel here, leaving one-finger momentum scrolling to the browser.
    const listeners = new AbortController()
    const options = { signal: listeners.signal, passive: false }
    frame.addEventListener('touchstart', start, options)
    frame.addEventListener('touchmove', move, options)
    frame.addEventListener('touchend', end, options)
    frame.addEventListener('touchcancel', end, options)
    frame.addEventListener('wheel', wheel, options)
    frame.addEventListener('gesturestart', gesture, options)
    frame.addEventListener('gesturechange', gesture, options)
    frame.addEventListener('gestureend', end, options)
    return () => listeners.abort()
  }, [isImage, failed])

  if (isImage && failed) return props.error

  // Fit both dimensions without upscaling small originals. Container units
  // follow the sheet as it expands, without needing another resize observer.
  const imageWidth = image
    ? `min(${image.width * zoom}px, ${100 * zoom}cqw, ${100 * zoom * image.width / image.height}cqh)`
    : 'auto'
  const documentStyle = props.kind === 'pdf'
    ? { width: `${zoom * 100}%` }
    : { transform: `scale(${zoom})` }

  return (
    <div className="flex h-full flex-col">
      <div
        ref={viewport}
        role="region"
        aria-label={t('requests.attachmentPreview')}
        tabIndex={0}
        className={cn(
          'min-h-0 flex-1 touch-pan-x touch-pan-y overflow-auto overscroll-contain [overflow-anchor:none] focus-visible:outline-offset-[-2px]',
          isImage && 'flex select-none p-2 [container-type:size]',
          isImage && zoom > 1 && 'cursor-grab active:cursor-grabbing'
        )}
        onPointerDown={(event) => {
          if (!isImage || zoom === 1 || event.pointerType !== 'mouse' || event.button !== 0) return
          const frame = event.currentTarget
          frame.setPointerCapture(event.pointerId)
          drag.current = { id: event.pointerId, x: event.clientX + frame.scrollLeft, y: event.clientY + frame.scrollTop }
        }}
        onPointerMove={(event) => {
          const start = drag.current
          if (start?.id === event.pointerId) event.currentTarget.scrollTo(start.x - event.clientX, start.y - event.clientY)
        }}
        onLostPointerCapture={() => { drag.current = null }}
      >
        <div
          ref={content}
          className={isImage ? 'm-auto shrink-0' : 'min-h-full origin-top-left'}
          style={isImage ? undefined : documentStyle}
        >
          {isImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={props.url}
              alt={t('requests.attachmentPreview')}
              draggable={false}
              onLoad={({ currentTarget }) => setImage({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
              onError={() => setImage(null)}
              className="max-w-none rounded bg-white"
              style={{ width: imageWidth }}
            />
          ) : props.children}
        </div>
      </div>
      <div
        role="group"
        aria-label={t('requests.previewZoom')}
        className="flex shrink-0 touch-manipulation items-center justify-center gap-1 border-t bg-white pb-safe text-slate-700"
      >
        <Button type="button" variant="ghost" size="icon" aria-label={t('requests.zoomOut')} disabled={zoom <= 1} onClick={() => changeZoom(zoom - STEP)}>
          <Minus />
        </Button>
        <output className="w-14 text-center text-sm font-semibold tabular-nums">{Math.round(zoom * 100)}%</output>
        <Button type="button" variant="ghost" size="icon" aria-label={t('requests.zoomIn')} disabled={zoom >= MAX_ZOOM} onClick={() => changeZoom(zoom + STEP)}>
          <Plus />
        </Button>
        <span className="mx-1 h-5 w-px bg-slate-200" />
        <Button type="button" variant="ghost" size="icon" aria-label={t('requests.resetZoom')} title={t('requests.resetZoom')} disabled={zoom === 1} onClick={() => changeZoom(1)}>
          <RotateCcw />
        </Button>
      </div>
    </div>
  )
}
