import assert from 'node:assert/strict'
import { test } from 'node:test'
import ts from 'typescript'
import { REQUEST_ACTIONS, shouldShowActionButton, type ActionDecision } from '@/lib/action-permissions'
import { isSubTaskVisibleForRequestStatus } from '@/lib/engineering-sub-tasks'
import { getModalTypeForStatus } from '@/lib/permission-checks'
import { createFixtureCompiler } from './fixture-script'

const compile = createFixtureCompiler({ jsx: ts.JsxEmit.ReactJSX })
const directory = [{ id: 'me' }, { id: 'other', unitPathNames: null }]
const allowed: ActionDecision = { allowed: true, reason: 'ALLOWED' }
const denied: ActionDecision = { allowed: false, reason: 'WRONG_ROLE' }
const stages = [{ id: 's', name: 'Active stage', isOthers: false }]
const subcontractors = [{ id: 'c', name: 'Active contractor', isActive: true }]
const subTasks = [{
  stage: { name: 'Original stage' }, subContractor: { name: 'Original contractor' },
  updatedBy: { name: 'Last editor' },
}]
type Panel = Parameters<typeof import('@/components/requests/sub-tasks-section').SubTasksSection>[0]
type Modal = { subTasksElement?: Panel; onExport?: () => void }

// Keep the router's state and load version across reloads and explicit renders.
function fixture(viewOnly = false) {
  const calls: string[] = []
  const errors: string[] = []
  const data = { manage: denied, readStages: async () => stages }
  const decisions = Object.fromEntries(REQUEST_ACTIONS.map(action => [action, denied]))
  let request: object | null
  let load!: () => Promise<void>
  let users: unknown[] = []
  let respond = async () => Response.json(directory)
  const check = (kind: string) => () => { calls.push(kind); return { canApprove: false } }
  let cursor = 0
  const slots: { current: unknown }[] = []
  const useRef = (current: unknown) => slots[cursor++] ??= { current }
  let modal: Modal | undefined
  const capture = (props: Modal) => { modal = props }
  const options = {}
  const modules: Record<string, unknown> = {
    react: {
      useRef,
      useCallback: (callback: typeof load) => load = callback,
      useEffect() {},
      useState(initial: unknown) {
        const state = useRef(initial)
        return [state.current, (next: unknown) => {
          state.current = next
          if (Array.isArray(initial)) users = next as unknown[]
        }]
      },
    },
    'react/jsx-runtime': { jsx: (component: Function | undefined, props: object) => component?.(props), jsxs() {} },
    './sub-tasks-section': { SubTasksSection: (props: Panel) => props },
    './completed-request-modal': { CompletedRequestModal: capture },
    './completed-solution-modal': { CompletedSolutionModal: capture },
    './completed-final-modal': { CompletedFinalModal: capture },
    './approver-modal': { ApproverModal: capture },
    '@/components/ui/dialog': { DialogStartExpanded: {} },
    'next-auth/react': { useSession: () => ({ data: { user: { id: 'me' } } }) },
    'next/navigation': { useRouter() {} },
    '@/lib/i18n/client': { useTranslations: () => (key: string) => key },
    '@/lib/action-permissions': { shouldShowActionButton },
    '@/lib/modal-data-adapters': { transformRequestToModalData: () => ({ solution: {} }) },
    '@/lib/permission-checks': { getModalTypeForStatus },
    '@/lib/engineering-sub-tasks': { isSubTaskVisibleForRequestStatus },
    '@/lib/prisma': { default: {
      sub_task_stages: { findMany() { calls.push('stages'); return data.readStages() } },
      sub_contractors: { findMany() { calls.push('subcontractors'); return subcontractors } },
    } },
    '@/server-actions/requests': { getRequest: (id: string, projection: string) => {
      assert.equal(id, 'r')
      assert.equal(projection, 'modal')
      calls.push('request')
      return request
    } },
    '@/server-actions/engineering-sub-tasks': options,
    '@/server-actions/approvals': { canUserApprove: check('approval') },
    '@/server-actions/solutions': {
      canUserApproveSolution: check('solution'), canUserApproveFinalApproval: check('final'),
    },
    '@/server-actions/request-action-capabilities': {
      getRequestActionCapabilities() {
        calls.push('capabilities')
        return { ...decisions, MANAGE_SUB_TASKS: data.manage, EXPORT_PDF: allowed }
      },
    },
  }
  const context = {
    exports: {} as { RequestModalRouter(props: object): void }, require: (name: string) => modules[name] ?? {},
    fetch: (url: string) => { calls.push(url); return respond() },
  }
  // Run the real options action so the counts measure its two Prisma reads.
  compile('src/server-actions/engineering-sub-tasks.ts').runInNewContext({ exports: options, require: context.require })
  compile('src/components/requests/request-modal-router.tsx').runInNewContext(context)
  function render(): Modal | undefined {
    cursor = 0
    modal = undefined
    context.exports.RequestModalRouter({ requestId: 'r', open: true, viewOnly, onLoadError: (key: string) => errors.push(key) })
    return modal
  }
  render()
  return {
    calls, errors, data, render, users: () => JSON.parse(JSON.stringify(users)),
    open(status: string | null, extra = {}, reply = async () => Response.json(directory)) {
      request = status === null ? null : {
        id: 'r', status, updatedAt: new Date(), requester: { name: 'R' },
        subTasks, workRequisitionReceived: true, ...extra,
      }
      respond = reply
      return load()
    },
  }
}

function assertPanel(panel: Panel | undefined, canManage: boolean) {
  assert.ok(panel)
  assert.equal(panel.canManage, canManage)
  assert.equal(panel.subTasks, subTasks)
  assert.equal(panel.workRequisitionReceived, true)
  assert.deepEqual([...panel.stages], canManage ? stages : [])
  assert.deepEqual([...panel.subcontractors], canManage ? subcontractors : [])
}

for (const manage of [denied, allowed]) {
  test(`visible subtask panels with MANAGE_SUB_TASKS ${manage.reason} preserve labels in both view modes`, async t => {
    const results: { panel?: Panel; queries: string[] }[] = []
    for (const viewOnly of [false, true]) {
      const router = fixture(viewOnly)
      router.data.manage = manage
      for (const status of ['SentToEngineer', 'SendBackToRequester', 'FinalApproval', 'Completed']) {
        await router.open(status)
        const panel = router.render()?.subTasksElement
        const calls = router.calls.splice(0)
        const queries = calls.filter(call => call === 'stages' || call === 'subcontractors')
        results.push({ panel, queries })
      }
      assert.deepEqual(router.errors, [])
    }
    t.diagnostic(`Option queries per visible panel: ${results.map(r => r.queries.length).join(', ')}`)
    for (const { panel, queries } of results) {
      assert.deepEqual(queries, manage.allowed ? ['stages', 'subcontractors'] : [])
      assertPanel(panel, manage.allowed)
    }
  })
}

test('a reload uses the new decision and hidden panels skip options even with a grant', async () => {
  const router = fixture()
  router.data.manage = allowed
  await router.open('Completed')
  assertPanel(router.render()?.subTasksElement, true)
  assert.deepEqual(router.calls.splice(0), ['request', 'approval', 'capabilities', 'stages', 'subcontractors'])

  router.data.manage = denied
  await router.open('Completed')
  assertPanel(router.render()?.subTasksElement, false)
  assert.deepEqual(router.calls.splice(0), ['request', 'approval', 'capabilities'])

  router.data.manage = allowed
  await router.open('ImprovementRequest')
  assert.equal(router.render()?.subTasksElement, undefined)
  assert.deepEqual(router.calls, ['request', 'approval', 'capabilities'])
  assert.deepEqual(router.errors, [])
})

test('missing requests and failed options clear previous manager options and capabilities', async () => {
  for (const missing of [true, false]) {
    const router = fixture()
    router.data.manage = allowed
    await router.open('Completed')
    const before = router.render()
    assert.ok(before?.subTasksElement?.canManage)
    assert.ok(before.onExport)
    router.calls.length = 0
    router.data.readStages = async () => { throw new Error('options unavailable') }
    await router.open(missing ? null : 'Completed')
    assert.deepEqual(router.calls, missing ? ['request'] : ['request', 'approval', 'capabilities', 'stages', 'subcontractors'])
    assert.deepEqual(router.errors, [missing ? 'requests.error.notFoundOrNoAccess' : 'requests.error.openRequest'])
    const after = router.render()
    assert.equal(after?.subTasksElement, undefined)
    assert.equal(after?.onExport, undefined)
  }
})

test('stale option success cannot restore edit controls and stale failure cannot clear a newer grant', async () => {
  for (const fail of [false, true]) {
    const router = fixture()
    const started = Promise.withResolvers<void>()
    const delayed = Promise.withResolvers<typeof stages>()
    router.data.manage = allowed
    router.data.readStages = () => { started.resolve(); return delayed.promise }
    const stale = router.open('SentToEngineer')
    await started.promise
    router.data.manage = fail ? allowed : denied
    router.data.readStages = async () => stages
    await router.open('Completed')
    if (fail) delayed.reject(new Error('late failure'))
    else delayed.resolve(stages)
    await stale

    assertPanel(router.render()?.subTasksElement, router.data.manage.allowed)
    assert.deepEqual(router.errors, [])
    assert.ok(!router.calls.includes('/api/users?active=true'))
  }
})

test('only request, completed and cancelled modals skip the approver directory', async t => {
  const router = fixture()
  const solution = { solutions: [{ id: 's' }] }
  const rejected = { status: 'rejected' }
  const finalRejection = { ...solution, approvals: [{ ...rejected, isFinalApproval: true }] }
  const solutionRejection = { solutions: [{ id: 's', approvals: [rejected] }] }
  const counts: number[] = []
  for (const [status, data, reads] of [
    ['SentToEngineer', {}, ['approval']],
    ['ImprovementRequest', {}, ['approval']],
    ['SentToEngineer', solutionRejection, ['approval']],
    ['ImprovementRequest', { approvals: [rejected] }, ['approval']],
    ['DesignCostEstimationApproval', solution, ['solution']],
    ['DesignCostEstimationApproval', solutionRejection, ['solution']],
    ['SendBackToRequester', solution, ['approval']],
    ['Completed', solution, ['approval']],
    ['FinalApproval', solution, ['final']],
    ['FinalApproval', finalRejection, ['final']],
    ['SentToEngineer', finalRejection, ['approval']],
    ['Cancelled', {}, ['approval']],
  ] as const) {
    await router.open(status, data)
    const calls = router.calls.splice(0)
    const url = '/api/users?active=true'
    assert.deepEqual(calls.filter(call => call !== url), ['request', ...reads, 'capabilities'], status)
    counts.push(calls.filter(call => call === url).length)
  }
  t.diagnostic(`${counts.reduce((total, count) => total + count)} directory requests for ${counts.length} loads`)
  assert.deepEqual(router.errors, [])
  assert.deepEqual(counts, [1, 0, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0])
})

test('a failed or skipped lookup cannot retain users or accept an earlier response', async () => {
  const router = fixture()
  await router.open('SentToEngineer')
  assert.deepEqual(router.users(), [{ id: 'other', unitPathNames: [] }])
  await router.open('SentToEngineer', {}, async () => new Response(null, { status: 503 }))
  assert.deepEqual(router.users(), [])

  await router.open('SentToEngineer')
  const started = Promise.withResolvers<void>()
  const delayed = Promise.withResolvers<Response>()
  const stale = router.open('SentToEngineer', {}, () => { started.resolve(); return delayed.promise })
  await started.promise
  await router.open('Completed')
  assert.deepEqual(router.users(), [])
  delayed.resolve(Response.json(directory))
  await stale
  assert.deepEqual(router.users(), [])
  assert.deepEqual(router.errors, [])
})
