import assert from 'node:assert/strict'
import { it } from 'node:test'
import type { Prisma } from '@prisma/client'
import { differenceInMinutes } from 'date-fns'
import * as trend from '@/lib/engineering-resolution-trend'
import { PIPELINE_PREVIEW_LIMIT } from '@/lib/workflow-pipeline'
import { createFixtureCompiler } from './fixture-script'

const script = createFixtureCompiler()('src/server-actions/analytics.ts')
const visibility = { isDeleted: false }

function loadAnalytics(prisma: unknown) {
  const modules: Record<string, unknown> = {
    '@/lib/auth-config': { auth: async () => ({ user: { id: 'viewer' } }) },
    '@/lib/request-visibility/scope': {
      createRequestVisibilityDb: () => ({}),
      buildRequestVisibilityWhere: () => visibility,
    },
    '@/lib/prisma': { default: prisma },
    '@/lib/engineering-resolution-trend': trend,
    '@/lib/workflow-pipeline': { PIPELINE_PREVIEW_LIMIT },
    'date-fns': { differenceInMinutes },
  }
  const actions = {} as typeof import('@/server-actions/analytics')
  script.runInNewContext({ exports: actions, require: (name: string) => modules[name] })
  return actions
}

it('shares one filtered read per invocation for ordered previews and engineering rework', async () => {
  const completed = ['e', 'd', 'c', 'b', 'a'].map(id => ({ id, title: `Job ${id}`, status: 'Completed' }))
  const open = { id: 'f', title: 'Open', status: 'SentToEngineer' }
  let rows = [open, ...completed]
  const reads: Prisma.requestsFindManyArgs[] = []
  const events: string[] = []
  const at = (hour: number) => new Date(hour * 3_600_000)
  const event = (requestId: string, hour: number) => ({ requestId, createdAt: at(hour) })
  const prisma = {
    requests: {
      async findMany(query: Prisma.requestsFindManyArgs) {
        reads.push(query)
        if (!query.select?.title) return []
        await Promise.resolve()
        assert.ok(reads.some(q => q.select?.organizationUnit), 'independent reads must start in parallel')
        return rows
      },
    },
    request_activities: {
      async findMany({ where }: { where: { requestId: { in: string[] }, toStatus: string } }) {
        assert.deepEqual(new Set(where.requestId.in), new Set(rows.map(row => row.id)))
        events.push(where.toStatus)
        return where.toStatus === 'SentToEngineer'
          ? [event('a', 1), event('a', 4), event('f', 8)]
          : [event('a', 2), event('a', 7)]
      },
    },
  }
  const actions = loadAnalytics(prisma)

  const result = structuredClone(await actions.getAnalyticsData({ dateRange: 'all', requesterId: 'owner' }))
  const titleReads = reads.filter(q => q.select?.title)
  const previews = completed.slice(0, 4).map(({ id, title }) => ({ id, title }))
  assert.deepEqual(result.pipeline, [
    { step: 'SentToEngineer', pending: 1, approved: 0, rejected: 0, previews: [{ id: 'f', title: 'Open' }] },
    { step: 'Completed', pending: 0, approved: 5, rejected: 0, previews },
  ])
  // Job a falls outside the previews. Its second cycle took three hours.
  assert.deepEqual(result.engineeringMetrics, {
    avgCycleHours: 3, medianCycleHours: 3, minCycleHours: 3, maxCycleHours: 3,
    completedCount: 1, inProgressCount: 1,
    recentCycles: [
      { requestId: 'f', title: 'Open', sentToEngineerAt: at(8).toISOString(), sentBackAt: null, cycleHours: null },
      { requestId: 'a', title: 'Job a', sentToEngineerAt: at(4).toISOString(), sentBackAt: at(7).toISOString(), cycleHours: 3 },
    ],
  })
  assert.deepEqual(structuredClone(titleReads), [{
    where: { AND: [visibility, { requesterId: 'owner' }] },
    select: { id: true, title: true, status: true },
    orderBy: { updatedAt: 'desc' },
  }])

  rows = []
  const empty = await actions.getAnalyticsData({ dateRange: 'all', requesterId: 'other' })
  assert.equal(reads.filter(q => q.select?.title).length, 2)
  assert.equal(empty.pipeline.length, 0)
  assert.equal(empty.engineeringMetrics.recentCycles.length, 0)
  assert.deepEqual(events, ['SentToEngineer', 'SendBackToRequester'])
})

it('skips the return read without starts and keeps the independent legacy trend', async () => {
  const now = new Date()
  const row = { id: 'legacy', title: 'Legacy', status: 'SentToEngineer', createdAt: now, updatedAt: now }
  const reads: string[] = []
  const actions = loadAnalytics({
    requests: {
      async findMany({ select }: Prisma.requestsFindManyArgs) {
        return select?.title || (select?.id && select.updatedAt) ? [row] : []
      },
    },
    request_activities: {
      async findMany({ where }: Prisma.request_activitiesFindManyArgs) {
        if (typeof where?.toStatus !== 'string') return [] // Trend uses lifecycle history.
        reads.push(where.toStatus)
        return where.toStatus === 'SendBackToRequester' ? [{ requestId: row.id, createdAt: now }] : []
      },
    },
  })

  const data = structuredClone(await actions.getAnalyticsData({ dateRange: 'all' }))
  assert.deepEqual(data.engineeringMetrics, {
    avgCycleHours: 0, medianCycleHours: 0, minCycleHours: 0, maxCycleHours: 0,
    completedCount: 0, inProgressCount: 0, recentCycles: [],
  })
  assert.equal(data.engineeringResolutionTrend.at(-1)?.engineeringUnresolved, 1)
  assert.deepEqual(reads, ['SentToEngineer'])
})

for (const failure of ['SentToEngineer', 'SendBackToRequester']) {
  it(`propagates a failed ${failure} lookup`, async () => {
    const error = new Error(failure)
    const actions = loadAnalytics({
      requests: {
        async findMany({ select }: Prisma.requestsFindManyArgs) {
          return select?.title ? [{ id: 'a', title: 'Job a', status: 'Completed' }] : []
        },
      },
      request_activities: {
        async findMany({ where }: Prisma.request_activitiesFindManyArgs) {
          if (where?.toStatus === failure) throw error
          return [{ requestId: 'a', createdAt: new Date() }]
        },
      },
    })
    await assert.rejects(actions.getAnalyticsData({ dateRange: 'all' }), cause => cause === error)
  })
}
