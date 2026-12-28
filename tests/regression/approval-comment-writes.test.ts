import assert from 'node:assert/strict'
import { it } from 'node:test'
import type { Prisma } from '@prisma/client'
import { advanceApprovalAtomically, createPrismaApprovalTransactionDb } from '@/lib/approval-engine/transaction-adapter'
import { RequestStatusConflictError } from '@/lib/request-status-transition'

const phases = [
  ['REQUEST', 'ImprovementRequest', 'approved', 'Approved at step 2'],
  ['FINAL', 'FinalApproval', 'final_approval_approved', 'Final approval approved at step 2'],
  ['SOLUTION', 'DesignCostEstimationApproval', 'solution_approved', 'Solution "Repair" approved at step 2'],
] as const

function fixture([phase, status]: typeof phases[number], matched = 1, auditError?: Error) {
  const writes: string[] = []
  let decision!: { where: unknown; data: { approvedAt: Date; comments?: string } }
  let activity: unknown
  let pendingChecks = 0
  const approvals = {
    findUnique: async () => ({
      id: 'a', requestId: 'r', solutionId: 's', instanceId: 'i', isFinalApproval: phase === 'FINAL',
      status: 'pending', order: 2, routingMode: 'CUSTOM_PERSON', requiredApproverId: 'actor',
    }),
    count: async ({ where }: { where: { order?: unknown } }) => {
      if (where.order) return 0
      pendingChecks++
      return 1 // Keep the next step pending to isolate decision and activity writes.
    },
    updateMany: async (args: typeof decision) => {
      writes.push('updateMany')
      decision = args
      return { count: matched }
    },
    update: async () => { writes.push('update') },
  }
  const tx = {
    [phase === 'SOLUTION' ? 'solution_approvals' : 'request_approvals']: approvals,
    solutions: { findUnique: async () => ({ requestId: 'r', title: 'Repair' }) },
    requests: { findUnique: async () => ({ status }) },
    approval_instances: { findFirst: async () => ({ id: 'i' }) },
    user: { findUnique: async () => ({ isActive: true }) },
    request_activities: {
      create: async ({ data }: { data: unknown }) => {
        writes.push('create')
        activity = data
        if (auditError) throw auditError
      },
    },
  } as unknown as Prisma.TransactionClient
  const db = createPrismaApprovalTransactionDb(tx)
  return {
    advance: (comments?: string) => advanceApprovalAtomically(db, {
      phase, approvalId: 'a', actorId: 'actor', comments,
    }),
    writes,
    get decision() { return decision },
    get activity() { return activity },
    get pendingChecks() { return pendingChecks },
  }
}

for (const entry of phases) {
  const [phase, status, action, fallback] = entry
  for (const comments of ['  looks good  ', '   ', '', undefined]) {
    it(`${phase} writes the decision and activity once each for comments=${JSON.stringify(comments)}`, async () => {
      const db = fixture(entry)
      await db.advance(comments)
      assert.deepEqual(db.writes, ['updateMany', 'create'])
      assert.deepEqual(db.decision.where, {
        id: 'a', status: 'pending', instanceId: 'i',
        ...(phase === 'SOLUTION'
          ? { solution: { request: { status } } }
          : { isFinalApproval: phase === 'FINAL', request: { status } }),
      })
      const { approvedAt, ...data } = db.decision.data
      assert.ok(approvedAt instanceof Date)
      assert.deepEqual(data, { approverId: 'actor', status: 'approved', ...(comments ? { comments } : {}) })
      assert.deepEqual(db.activity, { requestId: 'r', userId: 'actor', action, comments: comments || fallback })
    })
  }

  it(`${phase} skips activity and advancement on a guarded update conflict`, async () => {
    for (const matched of [0, 2]) {
      const db = fixture(entry, matched)
      await assert.rejects(db.advance('ok'), RequestStatusConflictError)
      assert.deepEqual(db.writes, ['updateMany'])
      assert.equal(db.pendingChecks, 0)
    }
  })

  it(`${phase} propagates audit failure to the transaction before advancement`, async () => {
    const error = new Error('audit failed')
    const db = fixture(entry, 1, error)
    await assert.rejects(db.advance('ok'), error)
    assert.deepEqual(db.writes, ['updateMany', 'create'])
    assert.equal(db.pendingChecks, 0)
  })
}
