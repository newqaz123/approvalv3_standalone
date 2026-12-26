import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { CURRENT_INSTANCE_ROW_FILTER, isCurrentInstanceApproval } from '@/lib/approval-engine/current-instance'
import type { NeedsActionResult } from '@/server-actions/requests'
import { createFixtureCompiler } from './fixture-script'

const action = createFixtureCompiler()('src/server-actions/requests.ts')
const userId = 'engineer'
const request = { id: 'shared', title: 'Pump', status: 'DesignCostEstimationApproval', createdAt: new Date(0) }
const details = { currency: 'THB', submittedAt: new Date(1), submittedBy: { name: 'Pat' } }
const row = (solutionId: string, id: string, order: number, requiredApproverId: string | null, candidateGroupId: string | null = null) => ({
  solutionId, id, order, requiredApproverId, candidateGroupId, status: 'pending',
  routingMode: candidateGroupId === null ? 'CUSTOM_PERSON' : 'SNAPSHOT_GROUP',
  instanceId: 'current', instance: { supersededAt: null },
})
const superseded = { instanceId: 'previous', instance: { supersededAt: new Date(2) } }
const rows = [
  row('blocked', 'later', 2, userId),
  row('blocked', 'later-group', 3, null, 'later'),
  row('blocked', 'blocker', 1, 'other'),
  { ...row('tied', 'old-blocker', 1, 'other'), ...superseded },
  { ...row('tied', 'finished', 2, 'other'), status: 'approved' },
  row('tied', 'other-person', 4, 'other'),
  row('tied', 'other-group', 4, null, 'theirs'),
  row('tied', 'winner', 4, null, 'ours'),
  row('tied', 'duplicate', 4, userId),
  { ...row('legacy', 'custom', 1, userId), instanceId: null, instance: null },
  row('missing', 'not-a-member', 1, null, 'theirs'),
  row('missing', 'no-members', 1, null, 'empty'),
  { ...row('missing', 'no-group', 1, null), routingMode: 'SNAPSHOT_GROUP' },
  { ...row('missing', 'wrong-mode', 1, 'other'), candidateGroupId: 'ours' },
  row('direct', 'assigned', 2, userId, 'empty'),
  { ...row('history', 'old-action', 1, userId), ...superseded },
]
const members = [
  { candidateGroupId: 'ours', userId }, { candidateGroupId: 'theirs', userId: 'other' },
  { candidateGroupId: 'later', userId },
]

async function run(ids: string[]) {
  const calls = { pending: 0, blockers: 0, membership: 0 }
  const visibility = { isArchived: false, isDeleted: false }
  const pending = rows.filter(r => r.status === 'pending' && isCurrentInstanceApproval(r))
  const prisma = {
    requests: { findMany: () => [] },
    solutions: {
      findMany({ where }: { where: unknown }) {
        assert.deepEqual(structuredClone(where), { request: { AND: [visibility, { status: request.status }] } })
        return ids.map(id => ({ id, request, ...details, costEstimate: '10.50' }))
      },
    },
    solution_approvals: {
      findMany({ where, orderBy, select }: { where: unknown, orderBy: unknown, select: Record<string, boolean> }) {
        calls.pending++
        assert.deepEqual(structuredClone(where), { solutionId: { in: ids }, status: 'pending', OR: CURRENT_INSTANCE_ROW_FILTER })
        assert.deepEqual(structuredClone(orderBy), { order: 'asc' })
        return pending.filter(r => ids.includes(r.solutionId)).sort((a, b) => a.order - b.order)
          .map(r => Object.fromEntries(Object.entries(r).filter(([key]) => select[key])))
      },
      count() { calls.blockers++; return 0 },
    },
    approval_candidate_group_members: {
      findMany({ where, select }: { where: { candidateGroupId: { in: string[] }, userId: string }, select: unknown }) {
        calls.membership++
        assert.equal(where.userId, userId)
        assert.deepEqual([...where.candidateGroupId.in].sort(), ['empty', 'ours', 'theirs'])
        assert.deepEqual(structuredClone(select), { candidateGroupId: true })
        return members.filter(m => m.userId === where.userId && where.candidateGroupId.in.includes(m.candidateGroupId))
      },
    },
  }
  const dependencies: Record<string, unknown> = {
    zod: { z },
    '@/lib/prisma': { default: prisma },
    '@/lib/auth-config': { auth: () => ({ user: { id: userId } }) },
    '@/lib/solution-work-actor': { createSolutionWorkActorDb() {}, isActorSolutionWorker: () => true },
    '@/lib/request-visibility/scope': { createRequestVisibilityDb() {}, buildRequestVisibilityWhere: () => visibility },
    '@/lib/approval-engine/current-instance': { CURRENT_INSTANCE_ROW_FILTER },
  }
  const actions = {} as { getRequestsNeedingEngineeringAction(): Promise<NeedsActionResult> }
  action.runInNewContext({ exports: actions, require: (name: string) => dependencies[name] ?? {} })
  const result = structuredClone(await actions.getRequestsNeedingEngineeringAction())
  return { result, calls }
}

test('Engineering preserves solution order and picks the first eligible tied minimum per solution', async () => {
  const { result, calls } = await run(['tied', 'blocked', 'legacy', 'missing', 'direct', 'history'])
  const expected = (id: string, approvalId: string, order: number, requiredApproverId: string | null, isCustomChain: boolean) => ({
    request, solution: { id, ...details, costEstimate: 10.5 },
    approval: { id: approvalId, status: 'pending', order, requiredLevel: order, requiredApproverId, isCustomChain },
  })
  assert.deepEqual(result, { needsSolution: [], needsApproval: [
    expected('tied', 'winner', 4, null, false),
    expected('legacy', 'custom', 1, userId, true),
    expected('direct', 'assigned', 2, userId, false),
  ] })
  // The same fixture previously made 6 pending reads, 12 blocker counts and 5 membership reads.
  assert.deepEqual(calls, { pending: 1, blockers: 0, membership: 1 })
})

test('Engineering skips reads for empty solution and snapshot group sets', async () => {
  assert.deepEqual(await run([]), {
    result: { needsSolution: [], needsApproval: [] }, calls: { pending: 0, blockers: 0, membership: 0 },
  })
  assert.deepEqual((await run(['legacy'])).calls, { pending: 1, blockers: 0, membership: 0 })
  assert.deepEqual(await run(['blocked']), {
    result: { needsSolution: [], needsApproval: [] }, calls: { pending: 1, blockers: 0, membership: 0 },
  })
})
