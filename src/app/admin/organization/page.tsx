import { Network } from 'lucide-react'
import { requireAdmin } from '@/lib/auth'
import { BackButton } from '@/components/admin/back-button'
import { ApprovalChainsPanel } from '@/components/organization/ApprovalChainsPanel'
import { CompanySetupPanel } from '@/components/organization/CompanySetupPanel'
import { CreateUnitDialog } from '@/components/organization/CreateUnitDialog'
import { OrganizationTabs } from '@/components/organization/OrganizationTabs'
import { OrganizationWorkspace } from '@/components/organization/OrganizationWorkspace'
import { PositionAdminPanel } from '@/components/organization/PositionAdminPanel'
import { getApprovalChainsData } from '@/server-actions/approval-routes'
import { getOrganizationWorkspaceData, type WorkspaceSnapshot } from '@/server-actions/organization'
import type { ApprovalPhase } from '@/lib/approval-routes/definition'
import { createTranslator } from '@/lib/i18n/messages'
import { getRequestLocale } from '@/lib/i18n/server'

export async function generateMetadata() {
  const t = createTranslator(await getRequestLocale())
  return { title: `${t('admin.organization')} | ${t('admin.admin')}` }
}

function positionSnapshot({ positions, units, assignments }: WorkspaceSnapshot) {
  const counts = new Map<string, number>()
  for (const { positionId, isActive } of assignments) {
    if (isActive) counts.set(positionId, (counts.get(positionId) ?? 0) + 1)
  }
  return {
    positions,
    units: units.map(({ id, name }) => ({ id, name })),
    activeAssignmentCounts: [...counts],
  }
}

export default async function OrganizationPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const t = createTranslator(await getRequestLocale())
  await requireAdmin()
  const params = await searchParams
  const panel = params.panel === 'positions' ? 'positions' : params.panel === 'chains' ? 'chains' : null
  const snapshot = panel === 'chains' ? null : await getOrganizationWorkspaceData()
  const chainsScope = typeof params.scope === 'string' ? params.scope : null
  const chainsPhase = ['REQUEST', 'SOLUTION', 'FINAL'].includes(String(params.phase))
    ? (params.phase as ApprovalPhase)
    : null
  const chainsReadOnly = params.mode === 'view'
  const chainsEditor = panel === 'chains' && chainsScope && chainsPhase
    ? { scopeUnitId: chainsScope, phase: chainsPhase, readOnly: chainsReadOnly }
    : null

  return (
    <div className="w-full space-y-4 sm:space-y-8 sm:py-8">
      <div>
        <BackButton />
        <h1 className="flex items-center gap-2 text-2xl font-bold sm:text-3xl">
          <Network className="h-6 w-6 shrink-0 text-muted-foreground sm:h-8 sm:w-8" />
          {t('admin.organizationTitle')}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground sm:text-base">
          {t('admin.organizationDescription')}
        </p>
      </div>

      <OrganizationTabs active={panel ?? 'organization'} />

      {snapshot && panel === 'positions' ? <PositionAdminPanel snapshot={positionSnapshot(snapshot)} /> : null}
      {panel === 'chains' ? (
        <ApprovalChainsPanel
          data={await getApprovalChainsData()}
          initialEditor={chainsEditor}
        />
      ) : null}
      {panel === null && snapshot?.companySetup ? (
        <CompanySetupPanel setup={snapshot.companySetup} />
      ) : snapshot && panel === null ? (
        <>
          <CreateUnitDialog units={snapshot.units} />
          <OrganizationWorkspace snapshot={snapshot} />
        </>
      ) : null}
    </div>
  )
}
