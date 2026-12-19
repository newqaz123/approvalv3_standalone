'use client'

import React, { useState, useTransition } from 'react'
import { Building2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslations } from '@/lib/i18n/client'
import type { CompanySetup } from '@/lib/organization/company-setup'
import { setupCompany } from '@/server-actions/organization'

export function CompanySetupPanel({ setup }: { setup: CompanySetup }) {
  const t = useTranslations()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, startTransition] = useTransition()
  const ready = setup.kind === 'restore' || (setup.kind === 'create' && name.trim().length > 0)

  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (setup.kind === 'conflict' || !ready || saving) return
    setError(null)
    startTransition(async () => {
      try {
        const result = await setupCompany(setup.kind === 'create'
          ? { kind: 'create', name: name.trim() }
          : { kind: 'restore', unitId: setup.unitId })
        if (!result.saved) setError(t('admin.companySetupChanged'))
      } catch {
        setError(t('admin.companySetupFailed'))
      }
    })
  }

  return (
    <section
      data-testid="company-setup"
      aria-labelledby="company-setup-title"
      className="mx-auto max-w-lg rounded-xl border bg-background shadow-sm"
    >
      <div className="flex items-center gap-3 border-b bg-muted/40 px-5 py-4">
        <span className="rounded-md border bg-background p-2 text-slate-600">
          <Building2 className="h-5 w-5" aria-hidden="true" />
        </span>
        <h2 id="company-setup-title" className="text-lg font-semibold">
          {setup.kind === 'restore' ? t('admin.restoreCompany') : t('admin.setupOrganization')}
        </h2>
      </div>
      {setup.kind === 'conflict' ? (
        <p role="alert" className="p-5 text-sm">{t('admin.companySetupConflict')}</p>
      ) : (
        <form onSubmit={submit} className="space-y-5 p-5">
          {setup.kind === 'create' ? (
            <>
              <p className="text-sm text-muted-foreground">{t('admin.setupOrganizationHelp')}</p>
              <div className="space-y-2">
                <Label htmlFor="company-name">{t('admin.companyName')}</Label>
                <Input
                  id="company-name"
                  autoComplete="organization"
                  required
                  disabled={saving}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value)
                    setError(null)
                  }}
                />
              </div>
            </>
          ) : (
            <p className="break-words text-sm">
              {t('admin.restoreCompanyHelp', { company: setup.name })}
            </p>
          )}
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <Button type="submit" disabled={!ready || saving} className="w-full sm:w-auto">
            {saving ? t('common.saving') : setup.kind === 'create' ? t('admin.createCompany') : t('admin.restoreCompany')}
          </Button>
        </form>
      )}
    </section>
  )
}
