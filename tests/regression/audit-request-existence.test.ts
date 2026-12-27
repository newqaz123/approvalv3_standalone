import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as audit from '@/lib/export'
import { createFixtureCompiler } from './fixture-script'

const compile = createFixtureCompiler()
const user = { id: 'u1', name: 'Ari', email: 'ari@example.test' }
const request = { id: 'r1', title: 'Pump, "A"', organizationUnitId: 'team', status: 'Completed' } as const
const units = [{
  id: 'team', name: 'Operations', parentId: null, isActive: true,
  shareRequests: true, canWorkOnSolutions: false, managerUserId: null,
}]
const activities: audit.AuditActivityRecord[] = Array.from({ length: 100 }, (_, i) => ({
  id: `activity-${100 - i}`, requestId: request.id, request, userId: user.id, user,
  createdAt: new Date(Date.UTC(2026, 0, 1, 0, 100 - i)), action: 'Updated',
  fromStatus: null, toStatus: 'Completed', comments: i ? null : 'ตรวจแล้ว, "OK"',
}))
const createdAt = activities[activities.length - 1].createdAt
const snapshot: audit.RequestSnapshot = {
  ...request, createdAt, requester: user, activities,
  approvals: [{ id: 'a1', approver: user, order: 1, status: 'approved', approvedAt: createdAt, comments: 'OK' }],
  fileAttachments: [{ id: 'f1', fileName: 'pump.txt', uploadedBy: user, createdAt }],
}

function fixture({ denyAt = '', history = activities, missingSnapshot = false } = {}) {
  const calls: string[] = []
  let bytes = 0
  const prisma = {
    request_activities: {
      findMany(query: unknown) {
        calls.push('full')
        assert.deepEqual(structuredClone(query), {
          where: { requestId: request.id },
          include: {
            user: { select: { id: true, name: true, email: true } },
            request: { select: { id: true, title: true, organizationUnitId: true, status: true } },
          },
          orderBy: { createdAt: 'desc' },
        })
        bytes += Buffer.byteLength(JSON.stringify(history))
        return history
      },
      findFirst(query: unknown) {
        calls.push('existence')
        assert.deepEqual(structuredClone(query), { where: { requestId: request.id }, select: { id: true } })
        const result = history.length ? { id: history[0].id } : null
        bytes += Buffer.byteLength(JSON.stringify(result))
        return result
      },
    },
    requests: { findUnique({ where, select }: { where: unknown, select: unknown }) {
      calls.push('snapshot')
      assert.deepEqual(structuredClone(where), { id: request.id })
      assert.equal(select, audit.AUDIT_SNAPSHOT_SELECT)
      return missingSnapshot ? null : snapshot
    } },
    organization_units: { findMany() {
      calls.push('units')
      return units
    } },
  }
  const actions = {}
  const dependencies: Record<string, unknown> = {
    'next/server': { NextResponse: Response },
    '@/lib/prisma': { default: prisma },
    '@/lib/export': audit,
    '@/server-actions/audit': actions,
  }
  const requireFor = (caller: 'route' | 'action') => (path: string) => {
    if (path !== '@/lib/auth') return dependencies[path]
    return { requireAdmin() {
      calls.push(caller)
      return caller === denyAt ? null : 'admin'
    } }
  }
  compile('src/server-actions/audit.ts').runInNewContext({ exports: actions, require: requireFor('action') })
  const route = {} as { GET(req: { url: string }, ctx: unknown): Promise<Response> }
  compile('src/app/api/audit/export/request/[requestId]/route.ts').runInNewContext({
    exports: route, require: requireFor('route'), URL, Response,
  })
  const get = (query: string) => route.GET({ url: `https://example.test/?${query}` }, {
    params: Promise.resolve({ requestId: request.id }),
  })
  return { get, calls, get bytes() { return bytes } }
}

async function checkDownload(response: Response, format: 'csv' | 'json', expected: string) {
  assert.equal(response.status, 200)
  const mime = format === 'csv' ? 'text/csv' : 'application/json'
  assert.equal(response.headers.get('Content-Type'), `${mime}; charset=utf-8`)
  assert.equal(response.headers.get('Content-Disposition'), `attachment; filename="audit-trail-r1.${format}"`)
  assert.equal(response.headers.get('Cache-Control'), 'no-cache, no-store, must-revalidate')
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(expected))
}

test('only JSON checks one activity ID before exporting the complete snapshot', async t => {
  const csv = fixture()
  await checkDownload(await csv.get(''), 'csv', audit.generateCSVExport(activities))
  assert.deepEqual(csv.calls, ['route', 'action', 'full'])
  const explicit = fixture()
  await checkDownload(await explicit.get('format=csv&projection=existence'), 'csv', audit.generateCSVExport(activities))
  assert.deepEqual(explicit.calls, csv.calls)

  const json = fixture()
  const expected = audit.generateJSONExport([snapshot], units)
  await checkDownload(await json.get('format=json'), 'json', expected)
  t.diagnostic(`Initial activity result bytes: full ${csv.bytes}, JSON ${json.bytes}. JSON download: ${Buffer.byteLength(expected)} bytes.`)
  assert.deepEqual(json.calls, ['route', 'action', 'existence', 'snapshot', 'units'])
  assert.ok(json.bytes < csv.bytes)
})

test('both route and action can deny access before any audit read', async () => {
  for (const query of ['format=json', '']) {
    const denied = fixture({ denyAt: 'route' })
    assert.equal((await denied.get(query)).status, 403)
    assert.deepEqual(denied.calls, ['route'])
    const revoked = fixture({ denyAt: 'action' })
    assert.equal((await revoked.get(query)).status, 500)
    assert.deepEqual(revoked.calls, ['route', 'action'])
  }
})

test('missing history and missing snapshot retain distinct 404s and skip subsequent reads', async () => {
  for (const query of ['format=json', '']) {
    const empty = fixture({ history: [] })
    const response = await empty.get(query)
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { error: 'Request not found or has no activities' })
    assert.deepEqual(empty.calls, ['route', 'action', query ? 'existence' : 'full'])
  }
  const missing = fixture({ missingSnapshot: true })
  const response = await missing.get('format=json')
  assert.equal(response.status, 404)
  assert.deepEqual(await response.json(), { error: 'Request not found' })
  assert.deepEqual(missing.calls, ['route', 'action', 'existence', 'snapshot'])
})
