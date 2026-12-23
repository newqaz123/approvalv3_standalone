'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import { useTranslations } from '@/lib/i18n/client'
import { PreviewZoom } from './preview-zoom'

interface MobilePdfPreviewProps {
  url: string
  loading: ReactNode
  error: ReactNode
}

export function MobilePdfPreview({ url, loading, error }: MobilePdfPreviewProps) {
  const t = useTranslations()
  const [preview, setPreview] = useState<{ pdf: PDFDocumentProxy; ratio: number }>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let task: PDFDocumentLoadingTask | undefined
    let closed = false

    async function load() {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
      if (closed) return
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
        import.meta.url
      ).toString()
      task = pdfjs.getDocument({
        url,
        cMapUrl: '/pdfjs/cmaps/',
        standardFontDataUrl: '/pdfjs/standard_fonts/',
        wasmUrl: '/pdfjs/wasm/',
        iccUrl: '/pdfjs/iccs/',
      })
      const pdf = await task.promise
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 })
      if (!closed) setPreview({ pdf, ratio: first.width / first.height })
    }

    load().catch(() => {
      if (!closed) setFailed(true)
    })
    return () => {
      closed = true
      void task?.destroy()
    }
  }, [url])

  if (failed) return error
  if (!preview) return loading
  const { pdf, ratio } = preview
  return (
    <PreviewZoom kind="pdf">
      <div role="group" aria-label={t('requests.pdfPreview')}>
        {Array.from({ length: pdf.numPages }, (_, index) => (
          <PdfPage key={index} pdf={pdf} number={index + 1} ratio={ratio} />
        ))}
      </div>
    </PreviewZoom>
  )
}

// Limit bitmap memory per page, including high-DPI screens at max zoom.
const MAX_PIXELS = 4_000_000

function renderPage(page: PDFPageProxy, width: number) {
  const base = page.getViewport({ scale: 1 })
  const scale = Math.min(
    width * window.devicePixelRatio / base.width,
    Math.sqrt(MAX_PIXELS / (base.width * base.height))
  )
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(viewport.width)
  canvas.height = Math.ceil(viewport.height)
  canvas.className = 'h-full w-full'
  return { canvas, task: page.render({ canvas, viewport }), ratio: base.width / base.height }
}

function PdfPage({ pdf, number, ratio }: { pdf: PDFDocumentProxy; number: number; ratio: number }) {
  const t = useTranslations()
  const ref = useRef<HTMLDivElement>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const slot = ref.current!
    let timer: number
    let task: RenderTask | undefined
    let page: PDFPageProxy | undefined
    let width = 0

    function replaceCanvas(canvas?: HTMLCanvasElement) {
      const previous = slot.querySelector('canvas')
      if (previous) previous.width = 0
      slot.replaceChildren(...(canvas ? [canvas] : []))
    }

    function clear() {
      width = 0
      window.clearTimeout(timer)
      task?.cancel()
      task = undefined
      replaceCanvas()
      page?.cleanup()
    }

    async function draw(targetWidth: number) {
      try {
        page = await pdf.getPage(number)
        if (width !== targetWidth) return
        const render = renderPage(page, width)
        slot.style.aspectRatio = String(render.ratio)
        task = render.task
        await task.promise
        if (task === render.task) {
          replaceCanvas(render.canvas)
          setFailed(false)
        }
      } catch (error) {
        if (width === targetWidth && !(error instanceof Error && error.name === 'RenderingCancelledException')) {
          setFailed(true)
        }
      }
    }

    // Scale the existing bitmap during a pinch, then replace it once the
    // width settles. Offscreen pages keep only their space in the document.
    const resize = new ResizeObserver(([entry]) => {
      const nextWidth = Math.round(entry.contentRect.width)
      if (!nextWidth || nextWidth === width) return
      const delay = width ? 150 : 0
      width = nextWidth
      window.clearTimeout(timer)
      task?.cancel()
      task = undefined
      timer = window.setTimeout(() => draw(nextWidth), delay)
    })
    const visibility = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        resize.observe(slot)
      } else {
        resize.unobserve(slot)
        clear()
      }
    })
    visibility.observe(slot)
    return () => {
      visibility.disconnect()
      resize.disconnect()
      clear()
    }
  }, [pdf, number])

  return (
    <div className="px-[2%] py-[1%]">
      <div
        ref={ref}
        role="img"
        aria-label={t('requests.pdfPage', { page: number, total: pdf.numPages })}
        className="bg-white shadow-sm"
        style={{ aspectRatio: ratio }}
      />
      {failed && <p className="p-2 text-sm text-slate-600">{t('requests.error.preview')}</p>}
    </div>
  )
}
