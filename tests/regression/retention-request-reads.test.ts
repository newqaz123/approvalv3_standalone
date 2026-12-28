import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { createFixtureCompiler } from './fixture-script'

const action = createFixtureCompiler()('src/server-actions/requests.ts')
const active = {
  id: 'active', title: 'Pump', status: 'Completed', isArchived: false,
  updatedAt: new Date('2025-01-01'), organizationUnit: { name: 'Operations' },
}
const archived = {
  id: 'archived', title: 'Valve', status: 'Cancelled', isArchived: true,
  updatedAt: new Date('2025-02-01'), organizationUnit: null,
}

function fixture(rows: (typeof active | typeof archived)[], admin = true) {
  const reads: { select: Record<string, unknown> }[] = []
  const modules: Record<string, unknown> = {
    zod: { z },
    '@/lib/auth': { requireAdmin: async () => admin ? 'admin' : null },
    '@/lib/prisma': { default: { requests: {
      findMany(query: typeof reads[number]) {
        reads.push(structuredClone(query))
        return structuredClone(rows)
      },
    } } },
  }
  const actions = {} as typeof import('@/server-actions/requests')
  action.runInNewContext({ exports: actions, require: (name: string) => modules[name] ?? {} })
  return { read: actions.getAllRequestsForRetention, reads }
}

for (const { mode, includeArchived, rows } of [
  { mode: 'default', includeArchived: undefined, rows: [archived, active] },
  { mode: 'including archived', includeArchived: true, rows: [archived, active] },
  { mode: 'active only', includeArchived: false, rows: [active] },
  { mode: 'empty', includeArchived: true, rows: [] },
]) {
  test(`retention list reads only display and eligibility fields (${mode})`, async t => {
    const { read, reads } = fixture(rows)
    assert.deepEqual(await read(includeArchived), rows)
    assert.equal(reads.length, 1)
    const fields = Object.keys(reads[0].select)
    t.diagnostic(`Top-level selections (${fields.length}): ${fields.join(', ')}`)
    assert.deepEqual(reads[0], {
      where: includeArchived === false ? { isDeleted: false, isArchived: false } : { isDeleted: false },
      select: {
        id: true, title: true, status: true, isArchived: true, updatedAt: true,
        organizationUnit: { select: { name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    })
  })
}

test('retention list denies non-admins before reading requests', async () => {
  const { read, reads } = fixture([], false)
  await assert.rejects(read(), /Unauthorized - Admin access required/)
  assert.deepEqual(reads, [])
})
