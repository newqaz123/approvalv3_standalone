import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import * as display from '@/lib/approval-display'
import { CURRENT_INSTANCE_ROW_FILTER } from '@/lib/approval-engine/current-instance'
import { transformRequestToModalData } from '@/lib/modal-data-adapters'
import { createFixtureCompiler } from './fixture-script'

const action = createFixtureCompiler()('src/server-actions/requests.ts')
const createdAt = new Date('2026-01-01T00:00:00Z')
const requester = { id: 'r', name: 'Kim', email: 'kim@example.test' }
const editor = { id: 'e', name: 'Lee' }
const file = (id: string) => ({
  id, fileName: id + '.pdf', filePath: '/' + id, fileSize: 50, fileType: 'application/pdf',
  description: null, createdAt, uploadedBy: editor,
})
const approval = {
  id: 'a', status: 'pending', order: 1, createdAt, approvedAt: null, comments: null,
  approver: null, requiredApprover: null, instanceId: 'current', instance: { supersededAt: null },
  routingMode: 'SNAPSHOT_GROUP', requiredPositionRef: { name: 'Lead', rank: 2 }, candidateGroupId: 'g',
  candidateGroup: { members: [{ userId: 'u', capturedDisplayName: 'Saved name' }] },
}

function fixture(populated: boolean) {
  return {
    id: 'request', title: 'Pump', description: 'Repair', status: 'SentToEngineer', createdAt, updatedAt: createdAt,
    requester, requesterId: requester.id, organizationUnit: populated ? { name: 'Operations' } : null,
    projectEstimateCost: populated ? new Prisma.Decimal('125.75') : null,
    workRequisitionReceived: populated, workRequisitionReceivedBy: populated ? editor : null,
    workRequisitionReceivedById: populated ? editor.id : null,
    engineerAssignments: populated ? [{ engineer: editor }] : [],
    subTasks: [{
      id: 't', description: 'Inspect', customStageText: null, createdAt, updatedAt: createdAt,
      stage: { id: 'stage', name: 'Inspection', isOthers: false, isActive: true }, subContractor: null,
      createdBy: requester, updatedBy: populated ? editor : null,
      isCompleted: populated, completedAt: populated ? createdAt : null, completedBy: populated ? editor : null,
    }],
    fileAttachments: populated ? [file('scope'), file('plan')] : [],
    activities: populated ? [{ id: 'event', action: 'created', createdAt, user: requester }] : [],
    approvals: populated ? [{ ...approval, isFinalApproval: false }] : [],
    solutions: populated ? [{
      id: 's', title: 'Replace', description: 'New pump', costEstimate: new Prisma.Decimal('75.25'),
      currency: 'THB', timeline: null, submittedAt: createdAt, submittedBy: requester, createdAt, updatedAt: createdAt,
      approvals: [{ ...approval, id: 'sa' }], fileAttachments: [file('quote'), file('design')],
    }] : [],
  }
}

type Selection = Record<string, boolean | Query>
type Query = { include?: Selection, select?: Selection }

// Apply the action's actual include/select to already ordered fixture rows.
function project(value: unknown, query: Query): unknown {
  if (value === null) return null
  if (Array.isArray(value)) return value.map(row => project(row, query))
  const row = value as Record<string, unknown>
  const result: Record<string, unknown> = query.include ? { ...row } : {}
  for (const [key, field] of Object.entries(query.include ?? query.select!)) {
    if (field === false) delete result[key]
    else result[key] = field === true ? row[key] : project(row[key], field)
  }
  return result
}

for (const populated of [true, false]) {
  test(`modal omits only unused users on a ${populated ? 'populated' : 'sparse'} request`, async t => {
    const queries: Query[] = []
    const row = fixture(populated)
    const prisma = {
      requests: { findUnique(args: Query) {
        queries.push(structuredClone(args))
        return project(row, args)
      } },
      solution_approvals: { count(args: unknown) {
        assert.deepEqual(structuredClone(args), { where: {
          solution: { requestId: row.id }, status: 'pending', OR: CURRENT_INSTANCE_ROW_FILTER,
        } })
        return populated ? 1 : 0
      } },
    }
    let visible = false
    const dependencies: Record<string, unknown> = {
      zod: { z }, '@/lib/prisma': { default: prisma },
      '@/lib/auth-config': { auth: () => ({ user: requester }) },
      '@/lib/request-visibility/scope': { canUserViewRequest: (userId: string, id: string) =>
        visible && userId === requester.id && id === row.id },
      '@/lib/approval-engine/current-instance': { CURRENT_INSTANCE_ROW_FILTER },
      '@/lib/approval-display': display,
    }
    const actions = {} as typeof import('@/server-actions/requests')
    action.runInNewContext({ exports: actions, require: (name: string) => dependencies[name] ?? {} })
    assert.equal(await actions.getRequest(row.id, 'modal'), null)
    assert.equal(queries.length, 0)
    visible = true
    const full = structuredClone(await actions.getRequest(row.id))
    const modal = structuredClone(await actions.getRequest(row.id, 'modal'))
    assert.ok(full && modal)
    assert.equal(queries.length, 2)

    // Compare the entire query, including every nested order, snapshot and latest-solution limit.
    const expected = JSON.parse(JSON.stringify(queries[0]))
    const { include } = expected
    const user = { select: { id: true, name: true } }
    assert.deepEqual(include.workRequisitionReceivedBy, user)
    assert.deepEqual(include.subTasks.select.completedBy, user)
    assert.deepEqual(include.subTasks.select.createdBy, user)
    assert.deepEqual(include.subTasks.select.updatedBy, user)
    include.workRequisitionReceivedBy = false
    include.subTasks.select.completedBy = false
    for (const files of [include.fileAttachments, include.solutions.select.fileAttachments]) {
      assert.deepEqual(files.select.uploadedBy, { select: { name: true } })
      files.select.uploadedBy = false
    }
    assert.deepEqual(queries[1], expected)

    // Destructuring also checks that the default return type still exposes all four relations.
    const { workRequisitionReceivedBy, ...request } = full
    const withoutUploader = ({ uploadedBy, ...file }: typeof full.fileAttachments[number]) => file
    assert.deepEqual(modal, {
      ...request,
      subTasks: full.subTasks.map(({ completedBy, ...task }) => task),
      fileAttachments: full.fileAttachments.map(withoutUploader),
      solutions: full.solutions.map(solution => ({
        ...solution, fileAttachments: solution.fileAttachments.map(withoutUploader),
      })),
    })
    const adapt = (data: unknown) => transformRequestToModalData(data as Parameters<typeof transformRequestToModalData>[0])
    assert.deepEqual(adapt(modal), adapt(full))
    const task = modal.subTasks[0]
    assert.equal(task.updatedBy?.name ?? task.createdBy.name, populated ? editor.name : requester.name)
    assert.equal(modal.projectEstimateCost, populated ? 125.75 : null)
    assert.equal(modal.solutions[0]?.costEstimate, populated ? 75.25 : undefined)
    assert.equal(Reflect.get(modal, 'hasPendingSolutionApprovals'), populated)
    const bytes = (data: unknown) => Buffer.byteLength(JSON.stringify(data))
    t.diagnostic(`Fixture result JSON bytes ${bytes(full)} -> ${bytes(modal)}`)
  })
}
