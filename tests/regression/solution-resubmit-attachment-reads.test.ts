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
const solution = { id: 'solution', approvals: [{ status: 'rejected' }] }
const draftId = randomUUID()
const filePath = createSolutionDraftReadyPath(draftId, randomUUID(), 'plan.pdf')

for (const [scenario, newFileIds, expected] of [
  ['no uploads', [], ['deletable']],
  ['ready upload', [draftId], ['verify', 'exists', 'deletable', 'link']],
  ['unknown upload', [randomUUID()], ['verify']],
] as const) {
  test(`solution resubmission attachment reads with ${scenario}`, async t => {
    const calls: string[] = []
    const tx = {
      solutions: { update: () => solution },
      request_activities: { create() {} },
      file_attachments: {
        findMany({ where }: { where: { solutionId: string | null, id: { in: string[] } } }) {
          if (where.solutionId === solution.id) {
            calls.push('deletable')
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
      requests: { findUnique: () => ({ status: 'SentToEngineer', solutions: [solution], approvals: [] }) },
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
      newFileIds: [...newFileIds], deletedFileIds: [],
    })
    if (scenario === 'unknown upload') {
      await assert.rejects(result, /One or more new attachments are invalid or no longer available/)
    } else {
      assert.equal((await result).success, true)
    }
    t.diagnostic(`${scenario}: ${calls.join(', ')}`)
    assert.deepEqual(calls, expected)
  })
}
