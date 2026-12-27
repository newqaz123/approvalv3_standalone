import assert from 'node:assert/strict'
import { it } from 'node:test'
import { isDeepStrictEqual } from 'node:util'
import type { Prisma } from '@prisma/client'
import * as dates from 'date-fns'
import * as trend from '@/lib/engineering-resolution-trend'
import { buildUnitSubtreeRequestFilter } from '@/lib/unit-labels'
import { IN_FLIGHT_STEPS, PIPELINE_PREVIEW_LIMIT } from '@/lib/workflow-pipeline'
import type { AnalyticsFilters } from '@/types/analytics'
import { createFixtureCompiler } from './fixture-script'

const script = createFixtureCompiler()('src/server-actions/analytics.ts')
const now = new Date(2026, 5, 18, 12)
const visibility = { isDeleted: false, OR: [{ requesterId: 'viewer' }, { requesterId: 'owner' }] }
const units = [{ id: 'ops', parentId: null }, { id: 'team', parentId: 'ops' }]
const statuses = [...IN_FLIGHT_STEPS, 'Completed', 'Cancelled']
const rows = statuses.map(status => ({
  id: status, title: status, status, organizationUnit: { name: 'Team' },
  createdAt: dates.subHours(now, 2), updatedAt: now, approvals: [{ approvedAt: now }],
}))

function fixture(dateRange: '7days' | 'all', input: { status?: unknown }) {
  const scope = {
    organizationUnitId: { in: ['ops', 'team'] }, requesterId: 'owner',
    ...(input.status ? { status: input.status } : {}),
  }
  const window = (from: number, to: number) => ({
    ...scope, createdAt: { gte: dates.startOfDay(dates.subDays(now, from)), lte: dates.endOfDay(dates.subDays(now, to)) },
  })
  const current = dateRange === 'all' ? scope : window(7, 0)
  const reads: Prisma.requestsFindManyArgs[] = []
  const prisma = {
    organization_units: { findMany: async () => units },
    requests: {
      async findMany(query: Prisma.requestsFindManyArgs) {
        reads.push(query)
        const { where, select } = structuredClone(query)
        assert.ok(Array.isArray(where?.AND))
        const [visible, filter] = where.AND
        assert.deepEqual(visible, visibility)
        if (select?.updatedAt && !select.id) {
          assert.deepEqual(filter, { status: { in: [...IN_FLIGHT_STEPS] } })
          return rows.slice(0, 1)
        }
        if (select?.status && select.approvals && isDeepStrictEqual(filter, window(14, 7))) return []
        assert.deepEqual(filter, select?.updatedAt ? scope : current)
        const raw = filter.status
        const status = raw && typeof raw === 'object' && 'equals' in raw ? raw.equals : raw
        if (status && !statuses.some(value => value === status)) throw new Error('Invalid status')
        const matching = rows.filter(row => !status || row.status === status)
        if (where.status === 'Completed') return matching.filter(row => row.status === 'Completed')
        if (where.status) {
          assert.deepEqual(where.status, { not: 'Cancelled' })
          return matching.filter(row => row.status !== 'Cancelled')
        }
        return matching
      },
    },
    request_activities: {
      async findMany({ select }: Prisma.request_activitiesFindManyArgs) {
        return select?.toStatus && !select.action
          ? [{ requestId: 'Completed', toStatus: 'Completed', createdAt: now }] : []
      },
    },
  }
  const modules: Record<string, unknown> = {
    '@/lib/auth-config': { auth: async () => ({ user: { id: 'viewer' } }) },
    '@/lib/request-visibility/scope': {
      createRequestVisibilityDb: () => ({}), buildRequestVisibilityWhere: () => visibility,
    },
    '@/lib/prisma': { default: prisma },
    '@/lib/unit-labels': { buildUnitSubtreeRequestFilter },
    '@/lib/workflow-pipeline': { PIPELINE_PREVIEW_LIMIT },
    '@/lib/engineering-resolution-trend': trend,
    'date-fns': dates,
  }
  const actions = {} as typeof import('@/server-actions/analytics')
  script.runInNewContext({ Date, exports: actions, require: (name: string) => modules[name] })
  const filters = { dateRange, unitId: 'ops', requesterId: 'owner', ...input } as AnalyticsFilters
  return { reads, result: actions.getAnalyticsData(filters).then(data => structuredClone(data)) }
}

for (const dateRange of ['7days', 'all'] as const) {
  const baseline = dateRange === 'all' ? 7 : 8
  for (const status of statuses) {
    it(`skips only impossible widget reads for ${status} (${dateRange})`, async t => {
      t.mock.timers.enable({ apis: ['Date'], now })
      // The equivalent Prisma object filter still runs all three widget reads.
      const control = fixture(dateRange, { status: { equals: status } })
      const actual = fixture(dateRange, { status })
      const [data, expected] = await Promise.all([actual.result, control.result])
      assert.deepEqual(data, expected)
      assert.equal(data.pipeline[0].step, status)
      assert.equal(data.departments.length, status === 'Cancelled' ? 0 : 1)
      assert.equal(control.reads.length, baseline)
      const skipped = status === 'Completed' ? 0 : status === 'Cancelled' ? 3 : 2
      assert.equal(actual.reads.length, baseline - skipped)
      assert.equal(actual.reads.filter(q => q.where?.status === 'Completed').length, status === 'Completed' ? 2 : 0)
      if (status === 'Completed') {
        assert.equal(data.timeMetrics.avgPerRequest, 2)
        assert.equal(data.departmentSpeeds[0].avgHours, 2)
      } else {
        assert.deepEqual(data.timeMetrics, {
          avgPerRequest: 0, avgPerApprovalLevel: 0, medianPerRequest: 0, minPerRequest: 0, maxPerRequest: 0,
        })
        assert.deepEqual(data.departmentSpeeds, [])
      }
    })
  }
}

it('treats empty and falsy statuses like an absent filter', async t => {
  t.mock.timers.enable({ apis: ['Date'], now })
  const absent = fixture('7days', {})
  const expected = await absent.result
  assert.equal(absent.reads.length, 8)
  assert.equal(expected.timeMetrics.avgPerRequest, 2)
  assert.equal(expected.departmentSpeeds[0].avgHours, 2)
  for (const status of [undefined, null, '', false, 0]) {
    const { reads, result } = fixture('7days', { status })
    assert.deepEqual(await result, expected)
    assert.equal(reads.length, 8)
  }
})

it('still passes invalid filters through to Prisma', async t => {
  t.mock.timers.enable({ apis: ['Date'], now })
  for (const status of ['unexpected', ' ', 42]) {
    const { reads, result } = fixture('7days', { status })
    await assert.rejects(result, /Invalid status/)
    assert.equal(reads.length, typeof status === 'string' ? 6 : 8)
  }
})
