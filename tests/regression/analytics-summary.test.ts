import assert from 'node:assert/strict'
import { it } from 'node:test'
import type { Prisma } from '@prisma/client'
import * as dates from 'date-fns'
import { buildUnitSubtreeRequestFilter } from '@/lib/unit-labels'
import { createFixtureCompiler } from './fixture-script'

const script = createFixtureCompiler()('src/server-actions/analytics.ts')

for (const [dateRange, days] of [['all', 0], ['7days', 7], ['30days', 30], ['90days', 90]] as const) {
  it(`reads each distinct summary window once for ${dateRange}`, async t => {
    const all = dateRange === 'all'
    const now = new Date(2026, 5, 18, 12)
    t.mock.timers.enable({ apis: ['Date'], now })
    const visibility = { isDeleted: false }
    const reads: unknown[] = []
    const completed = (hours: number, approvedAt = now) => ({
      status: 'Completed', createdAt: dates.subHours(approvedAt, hours), approvals: [{ approvedAt }],
    })
    const prisma = {
      organization_units: { findMany: async () => [{ id: 'team', parentId: null }] },
      requests: {
        async findMany({ select, where }: Prisma.requestsFindManyArgs) {
          if (!select?.status || !select.approvals) return []
          reads.push(where)
          if (!all && reads.length === 2) return [completed(4, dates.subDays(now, days + 1))]
          return [completed(2), { status: 'SentToEngineer' }, { status: 'Cancelled' }]
        },
      },
    }
    const modules: Record<string, unknown> = {
      '@/lib/auth-config': { auth: async () => ({ user: { id: 'viewer' } }) },
      '@/lib/request-visibility/scope': {
        createRequestVisibilityDb: () => ({}),
        buildRequestVisibilityWhere: () => visibility,
      },
      '@/lib/prisma': { default: prisma },
      '@/lib/unit-labels': { buildUnitSubtreeRequestFilter },
      'date-fns': dates,
    }
    const actions = {} as typeof import('@/server-actions/analytics')
    script.runInNewContext({ Date, exports: actions, require: (name: string) => modules[name] })

    const filters = { dateRange, unitId: 'team', requesterId: 'owner' }
    const { summary, trends } = structuredClone(await actions.getAnalyticsData(filters))
    assert.deepEqual(summary, {
      totalRequests: 3, pendingRequests: 1, cancelledCount: 1, avgApprovalTime: 2, approvalRate: 50,
    })
    assert.deepEqual(trends, {
      totalRequestsChange: all ? 0 : 200, pendingRequestsChange: all ? 0 : 100,
      avgApprovalTimeChange: all ? 0 : -50, approvalRateChange: all ? 0 : -50,
    })

    const scope = { organizationUnitId: { in: ['team'] }, requesterId: 'owner' }
    const window = (from: number, to: number) => ({
      ...scope,
      createdAt: { gte: dates.startOfDay(dates.subDays(now, from)), lte: dates.endOfDay(dates.subDays(now, to)) },
    })
    const expected = all ? [scope] : [window(days, 0), window(2 * days, days)]
    assert.equal(reads.length, expected.length)
    assert.deepEqual(structuredClone(reads), expected.map(filter => ({ AND: [visibility, filter] })))
    if (all) {
      await actions.getAnalyticsData(filters)
      assert.equal(reads.length, 2, 'a new invocation must fetch its own summary')
    }
  })
}
