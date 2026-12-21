import { createRoot } from 'react-dom/client'
import AuditExportPage from '@/app/admin/audit/page'
import { StorageDashboard } from '@/components/admin/storage-dashboard'
import { SubTaskStageSettings } from '@/components/admin/sub-task-stage-settings'
import { DepartmentSpeedChart } from '@/components/analytics/department-speed-chart'
import { WorkflowPipelineChart, WorkflowPipelineExits } from '@/components/analytics/workflow-pipeline-chart'
import { AdminCard } from '@/components/mobile/admin-card'
import { OrganizationWorkspace } from '@/components/organization/OrganizationWorkspace'
import { AUTHENTICATED_SHELL_CLASS } from '@/lib/authenticated-shell'
import { LocaleProvider } from '@/lib/i18n/client'
import { createTranslator } from '@/lib/i18n/messages'
import { aggregateStorageRows } from '@/lib/storage-dashboard'
import { buildWorkflowPipelineView } from '@/lib/workflow-pipeline'

const t = createTranslator('th')
const unit = 'Engineering&Maintenance'
const pipeline = [{ step: 'Completed', pending: 0, approved: 1, rejected: 0, previews: [] }]

async function mount() {
  const audit = await AuditExportPage()
  createRoot(document.getElementById('root')!).render(
    <LocaleProvider locale="th">
      <main className={AUTHENTICATED_SHELL_CLASS}>
        <AdminCard title="Staff" details={[
          { label: t('admin.email'), value: 'engineering.maintenance.support@factory.example.com' },
          { label: t('admin.unitAndPosition'), value: unit + ' · Supervisor' },
        ]} />
        <OrganizationWorkspace snapshot={{
          units: ['Factory', 'Production', unit].map((name, index) => ({
            name, id: String(index), parentId: index ? String(index - 1) : null,
            isActive: true, managerUserId: null, shareRequests: true, canWorkOnSolutions: true,
          })),
          users: [], assignments: [], teams: [], positions: [], routeSources: [],
          customChainExceptions: [], unassignedUsers: [], readiness: { ready: true, blockers: [] },
        }} />
        {audit}
        <SubTaskStageSettings initialStages={[{
          id: 'design', name: 'Design', isDefault: false, isActive: true, isOthers: false, sortOrder: 1,
        }]} />
        <StorageDashboard t={t} data={{
          ...aggregateStorageRows([{
            id: 'file', fileName: 'a'.repeat(64) + '.pdf', fileSize: 971102,
            fileType: 'application/pdf', owner: 'solution', createdAt: new Date(),
          }]),
          databaseBytes: null, diskTotalBytes: null, diskFreeBytes: null, uploadDirBytes: 971102,
          uploadDirError: null, trend: [], planEvents: [], lastStorageAlertOn: null, alertThresholdPct: 0,
        }} />
        <section className="p-4">
          <DepartmentSpeedChart data={[{
            name: unit, avgHours: 0.2, avgImprovementHours: 0, avgEngineeringHours: 0.2,
            avgFinalApprovalHours: 0, completedCount: 1,
          }]} />
          <WorkflowPipelineExits view={buildWorkflowPipelineView(pipeline)} />
          <WorkflowPipelineChart data={pipeline} />
        </section>
      </main>
    </LocaleProvider>,
  )
}

void mount()
