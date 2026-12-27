import assert from 'node:assert/strict'
import { it } from 'node:test'
import { z } from 'zod'
import * as current from '@/lib/approval-engine/current-instance'
import { createFixtureCompiler } from './fixture-script'

const script = createFixtureCompiler()('src/server-actions/requests.ts')
const request = (id: string, time = 1, unit: string | null = 'Unit') => ({
  id, title: id, status: 'ImprovementRequest', createdAt: new Date(time), updatedAt: new Date(5),
  requesterId: 'owner', requester: { id: 'owner', name: 'Owner' },
  organizationUnit: unit === null ? null : { name: unit },
  _count: { fileAttachments: 2 },
})
type Queue = {
  mine: [parentId: string, order: number, doc: ReturnType<typeof request>][]
  pending: [parentId: string, order: number, instanceId?: string | null][]
}
const empty: Queue = { mine: [], pending: [] }
const summary = {
  select: {
    id: true, title: true, status: true, createdAt: true, updatedAt: true, requesterId: true,
    organizationUnit: { select: { name: true } },
    requester: { select: { id: true, name: true } },
    _count: { select: { fileAttachments: true } },
  },
}

async function run(requests: Queue, solutions: Queue) {
  const reads = { requestId: 0, solutionId: 0 }
  function approvals(key: keyof typeof reads, { mine, pending }: Queue) {
    return {
      findMany(query: { where: Record<string, unknown> }) {
        reads[key]++
        if (!(key in query.where)) {
          const request = { isDeleted: false, isArchived: false }
          const byDate = { createdAt: 'desc' }
          assert.deepEqual(structuredClone(query), {
            where: {
              OR: [{ requiredApproverId: 'me' }, current.snapshotGroupActionWhere('me')],
              status: 'pending', AND: [{ OR: current.CURRENT_INSTANCE_ROW_FILTER }],
              ...(key === 'requestId' ? { request } : { solution: { request } }),
            },
            select: key === 'requestId'
              ? { requestId: true, order: true, request: summary }
              : { solutionId: true, order: true, solution: { select: { request: summary } } },
            orderBy: key === 'requestId' ? { request: byDate } : { solution: { request: byDate } },
          })
          return mine.map(([id, order, doc]) => key === 'requestId'
            ? { requestId: id, order, request: doc }
            : { solutionId: id, order, solution: { request: doc } })
        }
        const ids = [...new Set(mine.map(([id]) => id))]
        assert.deepEqual(structuredClone(query), {
          where: { [key]: { in: ids }, status: 'pending', OR: current.CURRENT_INSTANCE_ROW_FILTER },
          select: { [key]: true, order: true },
        })
        return pending
          .filter(([, , instanceId = 'live']) => current.isCurrentInstanceApproval({
            instanceId, instance: instanceId === null ? null : { supersededAt: instanceId === 'old' ? new Date(0) : null },
          }))
          .map(([id, order]) => ({ [key]: id, order }))
      },
    }
  }
  const prisma = {
    request_approvals: approvals('requestId', requests),
    solution_approvals: approvals('solutionId', solutions),
  }
  const modules: Record<string, unknown> = {
    zod: { z },
    '@/lib/approval-engine/current-instance': current,
    '@/lib/cache/user-cache': { getCurrentUser: async () => ({ id: 'me' }) },
    '@/lib/prisma': { default: prisma },
  }
  const actions = {} as Pick<typeof import('@/server-actions/requests'), 'getMyActionItems'>
  script.runInNewContext({ exports: actions, require: (name: string) => modules[name] ?? {} })
  const items = structuredClone(await actions.getMyActionItems())
  assert.deepEqual(reads, { requestId: requests.mine.length ? 2 : 1, solutionId: solutions.mine.length ? 2 : 1 })
  return items
}

it('batches all approvers and preserves the first actionable occurrence among tied dates', async () => {
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((id) => request(id))
  const newest = request('new', 2)
  const items = await run({
    mine: [['a', 3, a], ['b', 2, b], ['a', 1, a], ['blocked', 2, request('blocked')]],
    pending: [['a', 3], ['a', 1], ['b', 2], ['b', 2, null], ['b', 1, 'old'], ['blocked', 2], ['blocked', 1, null]],
  }, {
    mine: [['s1', 2, newest], ['s2', 3, c], ['s3', 2, d], ['s2', 1, c], ['s4', 1, a], ['s5', 3, d]],
    pending: [['s1', 2], ['s1', 1, 'old'], ['s2', 1], ['s2', 3], ['s3', 2, null], ['s4', 1], ['s5', 1], ['s5', 3]],
  })
  assert.deepEqual(items, [newest, b, a, d, c].map(({ organizationUnit, ...doc }) => ({
    ...doc, department: organizationUnit,
  })))
})

it('skips empty queues and allows a candidate with no remaining pending rows', async () => {
  assert.deepEqual(await run(empty, empty), [])
  const items = await run(empty, {
    mine: [['gone', 2, request('no-blockers')], ['waiting', 3, request('blocked')]],
    pending: [['waiting', 3], ['waiting', 1, null]],
  })
  assert.deepEqual(items.map((row) => row.id), ['no-blockers'])
})

it('keeps both request summaries intact with missing units and zero attachments', async () => {
  const direct = { ...request('r1', 1, null), title: 'Pump', _count: { fileAttachments: 0 } }
  const viaSolution = {
    ...request('r2', 2, 'Operations'), title: 'Valve', status: 'SentToEngineer',
    requesterId: 'other', requester: { id: 'other', name: 'Other' },
  }
  const items = await run(
    { mine: [['r1', 1, direct]], pending: [['r1', 1]] },
    { mine: [['s1', 2, viaSolution]], pending: [['s1', 2]] },
  )
  assert.deepEqual(items, [viaSolution, direct].map(({ organizationUnit, ...doc }) => ({
    ...doc, department: organizationUnit,
  })))
})
