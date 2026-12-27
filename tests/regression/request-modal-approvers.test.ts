import assert from 'node:assert/strict'
import { test } from 'node:test'
import ts from 'typescript'
import { isSubTaskVisibleForRequestStatus } from '@/lib/engineering-sub-tasks'
import { createFixtureCompiler } from './fixture-script'

const compile = createFixtureCompiler({ jsx: ts.JsxEmit.ReactJSX })
const directory = [{ id: 'me' }, { id: 'other', unitPathNames: null }]

// Capture the router's real reload callback once, so successive opens share state.
function fixture() {
  const calls: string[] = []
  let request: object
  let load!: () => Promise<void>
  let users: unknown[] = []
  let respond = async () => Response.json(directory)
  const check = (kind: string) => () => { calls.push(kind); return { canApprove: false } }
  const modules: Record<string, unknown> = {
    react: {
      useRef: (current: unknown) => ({ current }),
      useCallback: (callback: typeof load) => load = callback,
      useEffect() {},
      useState: (initial: unknown) => [initial, (next: unknown) => {
        if (Array.isArray(initial)) users = next as unknown[]
      }],
    },
    'react/jsx-runtime': { jsx: (component: Function | undefined, props: object) => component?.(props), jsxs() {} },
    'next-auth/react': { useSession: () => ({ data: { user: { id: 'me' } } }) },
    'next/navigation': { useRouter() {} },
    '@/lib/i18n/client': { useTranslations: () => (key: string) => key },
    '@/lib/engineering-sub-tasks': { isSubTaskVisibleForRequestStatus },
    '@/server-actions/requests': { getRequest: (id: string, projection: string) => {
      assert.equal(id, 'r')
      assert.equal(projection, 'modal')
      calls.push('request')
      return request
    } },
    '@/server-actions/engineering-sub-tasks': { getEngineeringSubTaskOptions: check('options') },
    '@/server-actions/approvals': { canUserApprove: check('approval') },
    '@/server-actions/solutions': {
      canUserApproveSolution: check('solution'), canUserApproveFinalApproval: check('final'),
    },
    '@/server-actions/request-action-capabilities': { getRequestActionCapabilities: check('capabilities') },
  }
  const context = {
    exports: {} as { RequestModalRouter(props: object): void }, require: (name: string) => modules[name] ?? {},
    fetch: (url: string) => { calls.push(url); return respond() },
  }
  compile('src/components/requests/request-modal-router.tsx').runInNewContext(context)
  context.exports.RequestModalRouter({ requestId: 'r', open: true, onLoadError: assert.fail })
  return {
    calls, users: () => JSON.parse(JSON.stringify(users)),
    open(status: string, extra = {}, reply = async () => Response.json(directory)) {
      request = { status, ...extra }
      respond = reply
      return load()
    },
  }
}

test('only request, completed and cancelled modals skip the approver directory', async t => {
  const router = fixture()
  const solution = { solutions: [{ id: 's' }] }
  const rejected = { status: 'rejected' }
  const finalRejection = { ...solution, approvals: [{ ...rejected, isFinalApproval: true }] }
  const solutionRejection = { solutions: [{ id: 's', approvals: [rejected] }] }
  const counts: number[] = []
  for (const [status, data, reads] of [
    ['SentToEngineer', {}, ['options', 'approval']],
    ['ImprovementRequest', {}, ['approval']],
    ['SentToEngineer', solutionRejection, ['options', 'approval']],
    ['ImprovementRequest', { approvals: [rejected] }, ['approval']],
    ['DesignCostEstimationApproval', solution, ['solution']],
    ['DesignCostEstimationApproval', solutionRejection, ['solution']],
    ['SendBackToRequester', solution, ['options', 'approval']],
    ['Completed', solution, ['options', 'approval']],
    ['FinalApproval', solution, ['options', 'final']],
    ['FinalApproval', finalRejection, ['options', 'final']],
    ['SentToEngineer', finalRejection, ['options', 'approval']],
    ['Cancelled', {}, ['approval']],
  ] as const) {
    await router.open(status, data)
    const calls = router.calls.splice(0)
    const url = '/api/users?active=true'
    assert.deepEqual(calls.filter(call => call !== url), ['request', ...reads, 'capabilities'], status)
    counts.push(calls.filter(call => call === url).length)
  }
  t.diagnostic(`${counts.reduce((total, count) => total + count)} directory requests for ${counts.length} loads`)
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
})
