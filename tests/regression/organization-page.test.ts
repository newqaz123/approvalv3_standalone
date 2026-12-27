import assert from 'node:assert/strict'
import { it } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import * as jsxRuntime from 'react/jsx-runtime'
import ts from 'typescript'
import { getOrganizationWorkspaceData, type OrganizationWorkspaceDb } from '@/lib/organization/workspace-admin'
import { createFixtureCompiler } from './fixture-script'

const page = createFixtureCompiler({ jsx: ts.JsxEmit.ReactJSX })('src/app/admin/organization/page.tsx')
const snapshot = { units: [{ id: 'ops' }] }
const setup = { kind: 'create' }
const chains = { versions: [] }

async function render(params: Record<string, string>, loadWorkspace: () => unknown = () => snapshot) {
  const calls: string[] = []
  const panels: [string, unknown][] = []
  const capture = (name: string) => (props: unknown) => {
    panels.push([name, structuredClone(props)])
    return null
  }
  const dependencies: Record<string, unknown> = {
    'react/jsx-runtime': jsxRuntime,
    'lucide-react': { Network: () => null },
    '@/lib/i18n/messages': { createTranslator: () => () => '' },
    '@/lib/i18n/server': { getRequestLocale: async () => 'en' },
    '@/lib/auth': { requireAdmin: async () => { calls.push('admin'); return 'admin' } },
    '@/server-actions/organization': {
      getOrganizationWorkspaceData: async () => { calls.push('workspace'); return loadWorkspace() },
    },
    '@/server-actions/approval-routes': {
      getApprovalChainsData: async () => { calls.push('chains'); return chains },
    },
    '@/components/admin/back-button': { BackButton: () => null },
    '@/components/organization/OrganizationTabs': { OrganizationTabs: () => null },
    '@/components/organization/ApprovalChainsPanel': { ApprovalChainsPanel: capture('chains') },
    '@/components/organization/PositionAdminPanel': { PositionAdminPanel: capture('positions') },
    '@/components/organization/CompanySetupPanel': { CompanySetupPanel: capture('setup') },
    '@/components/organization/CreateUnitDialog': { CreateUnitDialog: capture('create') },
    '@/components/organization/OrganizationWorkspace': { OrganizationWorkspace: capture('workspace') },
  }
  const exports = {} as typeof import('@/app/admin/organization/page')
  page.runInNewContext({ exports, require: (name: string) => dependencies[name] })
  renderToStaticMarkup(await exports.default({ searchParams: Promise.resolve(params) }))
  return { calls, panels }
}

for (const [name, params, initialEditor] of [
  ['overview', {}, null],
  ['edit', { scope: 'ops', phase: 'REQUEST' }, { scopeUnitId: 'ops', phase: 'REQUEST', readOnly: false }],
  ['view', { scope: 'ops', phase: 'FINAL', mode: 'view' }, { scopeUnitId: 'ops', phase: 'FINAL', readOnly: true }],
] as const) {
  it(`loads only chains after the page admin check for ${name}`, async () => {
    const { calls, panels } = await render({ panel: 'chains', ...params })
    assert.deepEqual(panels, [['chains', { data: chains, initialEditor }]])
    assert.deepEqual(calls, ['admin', 'chains'])
  })
}

it('loads only the workspace for organization, fallback and company setup', async () => {
  const calls = ['admin', 'workspace']
  for (const panel of [undefined, 'unknown']) {
    assert.deepEqual(await render(panel ? { panel } : {}), {
      calls, panels: [['create', { units: snapshot.units }], ['workspace', { snapshot }]],
    })
  }
  const blank = { units: [], companySetup: setup }
  assert.deepEqual(await render({}, () => blank), { calls, panels: [['setup', { setup }]] })
})

const ops = {
  id: 'ops', name: 'Operations', parentId: null, isActive: true,
  shareRequests: true, canWorkOnSolutions: false, managerUserId: 'u0',
}
const users = Array.from({ length: 100 }, (_, i) => ({
  id: `u${i}`, name: `User ${i}`, email: `user${i}@example.test`, role: 'general_dept', isActive: true,
}))
const assignments = users.map(({ id }, i) => ({
  id: `a${i}`, userId: id, unitId: 'ops', positionId: i === 0 ? 'lead' : 'staff', teamId: null, isActive: i !== 99,
}))
const db: OrganizationWorkspaceDb = {
  loadUnits: async () => [ops, { ...ops, id: 'old', name: 'Archived', parentId: 'ops', isActive: false }],
  loadCompanyRootId: async () => 'ops',
  loadPositions: async () => [
    { id: 'lead', name: 'Lead', rank: 2, isActive: true },
    { id: 'retired', name: 'Retired', rank: 3, isActive: false },
    { id: 'staff', name: 'Staff', rank: 1, isActive: true },
  ],
  loadAssignments: async () => [...assignments, { ...assignments[0], id: 'duplicate' }],
  loadUsers: async () => users,
  loadTeams: async () => [],
  loadRouteVersions: async () => [],
  loadCustomChainExceptions: async () => [{ requestId: 'r1', title: 'Exception' }],
}

it('sends only positions, unit labels and active assignment row counts to Positions', async t => {
  const workspace = await getOrganizationWorkspaceData(db)
  const { calls, panels } = await render({ panel: 'positions' }, () => workspace)
  assert.deepEqual(calls, ['admin', 'workspace'])
  assert.deepEqual(panels, [['positions', { snapshot: {
    positions: workspace.positions,
    units: [{ id: 'ops', name: 'Operations' }, { id: 'old', name: 'Archived' }],
    activeAssignmentCounts: [['lead', 2], ['staff', 98]],
  } }]])
  const before = Buffer.byteLength(JSON.stringify({ snapshot: workspace }))
  const after = Buffer.byteLength(JSON.stringify(panels[0][1]))
  assert.ok(after < before)
  t.diagnostic(`Serialized Positions props (UTF-8 bytes) ${before} -> ${after}`)
})

it('still propagates workspace route classification errors on Positions', async () => {
  await assert.rejects(render({ panel: 'positions' }, () => getOrganizationWorkspaceData({
    ...db, loadUnits: async () => [{ ...ops, parentId: 'ops' }],
  })), /organization unit cycle at ops/)
})
