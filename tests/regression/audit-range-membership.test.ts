import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as audit from '@/lib/export'
import { createFixtureCompiler } from './fixture-script'

const compile = createFixtureCompiler()
const dates = 'startDate=2026-01-02&endDate=2026-01-03'
const start = new Date('2026-01-02')
const end = new Date('2026-01-03')
end.setHours(23, 59, 59, 999)
const user = { id: 'u1', name: 'Ari', email: 'ari@example.test' }
const userInclude = { select: { id: true, name: true, email: true } }
const requestInclude = { select: { id: true, title: true, organizationUnitId: true, status: true } }
const rangeQuery = {
  where: { createdAt: { gte: start, lte: end } },
  orderBy: { createdAt: 'desc' }, take: 10000, skip: 0,
}

function activity(id: number, requestId: string | null, createdAt = start): audit.AuditActivityRecord {
  return {
    id: `a${id}`, requestId, userId: user.id, createdAt, action: 'Updated', user,
    fromStatus: null, toStatus: 'Completed', comments: 'Done, "OK"',
    request: requestId ? { id: requestId, title: 'Pump', organizationUnitId: null, status: 'Completed' } : null,
  }
}

type Query = typeof rangeQuery & { include: { user?: typeof userInclude, request: typeof requestInclude } }
type SnapshotQuery = { where: { id: { in: string[] } }, select: typeof audit.AUDIT_SNAPSHOT_SELECT }

// Run the route and action together. Input is in database order, including ties.
function fixture(rows: audit.AuditActivityRecord[], denyAt?: number) {
  const reads: { query: Query, rows: Omit<audit.AuditActivityRecord, 'user'>[] }[] = []
  const snapshots: SnapshotQuery[] = []
  const followUpReads: string[] = []
  let guards = 0
  function snapshot(id: string): audit.RequestSnapshot {
    return {
      id, title: 'Pump', status: 'Completed', organizationUnitId: null, requester: user,
      createdAt: new Date('2025-12-01'), approvals: [], fileAttachments: [],
      activities: rows.filter(row => row.requestId === id),
    }
  }
  const prisma = {
    request_activities: { findMany(query: Query) {
      const { gte, lte } = query.where.createdAt
      const page = rows.filter(row => row.createdAt >= gte && row.createdAt <= lte)
        .slice(query.skip, query.skip + query.take)
      const result = query.include.user ? page : page.map(({ user, ...rest }) => rest)
      reads.push({ query: structuredClone(query), rows: result })
      return result
    } },
    requests: { findMany(query: SnapshotQuery) {
      followUpReads.push('requests')
      snapshots.push(structuredClone(query))
      return query.where.id.in.map(snapshot)
    } },
    organization_units: { findMany() {
      followUpReads.push('organization_units')
      return []
    } },
  }
  const actions = {} as typeof import('@/server-actions/audit')
  const route = {} as { GET(request: { url: string }): Promise<Response> }
  const dependencies: Record<string, unknown> = {
    'next/server': { NextResponse: Response }, '@/lib/export': audit, '@/lib/prisma': { default: prisma },
    '@/lib/auth': { requireAdmin: () => ++guards === denyAt ? null : 'admin' },
    '@/server-actions/audit': actions,
  }
  const require = (name: string) => dependencies[name]
  compile('src/server-actions/audit.ts').runInNewContext({ exports: actions, require })
  compile('src/app/api/audit/export/date-range/route.ts').runInNewContext({ exports: route, require, URL, Response })
  const get = (params = dates + '&format=json') => route.GET({ url: 'https://example.test/?' + params })
  return { get, actions, reads, followUpReads, snapshots, snapshot, get guards() { return guards } }
}

function checkDownload(response: Response, format: 'json' | 'csv') {
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), format === 'json' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8')
  assert.equal(response.headers.get('content-disposition'), `attachment; filename="audit-trail-2026-01-02-to-2026-01-03.${format}"`)
  assert.equal(response.headers.get('cache-control'), 'no-cache, no-store, must-revalidate')
}

test('JSON omits only activity users and caps rows before dropping nulls or duplicate requests', async t => {
  const rows = [
    activity(0, 'r2', new Date(end.getTime() + 1)),
    activity(1, 'r2', end),
    activity(2, null),
    ...Array.from({ length: 9997 }, (_, i) => activity(i + 3, 'r2')),
    activity(10000, 'r1'),
    activity(10001, 'outside-cap'), // tied with the final included activity
    activity(10002, 'r1', new Date(start.getTime() - 1)),
  ]
  const f = fixture(rows)
  const response = await f.get()
  checkDownload(response, 'json')
  assert.equal(f.guards, 2)
  assert.equal(f.reads.length, 1)
  const [membership] = f.reads
  assert.deepEqual(membership.query, { ...rangeQuery, include: { request: requestInclude } })
  assert.deepEqual(f.followUpReads, ['requests', 'organization_units'])
  assert.deepEqual(f.snapshots, [{ where: { id: { in: ['r2', 'r1'] } }, select: audit.AUDIT_SNAPSHOT_SELECT }])
  assert.equal('where' in audit.AUDIT_SNAPSHOT_SELECT.activities, false)
  const expected = Buffer.from(audit.generateJSONExport([f.snapshot('r2'), f.snapshot('r1')], []))
  assert.ok(expected.equals(Buffer.from(await response.arrayBuffer())), 'full snapshot bytes must match')

  // The default action is the pre-optimization read on exactly the same page.
  const full = await f.actions.getAuditTrailForDateRange(start, end, { take: 10000 })
  assert.deepEqual(f.reads[1].query, { ...rangeQuery, include: { user: userInclude, request: requestInclude } })
  assert.equal(full.length, 10000)
  assert.deepEqual(membership.rows, full.map(({ user, ...rest }) => rest))
  const before = Buffer.byteLength(JSON.stringify(full))
  const after = Buffer.byteLength(JSON.stringify(membership.rows))
  assert.ok(after < before)
  t.diagnostic(`Serialized activity page bytes: ${before} -> ${after}. JSON download: ${expected.length} bytes.`)
})

test('default and explicit CSV keep user details, system rows and duplicate requests', async () => {
  const rows = [activity(1, 'r1', end), activity(2, null), activity(3, 'r1')]
  for (const params of [dates, dates + '&format=csv']) {
    const f = fixture(rows)
    const response = await f.get(params)
    checkDownload(response, 'csv')
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(audit.generateCSVExport(rows)))
    assert.deepEqual(f.reads.map(read => read.query), [{ ...rangeQuery, include: { user: userInclude, request: requestInclude } }])
    assert.equal(f.guards, 2)
    assert.deepEqual(f.followUpReads, [])
  }
  const f = fixture(rows)
  assert.deepEqual(await f.actions.getAuditTrailForDateRange(start, end), rows)
  assert.deepEqual(f.reads[0].query, { ...rangeQuery, take: 100, include: { user: userInclude, request: requestInclude } })
  assert.deepEqual(await f.actions.getAuditTrailForDateRange(start, end, { skip: 1, take: 1 }), [rows[1]])
})

test('empty ranges return 404 without follow-up reads', async () => {
  for (const format of ['json', 'csv']) {
    const f = fixture([])
    assert.equal((await f.get(dates + '&format=' + format)).status, 404)
    assert.equal(f.guards, 2)
    assert.equal(f.reads.length, 1)
    assert.deepEqual(f.followUpReads, [])
  }
})

test('system-only JSON downloads an empty array without snapshot or unit reads', async () => {
  const f = fixture([activity(1, null)])
  const response = await f.get()
  checkDownload(response, 'json')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from('[]'))
  assert.equal(f.guards, 2)
  assert.deepEqual(f.reads.map(read => read.query), [{ ...rangeQuery, include: { request: requestInclude } }])
  assert.deepEqual(f.followUpReads, [])
})

test('validation and both admin checks precede all activity and snapshot reads', async () => {
  for (const params of ['', dates + '&format=xml', 'startDate=bad&endDate=2026-01-02', 'startDate=2026-01-01&endDate=2026-05-01']) {
    const f = fixture([])
    assert.equal((await f.get(params)).status, 400)
    assert.equal(f.guards, 1)
    assert.equal(f.reads.length, 0)
    assert.deepEqual(f.followUpReads, [])
  }
  for (const denyAt of [1, 2]) {
    const f = fixture([activity(1, 'r1')], denyAt)
    assert.equal((await f.get()).status, denyAt === 1 ? 403 : 500)
    assert.equal(f.guards, denyAt)
    assert.equal(f.reads.length, 0)
    assert.deepEqual(f.followUpReads, [])
  }
})
