'use client'

import React, { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { UnitTreeSelect } from '@/components/organization/UnitTreeSelect'
import type { OrganizationUnitNode } from '@/lib/organization/model'
import { createOrganizationUnit } from '@/server-actions/organization'
import { useTranslations } from '@/lib/i18n/client'

/** Presentational form body so pending/error states stay SSR-testable. */
export function CreateUnitDialogView({
  units,
  name,
  parentId,
  firstUnit = false,
  error,
  saving,
  onNameChange,
  onParentChange,
  onSave,
  onCancel,
}: {
  units: readonly OrganizationUnitNode[]
  name: string
  parentId: string
  firstUnit?: boolean
  error: string | null
  saving: boolean
  onNameChange?: (name: string) => void
  onParentChange?: (parentId: string) => void
  onSave?: () => void
  onCancel?: () => void
}): React.JSX.Element {
  const t = useTranslations()
  const ready = name.trim().length > 0 && parentId.length > 0
  return (
    <form
      data-testid="create-unit-dialog"
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready && !saving) onSave?.()
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="create-unit-name-input">{t('admin.unitName')}</Label>
        <Input
          id="create-unit-name-input"
          data-testid="create-unit-name-input"
          value={name}
          autoComplete="off"
          disabled={saving}
          onChange={(event) => onNameChange?.(event.target.value)}
        />
      </div>
      {!firstUnit ? (
        <div className="space-y-2">
          <Label htmlFor="create-unit-parent-select">{t('admin.parentUnit')}</Label>
          <UnitTreeSelect
            units={units}
            value={parentId || null}
            onChange={(unitId) => onParentChange?.(unitId)}
            disabled={saving}
            triggerId="create-unit-parent-select"
            triggerTestId="create-unit-parent-select"
            searchTestId="create-unit-parent-search"
            placeholder={t('admin.selectParentUnit')}
          />
        </div>
      ) : null}
      {error ? (
        <p role="alert" data-testid="create-unit-error" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          data-testid="create-unit-save"
          disabled={saving || !ready}
        >
          {saving ? t('common.saving') : t('admin.createUnit')}
        </Button>
        <Button
          type="button"
          variant="outline"
          data-testid="create-unit-cancel"
          disabled={saving}
          onClick={onCancel}
        >
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  )
}

export function CreateUnitDialog({ units }: { units: readonly OrganizationUnitNode[] }): React.JSX.Element {
  const t = useTranslations()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [selectedParentId, setSelectedParentId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const company = units.find((unit) => unit.parentId === null && unit.isActive)
  if (!company) return <></>
  const firstUnit = !units.some((unit) => unit.isActive && unit.parentId === company.id)
  const parentId = firstUnit ? company.id : selectedParentId
  const title = firstUnit ? t('admin.createFirstUnit') : t('admin.createUnit')

  function reset() {
    setName('')
    setSelectedParentId('')
    setError(null)
    setSaving(false)
  }

  async function handleSave() {
    setError(null)
    setSaving(true)
    try {
      const result = await createOrganizationUnit({
        name,
        parentId,
      })
      if ('errorKey' in result) {
        setError(t(result.errorKey))
        return
      }
      setOpen(false)
      reset()
      router.refresh()
    } catch {
      // Failure keeps the typed name/parent so the user can correct them.
      setError(t('admin.createUnitFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) return
        setOpen(next)
        if (!next) reset()
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" data-testid="create-unit-open">{title}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="px-4 sm:pl-0">{title}</DialogTitle>
          <DialogDescription className="break-words">
            {firstUnit ? t('admin.createFirstUnitHelp', { company: company.name }) : t('admin.createUnitHelp')}
          </DialogDescription>
        </DialogHeader>
        <CreateUnitDialogView
          units={units}
          name={name}
          parentId={parentId}
          firstUnit={firstUnit}
          error={error}
          saving={saving}
          onNameChange={(value) => {
            setName(value)
            setError(null)
          }}
          onParentChange={(value) => {
            setSelectedParentId(value)
            setError(null)
          }}
          onSave={() => {
            void handleSave()
          }}
          onCancel={() => {
            setOpen(false)
            reset()
          }}
        />
      </DialogContent>
    </Dialog>
  )
}
