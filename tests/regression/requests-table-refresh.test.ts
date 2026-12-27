import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import ts from 'typescript'
import { getModalTypeForStatus } from '@/lib/permission-checks'
import { createFixtureCompiler } from './fixture-script'

test('each table approval refreshes the filtered list once and the latest response wins', async t => {
  const window = new EventTarget()
  const reads: { method: string; url: string; reply: (id: string) => void }[] = []
  const fetch = (url: string, { method = 'GET' }: RequestInit = {}) => new Promise<Response>(resolve => {
    reads.push({ method, url, reply: id => resolve(Response.json([{ id }])) })
  })
  let success = false
  let refreshes = 0
  let filters!: { onFilterChange(value: object): void }
  let card!: { request: { id: string }; onTap(id: string): void }
  let modal!: { open: boolean; onOpenChange(open: boolean): void; onApprove(comment: string): Promise<void> }

  // Run the real list, table and router, capturing the leaf components' props.
  // Keep hook state across explicit renders, including the pending fetch version.
  let cursor = 0
  const slots: { current: unknown }[] = []
  const useRef = <T>(current: T) => (slots[cursor++] ??= { current }) as { current: T }
  const jsx = (type: unknown, props: object) => typeof type === 'function' && type(props)
  const modules: Record<string, unknown> = {
    react: {
      useRef,
      useState(initial: unknown) {
        const state = useRef(initial)
        return [state.current, (next: unknown) => { state.current = next }]
      },
      useCallback: (fn: unknown) => useRef(fn).current,
      useMemo: (compute: () => unknown) => compute(),
      useEffect(run: () => void, deps: unknown[]) {
        const previous = useRef<unknown[] | undefined>(undefined)
        if (!previous.current?.every((value, i) => value === deps[i])) run()
        previous.current = deps
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    './request-filters': { RequestFilters: (props: typeof filters) => { filters = props } },
    '@/components/mobile/request-card': { RequestCard: (props: typeof card) => { card = props } },
    './approver-modal': { ApproverModal: (props: typeof modal) => { modal = props } },
    '@tanstack/react-table': {
      getCoreRowModel() {}, useReactTable: () => ({ getHeaderGroups: () => [], getRowModel: () => ({ rows: [] }) }),
    },
    '@/lib/utils': { cn() {} },
    '@/lib/i18n/client': { useTranslations: () => (key: string) => key },
    '@/components/ui/dialog': { DialogStartExpanded: {} },
    'next-auth/react': { useSession: () => ({ data: { user: { id: 'me' } } }) },
    'next/navigation': { useRouter: () => ({ refresh() { refreshes++ } }) },
    sonner: { toast: { error() {}, success() {} } },
    '@/server-actions/requests': { getRequest: (id: string) => ({ id, status: 'ImprovementRequest' }) },
    '@/server-actions/approvals': { canUserApprove: () => ({ canApprove: true }), approveRequest: () => ({ success }) },
    '@/server-actions/request-action-capabilities': { getRequestActionCapabilities: () => ({}) },
    '@/lib/action-permissions': { shouldShowActionButton: (action: string) => action === 'APPROVE_REQUEST' },
    '@/lib/engineering-sub-tasks': { isSubTaskVisibleForRequestStatus: () => false },
    '@/lib/modal-data-adapters': { transformRequestToModalData: (data: object) => data },
    '@/lib/permission-checks': { getModalTypeForStatus },
  }
  const compile = createFixtureCompiler({ jsx: ts.JsxEmit.ReactJSX })
  function load(name: string) {
    const exports: Record<string, (props: object) => void> = {}
    compile(`src/components/requests/${name}.tsx`).runInNewContext({
      exports, window, Event, URLSearchParams, fetch, require: (key: string) => modules[key] ?? {},
    })
    return exports
  }
  modules['./request-modal-router'] = load('request-modal-router')
  modules['./request-table'] = load('request-table')
  const { RequestsListWithFilters } = load('requests-list-with-filters')
  const props = { initialRequests: [{ id: 'original' }], refreshSignal: 0 }
  function render() {
    cursor = 0
    RequestsListWithFilters(props)
  }
  async function openRequest() {
    card.onTap(card.request.id)
    render()
    await setImmediate()
    render()
    assert.equal(modal.open, true)
  }

  render()
  assert.equal(reads.length, 0)
  filters.onFilterChange({ statuses: ['ImprovementRequest', 'FinalApproval'], search: 'new pump', wrStatus: 'all' })
  assert.equal(reads.length, 1)
  await openRequest()
  await modal.onApprove('')
  render()
  assert.equal(modal.open, true)
  assert.equal(reads.length, 1)
  modal.onOpenChange(false)
  render()
  assert.equal(modal.open, false)
  assert.equal(refreshes, 0)
  assert.equal(reads.length, 1)

  window.dispatchEvent(new Event('approvalapp:request-data-changed'))
  assert.equal(reads.length, 2)
  props.refreshSignal++
  render()
  assert.equal(reads.length, 3)
  props.initialRequests = [{ id: 'server-default' }]
  render()
  assert.equal(reads.length, 4)

  success = true
  const counts: number[] = []
  for (let i = 0; i < 2; i++) {
    const before: number = reads.length
    await openRequest()
    assert.equal(reads.length, before)
    await modal.onApprove('')
    render()
    assert.equal(modal.open, false)
    counts.push(reads.length - before)
  }
  reads.at(-1)!.reply('latest')
  await setImmediate()
  for (const stale of reads.slice(0, -1)) stale.reply('stale')
  await setImmediate()
  render()
  assert.equal(card.request.id, 'latest')
  assert.equal(refreshes, 2)
  for (const { method, url } of reads) {
    assert.equal(method, 'GET')
    assert.equal(url, '/api/requests?statuses=ImprovementRequest&statuses=FinalApproval&search=new+pump&wrStatus=all')
  }
  t.diagnostic(`Immediate filtered GETs per successful approval: ${counts.join(', ')}`)
  assert.deepEqual(counts, [1, 1])
})
