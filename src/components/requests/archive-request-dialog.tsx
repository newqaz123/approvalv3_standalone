'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useTranslations } from '@/lib/i18n/client'
import { archiveRequest } from '@/server-actions/requests'

interface ArchiveRequestDialogProps {
  request: { id: string; title: string } | null
  onOpenChange: (open: boolean) => void
  onArchived: (requestId: string) => void
  onCloseAutoFocus: (event: Event) => void
}

export function ArchiveRequestDialog({ request, onOpenChange, onArchived, onCloseAutoFocus }: ArchiveRequestDialogProps) {
  const t = useTranslations()
  const [isPending, setIsPending] = useState(false)
  const [failed, setFailed] = useState(false)

  async function handleArchive() {
    if (!request || isPending) return
    setFailed(false)
    setIsPending(true)

    try {
      const result = await archiveRequest(request.id)
      if (!result.success) {
        setFailed(true)
        return
      }
      onArchived(request.id)
      onOpenChange(false)
      toast.success(t('admin.archiveSucceeded'))
    } catch {
      setFailed(true)
    } finally {
      setIsPending(false)
    }
  }

  function handleOpenChange(open: boolean) {
    if (isPending) return
    if (!open) setFailed(false)
    onOpenChange(open)
  }

  return (
    <AlertDialog open={request !== null} onOpenChange={handleOpenChange}>
      <AlertDialogContent
        className="max-w-[min(28rem,calc(100%-2rem))] rounded-lg"
        onCloseAutoFocus={onCloseAutoFocus}
        onEscapeKeyDown={(event) => { if (isPending) event.preventDefault() }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t('requests.archiveRequestTitle')}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">
            {t('requests.archiveRequestDescription', { title: request?.title ?? '' })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {failed && <p role="alert" className="text-sm text-destructive">{t('admin.archiveFailed')}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>{t('common.cancel')}</AlertDialogCancel>
          <Button type="button" onClick={handleArchive} disabled={isPending}>
            {t(isPending ? 'requests.archiveRequestPending' : 'requests.archiveRequestConfirm')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
