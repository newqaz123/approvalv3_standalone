import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { CURRENT_INSTANCE_ROW_FILTER, isCurrentInstanceApproval } from '@/lib/approval-engine/current-instance'
import { isAwaitingReworkAfterRejection } from '@/lib/request-rejection-state'
import type { getRequestsNeedingEngineeringAction } from '@/server-actions/requests'
import { createFixtureCompiler } from './fixture-script'

const action = createFixtureCompiler()('src/server-actions/requests.ts')
const userId = 'engineer'
const request = { id: 'shared', title: 'Pump', status: 'DesignCostEstimationApproval', createdAt: new Date(0) }
const details = { currency: 'THB', submittedAt: new Date(1), submittedBy: { name: 'Pat' } }

// The former include returned all solution scalars alongside these two relations.
const fullSolution = (id: string) => ({
  id, requestId: request.id, title: 'Replace pump', description: 'x'.repeat(4096),
  costEstimate: new Prisma.Decimal('10.50'), timeline: null, conceptDesign: null, submittedById: 'pat',
  createdAt: new Date(0), updatedAt: new Date(1), request, ...details,
})
const solutionSelect = {
  id: true, costEstimate: true, currency: true, submittedAt: true,
  request: { select: { id: true, title: true, status: true, createdAt: true } },
  submittedBy: { select: { name: true } },
} as const

type Select = { [field: string]: true | { select: Select } }
function project(row: Record<string, unknown>, select: Select): Record<string, unknown> {
  return Object.fromEntries(Object.entries(select).map(([key, spec]) => [
    key, spec === true ? row[key] : project(row[key] as Record<string, unknown>, spec.select),
  ]))
}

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

const solutionIds = ['tied', 'blocked', 'legacy', 'missing', 'direct', 'history']
const engineer = { id: userId, name: 'Kim', email: 'kim@example.com' }
const awaitingSolution = Array.from({ length: 200 }, (_, i) => ({
  id: `request-${i}`, title: 'Motor', status: 'SentToEngineer', createdAt: new Date(i),
  organizationUnit: { id: 'ops', name: 'Operations' }, requester: { id: 'pat', name: 'Pat', email: 'pat@example.com' },
  engineerAssignments: [{ engineer }], approvals: [],
  solutions: i === 0 ? [{ approvals: [{ status: 'rejected', instanceId: null }] }] : [],
}))

async function run(ids: string[], requests: typeof awaitingSolution = [], ...args: Parameters<typeof getRequestsNeedingEngineeringAction>) {
  const calls = { requests: 0, mappings: 0, solutions: 0, pending: 0, blockers: 0, membership: 0 }
  const visibility = { isArchived: false, isDeleted: false }
  const pending = rows.filter(r => r.status === 'pending' && isCurrentInstanceApproval(r))
  const prisma = {
    requests: {
      findMany({ where, orderBy }: { where: unknown, orderBy: unknown }) {
        calls.requests++
        assert.deepEqual(structuredClone(where), { AND: [visibility, { status: 'SentToEngineer' }] })
        assert.deepEqual(structuredClone(orderBy), { createdAt: 'asc' })
        return requests
      },
    },
    solutions: {
      findMany(query: { where: unknown, select: Select }) {
        calls.solutions++
        assert.deepEqual(structuredClone(query), {
          where: { request: { AND: [visibility, { status: request.status }] } },
          select: solutionSelect,
        })
        return ids.map(id => project(fullSolution(id), query.select))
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
    '@/lib/solution-work-actor': { createSolutionWorkActorDb() {}, isActorSolutionWorker: (_db: unknown, id: string) => id === userId },
    '@/lib/request-visibility/scope': {
      createRequestVisibilityDb() {},
      buildRequestVisibilityWhere(_db: unknown, options: unknown) {
        assert.deepEqual(structuredClone(options), { userId, includeArchived: false })
        return visibility
      },
    },
    '@/lib/request-rejection-state': {
      isAwaitingReworkAfterRejection(input: Parameters<typeof isAwaitingReworkAfterRejection>[0]) {
        calls.mappings++
        return isAwaitingReworkAfterRejection(input)
      },
    },
    '@/lib/approval-engine/current-instance': { CURRENT_INSTANCE_ROW_FILTER },
  }
  const actions = {} as typeof import('@/server-actions/requests')
  action.runInNewContext({ exports: actions, require: (name: string) => dependencies[name] ?? {} })
  const result = structuredClone(await actions.getRequestsNeedingEngineeringAction(...args))
  return { result, calls }
}

test('Engineering preserves solution order and picks the first eligible tied minimum per solution', async t => {
  const { result, calls } = await run(solutionIds)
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
  assert.deepEqual(calls, { requests: 1, mappings: 0, solutions: 1, pending: 1, blockers: 0, membership: 1 })

  const full = solutionIds.map(fullSolution)
  const selected = full.map(solution => project(solution, solutionSelect))
  const bytes = (data: unknown) => Buffer.byteLength(JSON.stringify(data))
  assert.ok(bytes(selected) < bytes(full))
  t.diagnostic(`Serialized solution fixture bytes (six rows): ${bytes(full)} -> ${bytes(selected)}`)
})

test('Engineering dashboard skips the solution queue read and mapping while preserving all ordered approvals', async () => {
  const full = await run(solutionIds, awaitingSolution)
  assert.deepEqual(full.calls, { requests: 1, mappings: 200, solutions: 1, pending: 1, blockers: 0, membership: 1 })
  assert.equal(full.result.needsSolution.length, 200)
  assert.deepEqual(full.result.needsSolution[0], {
    request: {
      id: 'request-0', title: 'Motor', status: 'SentToEngineer', createdAt: new Date(0),
      department: awaitingSolution[0].organizationUnit, requester: awaitingSolution[0].requester, hasRejection: true,
    },
    assignedEngineers: [engineer],
  })
  assert.equal(full.result.needsSolution[1].request.hasRejection, false)
  assert.equal(full.result.needsApproval.length, 3)

  const dashboard = await run(solutionIds, awaitingSolution, 'approvalsOnly')
  assert.deepEqual(dashboard.calls, { requests: 0, mappings: 0, solutions: 1, pending: 1, blockers: 0, membership: 1 })
  assert.deepEqual(dashboard.result, { needsSolution: [], needsApproval: full.result.needsApproval })
})

test('unrecognized arguments neither select the dashboard mode nor change the session actor', async () => {
  const requests = awaitingSolution.slice(0, 1)
  const full = await run(solutionIds, requests)
  for (const value of ['other', ['approvalsOnly'], { userId: 'other', mode: 'approvalsOnly' }]) {
    // @ts-expect-error A client can send values outside the literal argument type.
    assert.deepEqual(await run(solutionIds, requests, value), full)
  }
})

test('Engineering skips reads for empty solution and snapshot group sets', async () => {
  const base = { requests: 1, mappings: 0, solutions: 1, pending: 0, blockers: 0, membership: 0 }
  assert.deepEqual(await run([]), {
    result: { needsSolution: [], needsApproval: [] }, calls: base,
  })
  assert.deepEqual((await run(['legacy'])).calls, { ...base, pending: 1 })
  assert.deepEqual(await run(['blocked']), {
    result: { needsSolution: [], needsApproval: [] }, calls: { ...base, pending: 1 },
  })
})
