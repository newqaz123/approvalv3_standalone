import assert from 'node:assert/strict'
import { it } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import * as jsxRuntime from 'react/jsx-runtime'
import ts from 'typescript'
import { createFixtureCompiler } from './fixture-script'

const page = createFixtureCompiler({ jsx: ts.JsxEmit.ReactJSX })('src/app/admin/organization/page.tsx')
const snapshot = { units: [{ id: 'ops' }] }
const setup = { kind: 'create' }
const chains = { versions: [] }

async function render(params: Record<string, string>, workspace = snapshot) {
  const calls: string[] = []
  const panels: unknown[] = []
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
      getOrganizationWorkspaceData: async () => { calls.push('workspace'); return workspace },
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

it('loads only the workspace for positions, organization, fallback and company setup', async () => {
  const calls = ['admin', 'workspace']
  assert.deepEqual(await render({ panel: 'positions' }), { calls, panels: [['positions', { snapshot }]] })
  for (const panel of [undefined, 'unknown']) {
    assert.deepEqual(await render(panel ? { panel } : {}), {
      calls, panels: [['create', { units: snapshot.units }], ['workspace', { snapshot }]],
    })
  }
  const blank = { units: [], companySetup: setup }
  assert.deepEqual(await render({}, blank), { calls, panels: [['setup', { setup }]] })
})
