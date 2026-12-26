import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Prisma, User } from '@prisma/client'
import * as audit from '@/lib/export'
import { createFixtureCompiler } from './fixture-script'

// Match the former include, including unused scalars on every related user.
type FullSnapshot = Prisma.requestsGetPayload<{ include: {
  requester: true
  organizationUnit: { select: { id: true, name: true } }
  approvals: { include: { approver: true } }
  fileAttachments: { include: { uploadedBy: true } }
  activities: { include: { user: true } }
} }>

const createdAt = new Date('2025-12-01T08:00:00Z')
const updatedAt = new Date('2026-01-02T10:00:00Z')
const user: User = {
  id: 'u1', name: 'Ari', email: 'ari@example.test', role: 'general_dept', passwordHash: null,
  preferredLocale: 'en', isActive: true, forcePasswordChange: false, createdAt, updatedAt,
}
const unit = { isActive: true, shareRequests: true, canWorkOnSolutions: false, managerUserId: null }
const units = [
  { ...unit, id: 'root', name: 'Company', parentId: null },
  { ...unit, id: 'team', name: 'Operations', parentId: 'root' },
]

function snapshot(id: string, organizationUnit: FullSnapshot['organizationUnit']): FullSnapshot {
  const approval = {
    requestId: id, createdAt, instanceId: null, requiredPositionId: null, candidateGroupId: null,
    isFinalApproval: false, requiredApproverId: null, routingMode: 'SNAPSHOT_GROUP' as const,
  }
  const file = {
    requestId: id, fileType: 'text/plain', fileSize: 20, description: null, solutionId: null,
    uploadedBy: user, uploadedById: user.id,
  }
  const event = { requestId: id, user, userId: user.id }
  return {
    id, title: 'Pump', description: 'Inspect the pump.', status: 'FinalApproval', createdAt, updatedAt,
    requesterId: user.id, requester: user, organizationUnitId: organizationUnit?.id ?? null, organizationUnit,
    engineeringCostEstimate: null, engineeringSolution: null, budgetCodeId: null, projectEstimateCost: null,
    deletedAt: null, deletedBy: null, isDeleted: false, isArchived: false,
    workRequisitionReceived: false, workRequisitionReceivedAt: null, workRequisitionReceivedById: null,
    approvals: [
      { ...approval, id: id + '-a1', order: 1, status: 'approved', approvedAt: updatedAt,
        approver: user, approverId: user.id, comments: 'OK' },
      { ...approval, id: id + '-a2', order: 2, status: 'pending', approvedAt: null,
        approver: null, approverId: null, comments: null },
    ],
    fileAttachments: [
      { ...file, id: id + '-f2', fileName: 'new.txt', filePath: '/new.txt', createdAt: updatedAt },
      { ...file, id: id + '-f1', fileName: 'old.txt', filePath: '/old.txt', createdAt },
    ],
    activities: [
      { ...event, id: id + '-e2', createdAt: updatedAt, action: 'Approved', comments: 'ตรวจแล้ว',
        fromStatus: 'ImprovementRequest', toStatus: 'FinalApproval' },
      { ...event, id: id + '-e1', createdAt, action: 'Created', comments: null,
        fromStatus: null, toStatus: 'ImprovementRequest' },
    ],
  }
}

// Apply the route's select to already ordered rows, preserving Date objects and null relations.
type Selection = { [field: string]: true | { select: Selection } }
function project(row: unknown, select: Selection): unknown {
  if (row === null) return null
  if (Array.isArray(row)) return row.map(item => project(item, select))
  return Object.fromEntries(Object.entries(select).map(([field, spec]) => {
    const value = (row as Record<string, unknown>)[field]
    return [field, spec === true ? value : project(value, spec.select)]
  }))
}

const compile = createFixtureCompiler()
const first = snapshot('r1', { id: 'team', name: 'Operations' })
const second = snapshot('r2', null)

for (const single of [true, false]) {
  const route = single ? 'request/[requestId]' : 'date-range'
  test(`${route} JSON matches the full audit snapshot byte for byte`, async t => {
    const full = single ? first : [second, first]
    const expected = audit.generateJSONExport(Array.isArray(full) ? full : [full], units)
    const query = ({ where, select }: { where: unknown, select: typeof audit.AUDIT_SNAPSHOT_SELECT }) => {
      assert.deepEqual(structuredClone(where), single ? { id: 'r1' } : { id: { in: ['r1', 'r2'] } })
      assert.equal(select, audit.AUDIT_SNAPSHOT_SELECT)
      assert.deepEqual(select.requester, { select: { id: true, name: true, email: true } })
      assert.deepEqual(select.approvals.select.approver, { select: { name: true } })
      assert.deepEqual(select.fileAttachments.select.uploadedBy, { select: { name: true } })
      assert.deepEqual(select.activities.select.user, { select: { id: true, name: true } })
      // No extra filters or pagination, including on history outside the qualifying dates.
      assert.deepEqual(select.approvals, { select: select.approvals.select, orderBy: { order: 'asc' } })
      for (const relation of [select.fileAttachments, select.activities]) {
        assert.deepEqual(relation, { select: relation.select, orderBy: { createdAt: 'desc' } })
      }
      const result = project(full, select)
      const before = Buffer.byteLength(JSON.stringify(full))
      const after = Buffer.byteLength(JSON.stringify(result))
      assert.ok(after < before)
      t.diagnostic(`Serialized Prisma fixture bytes: ${before} -> ${after}. Export: ${Buffer.byteLength(expected)} bytes.`)
      return result
    }
    const dependencies: Record<string, unknown> = {
      'next/server': { NextResponse: Response },
      '@/lib/auth': { requireAdmin: () => 'admin' },
      '@/lib/export': audit,
      '@/server-actions/audit': {
        getAuditTrailForRequest: () => first.activities,
        getAuditTrailForDateRange: () => [first, first, null, second].map(request => ({ request })),
      },
      '@/lib/prisma': { default: {
        requests: { [single ? 'findUnique' : 'findMany']: query },
        organization_units: { findMany: () => units },
      } },
    }
    const handlers: Record<string, (request: { url: string }, context: unknown) => Promise<Response>> = {}
    compile(`src/app/api/audit/export/${route}/route.ts`).runInNewContext({
      exports: handlers, require: (path: string) => dependencies[path], URL, Response, console,
    })
    const url = 'https://example.test/?format=json&startDate=2026-01-02&endDate=2026-01-02'
    const response = await handlers.GET({ url }, { params: Promise.resolve({ requestId: 'r1' }) })
    assert.equal(response.status, 200)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(expected))
  })
}
