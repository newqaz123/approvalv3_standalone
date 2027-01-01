import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { createFixtureCompiler } from './fixture-script'

const compile = createFixtureCompiler()
const range = { dateFrom: '2024-02-29', dateTo: '2024-02-29' }
const selection = { mode: 'date_range' as const, ...range, previewIds: ['a', 'b'] }

function fixture({ admin = true, selected = 2, deleted = 2 } = {}) {
  const steps: string[] = []
  const queries: unknown[] = []
  const record = (step: string, { where }: { where: unknown }) => {
    steps.push(step)
    queries.push(structuredClone(where))
  }
  const prisma = {
    requests: {
      findMany(query: { where: unknown }) {
        record('select', query)
        return ['a', 'b'].slice(0, selected).map(id => ({
          id, fileAttachments: [{ filePath: id }], solutions: [{ fileAttachments: [{ filePath: id + '-solution' }] }],
        }))
      },
      count(query: { where: unknown }) {
        record('count', query)
        return selected
      },
      findUnique: () => ({ title: 'A' }),
      deleteMany(query: { where: unknown }) {
        record('delete', query)
        return { count: deleted }
      },
    },
    request_activities: { create: () => steps.push('audit') },
    $executeRaw() {},
    async $transaction(run: (tx: unknown) => Promise<unknown>) {
      try {
        const result = await run(prisma)
        steps.push('commit')
        return result
      } catch (error) {
        steps.push('rollback')
        throw error
      }
    },
  }
  const invalidation = { revalidateRequestViews: () => steps.push('refresh') }
  const modules: Record<string, unknown> = {
    zod: { z },
    '@/lib/auth': { requireAdmin: () => admin ? 'admin' : null },
    '@/lib/prisma': { default: prisma },
    './request-view-invalidation': invalidation,
    '@/server-actions/request-view-invalidation': invalidation,
    'next/cache': { revalidatePath() {} },
    '@/lib/attachments/storage': { deleteAttachmentFile: (path: string) => steps.push('file:' + path) },
    '@/lib/inline-images/lifecycle': {
      INLINE_IMAGE_EXPIRY_MS: 86400000,
      cleanupUnreferencedInlineImages() { steps.push('inline'); return { warnings: [] } },
    },
  }
  const actions = {} as typeof import('@/server-actions/requests')
  const retention = {} as typeof import('@/lib/retention-hard-delete')
  const require = (name: string) => modules[name] ?? {}
  compile('src/server-actions/requests.ts').runInNewContext({ exports: actions, require })
  compile('src/lib/retention-hard-delete.ts').runInNewContext({ exports: retention, require })
  return {
    preview: actions.previewDeleteByDateRange,
    remove: actions.permanentlyDeleteRequests,
    purge: retention.hardDeleteArchivedRequests,
    queries, steps,
  }
}

test('permanent deletion fails closed for incomplete or malformed filters before querying', async () => {
  const { remove, preview, steps } = fixture()
  for (const input of [
    null, {}, { mode: 'typo' }, { mode: 'single' }, { mode: 'single', requestId: ' ' },
    { mode: 'single', requestId: {} }, { mode: 'date_range', ...range },
    { ...selection, previewIds: [] }, { ...selection, previewIds: [null] },
  ]) {
    assert.equal((await remove(input as Parameters<typeof remove>[0])).success, false)
  }
  for (const dates of [
    { ...range, dateFrom: '' }, { ...range, dateTo: '' }, { ...range, dateTo: '2024-02-30' },
    { ...range, dateFrom: '2024-03-01' }, { ...range, dateTo: '2024-03-01T00:00:00Z' },
  ]) {
    assert.equal((await preview(dates)).success, false)
    assert.equal((await remove({ ...selection, ...dates })).success, false)
  }
  assert.deepEqual(steps, [])
})

test('preview and delete share the entire final UTC day, restricted to the confirmed IDs', async () => {
  const { preview, remove, queries, steps } = fixture()
  const result = await preview(range)
  assert.equal(result.success, true)
  const previewIds = result.requests?.map(row => row.id)
  assert.equal((await remove({ ...selection, previewIds })).success, true)
  const filter = { isDeleted: true, deletedAt: { gte: new Date('2024-02-29T00:00:00Z'), lt: new Date('2024-03-01T00:00:00Z') } }
  const confirmed = { ...filter, id: { in: ['a', 'b'] } }
  assert.deepEqual(queries, [filter, confirmed, confirmed])
  assert.deepEqual(steps, ['select', 'count', 'delete', 'commit', 'audit', 'refresh'])
})

test('a changed selection fails before deletion or rolls the entire transaction back', async () => {
  const stale = fixture({ selected: 1 })
  assert.equal((await stale.remove(selection)).success, false)
  assert.deepEqual(stale.steps, ['count'])
  const race = fixture({ deleted: 1 })
  assert.equal((await race.remove(selection)).success, false)
  assert.deepEqual(race.steps, ['count', 'delete', 'rollback'])
})

test('single and all remain distinct admin-only scopes', async () => {
  const denied = fixture({ admin: false })
  assert.equal((await denied.preview(range)).success, false)
  assert.equal((await denied.remove({ mode: 'all' })).success, false)
  assert.deepEqual(denied.steps, [])
  const { remove, queries } = fixture({ selected: 1, deleted: 1 })
  assert.equal((await remove({ mode: 'single', requestId: 'a' })).success, true)
  assert.equal((await remove({ mode: 'all' })).success, true)
  assert.deepEqual(queries[1], { isDeleted: true, id: 'a' })
  assert.deepEqual(queries[3], { isDeleted: true })
})

test('archive purge rejects an incomplete selection before starting the transaction', async () => {
  const { purge, steps } = fixture({ selected: 1 })
  assert.equal((await purge(['a', 'b'])).success, false)
  assert.deepEqual(steps, ['select'])
})

for (const deleted of [0, 1, 2]) {
  test(`archive purge cleans files only after every selected row commits (${deleted}/2 matched)`, async () => {
    const { purge, steps, queries } = fixture({ deleted })
    const result = await purge(['a', 'b', 'a'])
    const scope = { id: { in: ['a', 'b'] }, isArchived: true, isDeleted: false }
    assert.deepEqual(queries, [scope, scope])
    if (deleted < 2) {
      assert.equal(result.success, false)
      assert.deepEqual(steps, ['select', 'delete', 'rollback'])
    } else {
      assert.deepEqual(structuredClone(result), { success: true, deleted: 2, fileWarnings: [] })
      assert.deepEqual(steps, [
        'select', 'delete', 'commit', 'file:a', 'file:a-solution', 'file:b', 'file:b-solution', 'inline', 'refresh',
      ])
    }
  })
}
