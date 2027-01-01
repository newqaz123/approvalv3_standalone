import assert from 'node:assert/strict'
import { test } from 'node:test'
import ts from 'typescript'
import { createFixtureCompiler } from './fixture-script'

test('closing a pending deletion preview invalidates it and only the next confirmed selection is sent', async () => {
  const pending: Array<(id: string) => void> = []
  const deleted: unknown[] = []
  let cursor = 0
  const slots: { current: unknown }[] = []
  const useRef = <T>(current: T) => (slots[cursor++] ??= { current }) as { current: T }
  type Field = { id?: string; disabled?: boolean; onChange(event: { target: { value: string } }): void }
  const fields = new Map<string, Field>()
  let submit!: (event: { preventDefault(): void }) => Promise<void>
  let setOpen!: (open: boolean) => void
  function jsx(type: unknown, props: Field & { onSubmit: typeof submit; onOpenChange: typeof setOpen }) {
    if (type === 'input') fields.set(props.id ?? 'token', props)
    if (type === 'form') submit = props.onSubmit
    if (type === 'dialog') setOpen = props.onOpenChange
  }
  const modules: Record<string, unknown> = {
    react: {
      useRef,
      useState(initial: unknown) {
        const state = useRef(initial)
        return [state.current, (next: unknown) => { state.current = next }]
      },
      useEffect(run: () => void, [open]: boolean[]) {
        const prior = useRef<boolean | undefined>(undefined)
        if (prior.current !== open) run()
        prior.current = open
      },
    },
    'react/jsx-runtime': { jsx, jsxs: jsx },
    '@/components/ui/dialog': { Dialog: 'dialog' },
    'next/navigation': { useRouter: () => ({ refresh() {} }) },
    '@/lib/i18n/client': { useTranslations: () => (key: string) => key },
    '@/server-actions/requests': {
      previewDeleteByDateRange: () => new Promise(resolve => pending.push(id => resolve({
        success: true, count: 1, requests: [{ id, requester: {}, deletedAt: new Date() }],
      }))),
      permanentlyDeleteRequests(input: unknown) {
        deleted.push(structuredClone(input))
        return { success: true }
      },
    },
  }
  const component = {} as typeof import('@/components/admin/delete-by-date-range-modal')
  createFixtureCompiler({ jsx: ts.JsxEmit.ReactJSX })('src/components/admin/delete-by-date-range-modal.tsx')
    .runInNewContext({ exports: component, require: (key: string) => modules[key] ?? {} })
  function render() {
    cursor = 0
    fields.clear()
    component.DeleteByDateRangeModal({ count: 2 })
  }
  const event = { preventDefault() {} }
  function preview(day: string) {
    setOpen(true)
    render()
    for (const id of ['dateFrom', 'dateTo']) fields.get(id)!.onChange({ target: { value: day } })
    render()
    const response = submit(event)
    render()
    assert.equal(fields.get('dateFrom')?.disabled, true)
    assert.equal(fields.get('dateTo')?.disabled, true)
    return response
  }

  render()
  const first = preview('2025-01-01')
  setOpen(false)
  render()
  const second = preview('2025-02-01')
  pending[1]('new')
  await second
  render()
  fields.get('token')!.onChange({ target: { value: 'PERMANENTLY DELETE' } })
  pending[0]('stale')
  await first
  render()
  await submit(event)
  assert.deepEqual(deleted, [{
    mode: 'date_range', dateFrom: '2025-02-01', dateTo: '2025-02-01', previewIds: ['new'],
  }])
})
