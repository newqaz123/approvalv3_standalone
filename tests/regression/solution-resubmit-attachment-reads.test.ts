import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import * as permissions from '@/lib/action-permissions'
import { createSolutionDraftReadyPath, isSolutionDraftReadyPath } from '@/lib/attachments/storage'
import { CURRENT_INSTANCE_ROW_FILTER } from '@/lib/approval-engine/current-instance'
import { runTransactionWithPostCommitNotifications } from '@/lib/post-commit-notifications'
import { resubmitSolutionSchema } from '@/lib/schemas/solution-schemas'
import { canWorkOnSolutions } from '@/lib/solution-eligibility'
import { createFixtureCompiler } from './fixture-script'

const action = createFixtureCompiler()('src/server-actions/solutions.ts')
const user = { id: 'engineer', isActive: true }
const unit = { id: 'engineering', parentId: null, isActive: true, canWorkOnSolutions: true }
const draftId = randomUUID()
const filePath = createSolutionDraftReadyPath(draftId, randomUUID(), 'plan.pdf')

for (const [scenario, rejection, newFileIds, expected, error] of [
  ['no uploads', 'solution', [], ['deletable']],
  ['ready upload', 'solution', [draftId], ['verify', 'exists', 'deletable', 'link']],
  ['final rejection', 'final', [draftId], ['verify', 'exists', 'deletable', 'link']],
  ['no current rejection', 'none', [draftId], [], /Can only resubmit rejected solutions/],
  ['unknown upload', 'solution', [randomUUID()], ['verify'], /One or more new attachments are invalid or no longer available/],
  ['invalid removal', 'solution', [draftId], ['verify', 'exists', 'deletable'], /One or more deleted attachments are invalid or no longer available/],
] as const) {
  test(`solution resubmission attachment reads with ${scenario}`, async t => {
    const solution = { id: 'solution', approvals: rejection === 'solution' ? [{ status: 'rejected' }] : [] }
    const approvals = rejection === 'final' ? [{ status: 'rejected', isFinalApproval: true }] : []
    const deletedFileIds = scenario === 'invalid removal' ? [randomUUID()] : []
    const calls: string[] = []
    const tx = {
      solutions: { update: () => solution },
      request_activities: { create() {} },
      file_attachments: {
        findMany({ where }: { where: { solutionId: string | null, id: { in: string[] } } }) {
          if (where.solutionId === solution.id) {
            calls.push('deletable')
            assert.deepEqual([...where.id.in], deletedFileIds)
            return []
          }
          calls.push('verify')
          assert.deepEqual([...where.id.in], newFileIds)
          return where.id.in.includes(draftId) ? [{ id: draftId, filePath }] : []
        },
        updateMany() { calls.push('link'); return { count: 1 } },
      },
    }
    const prisma = {
      user: { findUnique: () => user },
      organization_assignments: { findFirst: () => ({ unitId: unit.id }) },
      organization_units: { findMany: () => [unit] },
      requests: {
        findUnique({ include }: { include: { solutions: { include: object } } }) {
          const relations = Object.keys(include).length + Object.keys(include.solutions.include).length
          t.diagnostic(`request preload relations: ${relations}`)
          const rejected = { status: 'rejected', OR: CURRENT_INSTANCE_ROW_FILTER }
          assert.deepEqual(structuredClone(include), {
            solutions: {
              include: { approvals: { where: rejected } },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
            approvals: {
              where: { ...rejected, isFinalApproval: true },
              orderBy: { createdAt: 'desc' },
              take: 1,
            },
          })
          return { status: 'SentToEngineer', solutions: [solution], approvals }
        },
      },
      solution_approvals: { findFirst: () => null },
      $transaction: (work: (db: typeof tx) => unknown) => work(tx),
    }
    const modules: Record<string, unknown> = {
      '@/lib/auth-config': { auth: () => ({ user }) },
      '@/lib/prisma': { default: prisma },
      '@/lib/action-permissions': permissions,
      '@/lib/solution-eligibility': { canWorkOnSolutions },
      '@/lib/schemas/solution-schemas': { resubmitSolutionSchema },
      '@/lib/post-commit-notifications': { runTransactionWithPostCommitNotifications },
      '@/lib/approval-engine/current-instance': { CURRENT_INSTANCE_ROW_FILTER },
      '@/lib/approval-engine/attempts': { createCleanStartPhaseAttemptTx() {}, createSolutionApprovalAttempt: () => ({}) },
      '@/lib/inline-images/references': { prepareInlineDescription: () => ({}), reconcileInlineDescriptionImages() {} },
      '@/lib/attachments/storage': {
        isSolutionDraftReadyPath,
        attachmentFileExists(path: string) { calls.push('exists'); return path === filePath },
      },
      './request-view-invalidation': { revalidateRequestViews() {} },
    }
    const actions = {} as typeof import('@/server-actions/solutions')
    action.runInNewContext({ exports: actions, require: (name: string) => modules[name] ?? {} })
    const result = actions.resubmitSolution({
      requestId: randomUUID(), inlineImageSessionId: randomUUID(), title: 'Revision', description: 'Updated plan',
      cost: 100, currency: 'THB', timeline: '1 week', useCustomHierarchy: false, customApprovers: [],
      newFileIds: [...newFileIds], deletedFileIds,
    })
    if (error) {
      await assert.rejects(result, error)
    } else {
      assert.equal((await result).success, true)
    }
    t.diagnostic(`${scenario}: ${calls.join(', ')}`)
    assert.deepEqual(calls, expected)
  })
}
