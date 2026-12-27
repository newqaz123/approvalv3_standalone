'use client'

import type { Translator } from '@/lib/i18n/messages'
import { useTranslations } from '@/lib/i18n/client'
import { formatFileSize as defaultFormatFileSize } from '@/lib/format-file-size'
import { useEffect, useMemo, useState } from 'react'
import { Download, FileText, Loader2, X } from 'lucide-react'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import { MobilePdfPreview } from './mobile-pdf-preview'
import { PreviewZoom } from './preview-zoom'
import {
  getFilePreviewKind,
  getFilePreviewTypeLabel,
  type FilePreviewKind,
} from '@/lib/file-preview'
import { cn } from '@/lib/utils'

interface PreviewFile {
  id: string
  fileName: string
  fileType?: string | null
  fileSize?: number | null
}

interface FilePreviewDialogProps {
  file: PreviewFile | null
  url: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDownload: (file: PreviewFile) => void
  formatFileSize?: (bytes: number) => string
}

type LoadState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'text'; text: string }
  | { status: 'xlsx'; sheets: Array<{ name: string; rows: string[][] }> }
  | { status: 'error' }

function normalizeCell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toLocaleString()
  return String(value)
}

export function FilePreviewDialog({
  file,
  url,
  open,
  onOpenChange,
  onDownload,
  formatFileSize = defaultFormatFileSize,
}: FilePreviewDialogProps) {
  const t = useTranslations()
  const mobile = useMediaQuery('(pointer: coarse), (max-width: 767px)')
  const [loadState, setLoadState] = useState<LoadState>({ status: 'idle' })
  const previewKind = useMemo<FilePreviewKind>(
    () => (file ? getFilePreviewKind(file) : 'unsupported'),
    [file]
  )
  const fileTypeLabel = useMemo(
    () => (file ? getFilePreviewTypeLabel(file) : 'File'),
    [file]
  )

  useEffect(() => {
    if (
      !open || !file || !url ||
      (previewKind !== 'text' && previewKind !== 'docx' && previewKind !== 'xlsx')
    ) {
      setLoadState({ status: 'idle' })
      return
    }

    const controller = new AbortController()
    const { signal } = controller
    const loadPreviewContent = async () => {
      setLoadState({ status: 'loading' })

      try {
        const response = await fetch(url, { signal })
        if (signal.aborted) return
        if (!response.ok) {
          throw new Error(`Preview request failed with ${response.status}`)
        }

        if (previewKind === 'text') {
          const text = await response.text()
          if (!signal.aborted) setLoadState({ status: 'text', text })
          return
        }

        const arrayBuffer = await response.arrayBuffer()
        if (signal.aborted) return

        if (previewKind === 'docx') {
          const mammoth = await import('mammoth')
          if (signal.aborted) return
          const result = await mammoth.extractRawText({ arrayBuffer })
          if (!signal.aborted) setLoadState({ status: 'text', text: result.value.trim() })
          return
        }

        const XLSX = await import('xlsx')
        if (signal.aborted) return
        const workbook = XLSX.read(arrayBuffer, { type: 'array' })
        const sheets = workbook.SheetNames.map((name) => {
          const rows = XLSX.utils
            .sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, blankrows: false })
            .map((row) => row.map(normalizeCell))
          return { name, rows }
        })

        setLoadState({ status: 'xlsx', sheets })
      } catch (error) {
        if (signal.aborted) return
        console.error('[FilePreviewDialog] Failed to load preview:', error)
        setLoadState({ status: 'error' })
      }
    }

    void loadPreviewContent()
    return () => controller.abort()
  }, [file, open, previewKind, url])

  const fileSizeLabel = file ? formatFileSize(file.fileSize ?? NaN) : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        className="max-w-5xl gap-0 overflow-hidden p-0 grid-rows-[auto_minmax(0,1fr)] pointer-coarse:h-full pointer-fine:h-[88vh] pointer-fine:max-h-[88vh]"
      >
        <DialogHeader className="flex flex-row items-center gap-3 space-y-0 border-b px-3.5 pb-2 pt-1 text-left shrink-0 pointer-fine:pt-3">
          <div
            className={cn(
              'flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[9.5px] font-bold tracking-wider',
              previewKind === 'pdf' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'
            )}
          >
            {fileTypeLabel}
          </div>
          <div className="min-w-0 flex-1">
            <DialogTitle className="line-clamp-2 break-words text-[15.5px] font-semibold leading-snug tracking-tight">
              {file?.fileName || t('requests.filePreview')}
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-[12.5px] text-slate-500">
              {fileTypeLabel}
              {fileSizeLabel ? ` · ${fileSizeLabel}` : ''}
            </DialogDescription>
          </div>
          {file ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-11 w-11 shrink-0 text-slate-700"
              onClick={() => onDownload(file)}
            >
              <Download className="h-5 w-5" />
              <span className="sr-only">{t('requests.download')}</span>
            </Button>
          ) : null}
          <DialogClose className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-slate-700 transition-colors hover:bg-slate-100">
            <X className="h-5 w-5" />
            <span className="sr-only">{t('requests.close')}</span>
          </DialogClose>
        </DialogHeader>

        <div key={url} className="min-h-0 flex-1 overflow-auto bg-slate-100">
          {open && renderPreviewContent(
            t,
            previewKind,
            url,
            loadState,
            mobile,
            file ? () => onDownload(file) : undefined
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function renderPreviewContent(
  t: Translator,
  kind: FilePreviewKind,
  url: string | null,
  loadState: LoadState,
  mobile: boolean,
  onDownload?: () => void
) {
  const error = <PreviewMessage message={t('requests.error.preview')} onDownload={onDownload} />
  if (!url) {
    return error
  }

  const loading = (
    <div className="flex min-h-full items-center justify-center gap-2 text-sm text-slate-600">
      <Loader2 className="h-4 w-4 animate-spin" />
      {t('requests.loadingPreview')}
    </div>
  )

  if (kind === 'pdf') {
    if (mobile) return <MobilePdfPreview url={url} loading={loading} error={error} />
    return <iframe src={url} title={t('requests.pdfPreview')} className="h-full min-h-0 w-full bg-white pointer-fine:h-full pointer-fine:min-h-[70vh]" />
  }

  if (kind === 'image') {
    return <PreviewZoom kind="image" url={url} error={error} />
  }

  if (kind === 'unsupported') {
    return (
      <PreviewMessage
        message={t('requests.previewUnsupported')}
        onDownload={onDownload}
      />
    )
  }

  if (loadState.status === 'loading') return loading
  if (loadState.status === 'error') return error

  if (loadState.status === 'text') {
    const text = (
      <pre className="min-h-full whitespace-pre-wrap break-words bg-white p-4 text-sm leading-6 text-slate-800">
        {loadState.text || t('requests.noTextContent')}
      </pre>
    )
    return mobile ? <PreviewZoom>{text}</PreviewZoom> : text
  }

  if (loadState.status === 'xlsx') {
    const workbook = <WorkbookPreview sheets={loadState.sheets} mobile={mobile} />
    return mobile && loadState.sheets.length ? <PreviewZoom>{workbook}</PreviewZoom> : workbook
  }

  return <PreviewMessage message={t('requests.preparingPreview')} />
}

function PreviewMessage({
  message,
  onDownload,
}: {
  message: string
  onDownload?: () => void
}) {
  const t = useTranslations()
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-3 p-6 text-center text-slate-600">
      <FileText className="h-10 w-10 text-slate-400" />
      <p className="max-w-md text-sm">{message}</p>
      {onDownload ? (
        <Button type="button" className="mt-2" onClick={onDownload}>
          <Download className="h-4 w-4" />
          {t('requests.download')}
        </Button>
      ) : null}
    </div>
  )
}

function WorkbookPreview({ sheets, mobile }: { sheets: Array<{ name: string; rows: string[][] }>; mobile: boolean }) {
  const t = useTranslations()
  if (sheets.length === 0) {
    return <PreviewMessage message={t('requests.noSpreadsheetData')} />
  }

  return (
    <div className={cn('space-y-6 bg-white p-4', mobile && 'w-max min-w-full')}>
      {sheets.map((sheet) => (
        <section key={sheet.name}>
          <h3 className="mb-2 text-sm font-semibold text-slate-900">{sheet.name}</h3>
          {sheet.rows.length === 0 ? (
            <p className="text-sm text-slate-500">{t('requests.emptySheet')}</p>
          ) : (
            <div className={cn('rounded-md border', !mobile && 'overflow-x-auto')}>
              <table className="min-w-full border-collapse text-left text-xs">
                <tbody>
                  {sheet.rows.map((row, rowIndex) => (
                    <tr key={`${sheet.name}-${rowIndex}`} className={rowIndex === 0 ? 'bg-slate-100' : undefined}>
                      {row.map((cell, cellIndex) => (
                        <td key={`${sheet.name}-${rowIndex}-${cellIndex}`} className="border px-2 py-1 align-top">
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
    </div>
  )
}
