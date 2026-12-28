import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as XLSX from 'xlsx'
import { z } from 'zod'
import * as currentInstance from '@/lib/approval-engine/current-instance'
import { buildFollowUpDashboard, type FollowUpVisibleRequest } from '@/lib/follow-up-dashboard'
import { descendantUnitIds } from '@/lib/organization/hierarchy'
import { buildRequestExportRows } from '@/lib/request-export'
import { isAwaitingReworkAfterRejection } from '@/lib/request-rejection-state'
import * as visibility from '@/lib/request-visibility/scope'
import { createFixtureCompiler } from './fixture-script'

const compile = createFixtureCompiler()
const units = [{ id: 'root', parentId: null }, { id: 'team', parentId: 'root' }]

// Newest first, six matches per searchable field, including description-only matches.
const matches = Array.from({ length: 24 }, (_, i) => {
  const id = i % 4 === 2 ? `AB-${i}` : `R-${i}`
  const createdAt = new Date(Date.UTC(2026, 0, 24 - i))
  const requester = { id: `u${i}`, name: i % 4 === 3 ? 'Abigail' : 'Kim' }
  const pending = {
    id: `${id}-p`, status: 'pending', order: 2, approvedAt: null, isFinalApproval: true,
    approver: null, requiredApprover: null, instanceId: id, instance: { supersededAt: null },
    candidateGroup: { members: [{ capturedDisplayName: 'Lee' }, { capturedDisplayName: 'Sam' }] },
  }
  const approved = { ...pending, id: `${id}-a`, order: 1, status: 'approved', approvedAt: createdAt,
    approver: { name: 'Lee' }, candidateGroup: null, isFinalApproval: false }
  return {
    id, title: i % 4 === 0 ? 'Lab pump' : 'Pump', description: i % 4 === 1 ? 'Replace cable' : 'Repair',
    status: i % 2 ? 'FinalApproval' : 'DesignCostEstimationApproval', createdAt, updatedAt: createdAt,
    requester, requesterId: requester.id, organizationUnit: i ? { id: 'team', name: 'Operations' } : null,
    workRequisitionReceived: false, workRequisitionReceivedAt: null, workRequisitionReceivedBy: null,
    _count: { fileAttachments: 2 }, engineerAssignments: [{ engineer: { id: 'e', name: 'Jo' } }],
    approvals: [approved, pending], solutions: [{ id: `s${i}`, approvals: [{ ...pending, id: `sa${i}` }] }],
  }
})

type Select = { [field: string]: true | { select: Select } }
type Query = { where: { AND: unknown[] }, orderBy: unknown, select: Select }

// Apply the actual Prisma select to the matched rows and count non-null related objects by path.
function project(row: unknown, select: Select, loads: Record<string, number>, path = ''): unknown {
  if (row === null) return null
  if (Array.isArray(row)) return row.map(item => project(item, select, loads, path))
  if (path) loads[path] = (loads[path] ?? 0) + 1
  return Object.fromEntries(Object.entries(select).map(([field, spec]) => {
    const value = (row as Record<string, unknown>)[field]
    return [field, spec === true ? value : project(value, spec.select, loads, path ? `${path}.${field}` : field)]
  }))
}

function fixture(role: 'admin' | 'general_dept' | null, records: readonly unknown[] = matches) {
  const reads: { query: Query, bytes: number, loads: Record<string, number> }[] = []
  const user = role && { id: 'viewer', role, isActive: true }
  const prisma = {
    user: { findUnique: () => user },
    organization_assignments: { findFirst: () => null },
    organization_units: { findMany: () => units },
    requests: { findMany(query: Query) {
      const loads = {}
      const rows = project(role === 'admin' ? records : [], query.select, loads)
      reads.push({ query: structuredClone(query), bytes: Buffer.byteLength(JSON.stringify(rows)), loads })
      return rows
    } },
  }
  const actions = {} as Pick<typeof import('@/server-actions/requests'), 'getMyRequests' | 'exportRequestsXlsx'>
  const dependencies: Record<string, unknown> = {
    'next/server': { NextResponse: Response }, zod: { z },
    '@/lib/attachments/policy': { MAX_ATTACHMENTS_PER_FORM: 10 },
    '@/lib/schemas/solution-schemas': { descriptionSchema: z.string() },
    '@/lib/schemas/cancellation-schemas': { cancellationReasonSchema: z.string() },
    '@/lib/prisma': { default: prisma }, '@/lib/cache/user-cache': { getCurrentUser: () => user },
    '@/lib/approval-engine/current-instance': currentInstance,
    '@/lib/request-export': { buildRequestExportRows }, xlsx: XLSX,
    '@/lib/request-rejection-state': { isAwaitingReworkAfterRejection },
    '@/lib/organization/hierarchy': { descendantUnitIds }, '@/lib/request-visibility/scope': visibility,
    '@/server-actions/requests': actions,
  }
  const require = (name: string) => dependencies[name]
  compile('src/server-actions/requests.ts').runInNewContext({ exports: actions, require })
  const route = {} as { GET(request: { nextUrl: URL }): Promise<Response> }
  compile('src/app/api/requests/route.ts').runInNewContext({ exports: route, require })
  const get = (params: string) => route.GET({ nextUrl: new URL(`https://example.test/api/requests?${params}`) })
  return { get, reads, getMyRequests: actions.getMyRequests, exportRequestsXlsx: actions.exportRequestsXlsx }
}

test('audit picker retains every match in list order while loading only the two names', async t => {
  const card = readFileSync('src/components/admin/request-export-card.tsx', 'utf8')
  assert.match(card, /search=\$\{encodeURIComponent\(searchQuery\)\}&projection=summary/)
  const { get, reads } = fixture('admin')
  const full = await get('search=ab&take=20')
  const summary = await get('search=ab&projection=summary')
  assert.equal(full.status, 200)
  assert.equal(summary.status, 200)
  const before = await full.text()
  const after = await summary.text()
  const list = JSON.parse(before)
  assert.equal(list.length, 24)
  assert.ok(list[0].approvals.length && list[0].engineerAssignments.length && list[0]._count.fileAttachments)
  assert.deepEqual(JSON.parse(after), matches.map(({ id, title, status, organizationUnit, requester }) => ({
    id, title, status, department: organizationUnit && { name: organizationUnit.name }, requester: { name: requester.name },
  })))
  assert.equal(reads.length, 2)
  const [ordinary, picker] = reads
  const contains = { contains: 'ab', mode: 'insensitive' }
  const where = { AND: [{ isDeleted: false, isArchived: false }, { AND: [{ OR: [
    { title: contains }, { description: contains }, { id: contains }, { requester: { name: contains } },
  ] }] }] }
  assert.deepEqual(ordinary.query.where, where)
  assert.deepEqual(ordinary.query.orderBy, { createdAt: 'desc' })
  assert.deepEqual(picker.query, {
    where, orderBy: ordinary.query.orderBy, select: {
      id: true, title: true, status: true,
      organizationUnit: { select: { name: true } }, requester: { select: { name: true } },
    },
  })
  assert.equal(ordinary.loads.approvals, 48)
  assert.equal(ordinary.loads['solutions.approvals'], 24)
  assert.deepEqual(picker.loads, { organizationUnit: 23, requester: 24 })
  assert.ok(picker.bytes < ordinary.bytes && Buffer.byteLength(after) < Buffer.byteLength(before))
  t.diagnostic(`Prisma JSON bytes ${ordinary.bytes} -> ${picker.bytes}, HTTP JSON bytes ${Buffer.byteLength(before)} -> ${Buffer.byteLength(after)}`)
  t.diagnostic(`Fixture loads ${JSON.stringify(ordinary.loads)} -> ${JSON.stringify(picker.loads)}`)
})

test('only explicit summary changes the HTTP select, preserving scoped visibility and combined filters', async () => {
  const { get, reads } = fixture('general_dept')
  const params = 'unitId=root&statuses=Completed&statuses=Cancelled&requesterId=u1&dateFrom=2026-01-01&dateTo=2026-01-31&wrStatus=received&search=ab&includeArchived=true'
  for (const suffix of ['', '&projection=unknown', '&projection=followUp', '&projection=summary']) {
    assert.equal((await get(params + suffix)).status, 200)
  }
  const [list, unknown, followUp, picker] = reads
  assert.deepEqual(unknown.query, list.query)
  assert.deepEqual(followUp.query, list.query)
  assert.deepEqual(picker.query.where, list.query.where)
  assert.deepEqual(picker.query.orderBy, list.query.orderBy)
  assert.equal(picker.query.select.approvals, undefined)
  const [scope, filters] = picker.query.where.AND
  assert.deepEqual(scope, await visibility.buildRequestVisibilityWhere({
    findActor: async () => ({ id: 'viewer', role: 'general_dept', isActive: true, assignmentUnitId: null, sharingScopeUnitIds: [], managedUnitIds: [] }),
    findRequest: async () => null,
  }, { userId: 'viewer', includeArchived: false }))
  assert.equal((filters as { AND: unknown[] }).AND.length, 6)
})

test('filtered worklist and XLSX drop only unused solutions and preserve current approvals', async t => {
  const statuses = ['ImprovementRequest', 'SendBackToRequester', 'FinalApproval', 'Completed', 'Cancelled']
  const rows = matches.map((row, i) => {
    const [approved, pending] = row.approvals
    const rejected = { ...approved, status: 'rejected', isFinalApproval: i === 2 }
    const stale = { ...rejected, id: 'old', instance: { supersededAt: row.createdAt } }
    return { ...row, status: statuses[i % statuses.length], approvals: [stale, i < 3 ? rejected : approved, pending] }
  })
  const { getMyRequests, exportRequestsXlsx, reads } = fixture('admin', rows)
  // The fixture supplies the same matched rows to both projections.
  const full = await getMyRequests()
  const filters = { statuses, status: 'SentToEngineer' }
  const filtered = await getMyRequests(filters)
  const file = await exportRequestsXlsx(filters)
  const sheet = XLSX.read(file.base64, { type: 'base64' }).Sheets.Requests
  assert.deepEqual(XLSX.utils.sheet_to_json(sheet), buildRequestExportRows(full))
  assert.deepEqual(filtered, full)
  assert.deepEqual(Array.from(filtered.slice(0, 5), row => row.hasRejection), [true, false, true, false, false])
  assert.ok(filtered.every(row => row.approvals.every(step => step.id !== 'old')))
  const [before, after, exported] = reads
  const { solutions, ...select } = before.query.select
  assert.ok(solutions)
  assert.deepEqual(after.query, {
    ...before.query, select, where: { AND: [before.query.where.AND[0], { AND: [{ status: { in: statuses } }] }] },
  })
  assert.deepEqual(exported.query, after.query)
  assert.ok(after.bytes < before.bytes)
  t.diagnostic(`Filtered Prisma JSON bytes ${before.bytes} -> ${after.bytes}, solution approvals ${before.loads['solutions.approvals']} -> ${after.loads['solutions.approvals'] ?? 0}`)

  for (const status of statuses) {
    const single = fixture('admin', rows.filter(row => row.status === status))
    await single.getMyRequests({ status })
    await single.getMyRequests({ status, statuses: [] })
    assert.ok(single.reads.every(read => !('solutions' in read.query.select)))
  }
  await getMyRequests(filters, 'followUp')
  assert.ok(reads.at(-1)?.query.select.solutions)
})

test('mixed, absent and malformed filters retain design approvals and engineer rejection history', async () => {
  const rejected = { ...matches[0].approvals[0], status: 'rejected' }
  const stale = { ...rejected, instance: { supersededAt: matches[0].createdAt } }
  const { getMyRequests, exportRequestsXlsx, reads } = fixture('admin', [
    matches[0],
    { ...matches[1], status: 'SentToEngineer', solutions: [{ approvals: [rejected] }] },
    { ...matches[2], status: 'SentToEngineer', solutions: [{ approvals: [stale] }] },
  ])
  const full = await getMyRequests()
  assert.equal(full[0].approvals[0].id, 'sa0')
  assert.equal(full[1].hasRejection, true)
  assert.equal(full[2].hasRejection, false)
  const file = await exportRequestsXlsx({ statuses: ['SentToEngineer', 'DesignCostEstimationApproval'] })
  assert.deepEqual(reads[1].query.select, reads[0].query.select)
  assert.deepEqual(XLSX.utils.sheet_to_json(XLSX.read(file.base64, { type: 'base64' }).Sheets.Requests), buildRequestExportRows(full))
  for (const filters of [
    { statuses: [] }, { status: 'SentToEngineer' }, { status: 'DesignCostEstimationApproval' },
    { status: 'Completed', statuses: ['Completed', 'SentToEngineer'] },
    { statuses: ['DesignCostEstimationApproval', 'Cancelled'] }, { status: 'unknown' },
    { statuses: ['Completed', 'unknown'] }, { statuses: [''] }, { statuses: new Array<string>(1) },
    JSON.parse('{"status":"Completed","statuses":"Cancelled"}'),
    JSON.parse('{"status":"Completed","statuses":null}'),
    JSON.parse('{"statuses":["Completed",null]}'),
  ]) {
    assert.deepEqual(await getMyRequests(filters), full)
    assert.deepEqual(reads.at(-1)?.query.select, reads[0].query.select)
  }
})

test('follow-up omits only unused list fields and produces the same dashboard', async t => {
  const [approved, pending] = matches[0].approvals
  const rejected = { ...approved, status: 'rejected' }
  const superseded = { ...rejected, instance: { supersededAt: matches[0].createdAt } }
  const required = { ...pending, requiredApprover: { name: 'Kai' } }
  const rows = [
    { ...matches[0], solutions: [{ id: 'design', approvals: [approved, required] }] },
    { ...matches[1], approvals: [superseded, pending] },
    { ...matches[2], status: 'SentToEngineer', solutions: [{ id: 'rework', approvals: [rejected] }] },
    { ...matches[3], status: 'Completed', approvals: [approved], workRequisitionReceived: true,
      workRequisitionReceivedBy: matches[3].requester, workRequisitionReceivedAt: matches[3].updatedAt },
    { ...matches[4], status: 'Completed', approvals: [approved] },
    ...matches.slice(5),
  ]
  const { getMyRequests, reads } = fixture('admin', rows)
  const full = await getMyRequests({ wrStatus: 'all' })
  const followUp = await getMyRequests({ wrStatus: 'all' }, 'followUp')
  assert.equal(reads.length, 2)
  const [before, after] = reads
  t.diagnostic(`Follow-up Prisma JSON bytes ${before.bytes} -> ${after.bytes}`)
  t.diagnostic(`Fixture loads ${JSON.stringify(before.loads)} -> ${JSON.stringify(after.loads)}`)

  // Where, ordering, latest solution, current instances and candidate limits stay identical.
  const expected = structuredClone(before.query)
  for (const field of ['organizationUnit', 'workRequisitionReceivedBy', 'workRequisitionReceivedAt', '_count']) {
    assert.ok(expected.select[field])
    delete expected.select[field]
  }
  const solutions = expected.select.solutions
  assert.ok(solutions !== true)
  for (const approvals of [expected.select.approvals, solutions.select.approvals]) {
    assert.ok(approvals !== true)
    assert.deepEqual(approvals.select.approver, { select: { name: true } })
    delete approvals.select.approver
  }
  assert.deepEqual(after.query, expected)
  assert.ok(after.bytes < before.bytes)
  assert.equal(full[0].approvals[0].approver?.name, 'Lee')
  assert.equal(full[1].department?.name, 'Operations')
  assert.equal(full[3].workRequisitionReceivedBy?.name, 'Abigail')
  assert.equal(full[3]._count.fileAttachments, 2)
  assert.deepEqual(structuredClone(followUp), structuredClone(full.map(({
    department, workRequisitionReceivedBy, workRequisitionReceivedAt, _count, approvals, ...request
  }) => ({
    ...request,
    approvals: approvals.map(({ approver, ...step }) => step),
  }))))

  const dashboard = (visible: FollowUpVisibleRequest[]) => buildFollowUpDashboard({
    visible, currentUserId: 'u1', departmentName: 'Operations', now: Date.UTC(2026, 0, 25),
  })
  const result = dashboard(followUp)
  assert.deepEqual(result, dashboard(full))
  assert.equal(result.awaitingOthers[0].nextLabel, 'Design & cost · Kai')
  assert.equal(result.awaitingRequestApproval[0].nextLabel, 'Final approval · Lee or Sam')
  assert.equal(result.awaitingRequestApproval[0].hasRejection, false)
  assert.equal(result.awaitingOthers[1].nextLabel, 'PIC: Jo')
  assert.equal(result.awaitingOthers[1].hasRejection, true)
  assert.equal(result.flow.completedWr, 1)
  assert.deepEqual(result.completedNoWr.map(row => row.id), [matches[4].id])
})

test('no projection reads requests without a current user', async () => {
  const { get, reads, getMyRequests } = fixture(null)
  await assert.rejects(getMyRequests({ wrStatus: 'all' }, 'followUp'), /User not found/)
  for (const params of ['search=ab', 'search=ab&projection=summary']) {
    assert.equal((await get(params)).status, 500)
  }
  assert.equal(reads.length, 0)
})
