import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import * as permissions from '@/lib/action-permissions'
import * as current from '@/lib/approval-engine/current-instance'
import * as plan from '@/lib/approval-engine/plan'
import * as transitions from '@/lib/request-status-transition'
import { createFixtureCompiler } from './fixture-script'

const action = createFixtureCompiler()('src/server-actions/requests.ts')
const request = {
  id: 'request', requesterId: 'owner', organizationUnitId: 'unit',
  status: 'ImprovementRequest', updatedAt: new Date(1),
}
const saved = { ...request, updatedAt: new Date(2) }

for (const scenario of ['owner', 'non-owner', 'superseded rejection', 'stale update']) {
  test(`request resubmission preloads only current approvals for ${scenario}`, async t => {
    const user = { id: scenario === 'non-owner' ? 'other' : request.requesterId }
    const rejection = {
      status: 'rejected', isFinalApproval: false, instanceId: 'attempt',
      instance: { supersededAt: scenario === 'superseded rejection' ? new Date(1) : null },
    }
    const calls: string[] = []
    const tx = {
      requests: {
        updateMany({ where }: { where: unknown }) {
          calls.push('guard')
          assert.deepEqual(structuredClone(where), { AND: [
            { id: request.id, status: { in: [request.status] } },
            transitions.buildRejectedRequestResubmissionWhere(request.updatedAt),
          ] })
          return { count: scenario === 'stale update' ? 0 : 1 }
        },
        findUniqueOrThrow: () => saved,
      },
      request_activities: { create() { calls.push('activity') } },
    }
    const prisma = {
      requests: {
        findUnique(query: { include: Record<string, unknown> }) {
          const relations = Object.keys(query.include)
          t.diagnostic(`Preloaded relations (${relations.length}): ${relations.join(', ')}`)
          assert.deepEqual(structuredClone(query), {
            where: { id: request.id },
            include: { approvals: { where: { OR: current.CURRENT_INSTANCE_ROW_FILTER } } },
          })
          return { ...request, approvals: [rejection].filter(current.isCurrentInstanceApproval) }
        },
      },
      $transaction(work: (db: typeof tx) => Promise<unknown>) {
        calls.push('transaction')
        return work(tx)
      },
    }
    const modules: Record<string, unknown> = {
      zod: { z },
      '@/lib/auth-config': { auth: () => ({ user }) },
      '@/lib/prisma': { default: prisma },
      '@/lib/action-permissions': permissions,
      '@/lib/approval-engine/current-instance': current,
      '@/lib/approval-engine/plan': plan,
      '@/lib/request-status-transition': transitions,
      '@/lib/approval-engine/attempts': {
        createCleanStartPhaseAttemptTx() {},
        createRequestApprovalAttempt() { calls.push('attempt'); return {} },
      },
      './request-view-invalidation': { revalidateRequestViews() { calls.push('revalidate') } },
    }
    const actions = {} as typeof import('@/server-actions/requests')
    action.runInNewContext({ exports: actions, require: (name: string) => modules[name] ?? {} })
    const result = actions.resubmitRequest({ requestId: request.id })
    if (scenario === 'owner') {
      assert.deepEqual(structuredClone(await result), { success: true, request: saved })
      assert.deepEqual(calls, ['transaction', 'guard', 'attempt', 'activity', 'revalidate'])
    } else if (scenario === 'stale update') {
      await assert.rejects(result, transitions.RequestStatusConflictError)
      assert.deepEqual(calls, ['transaction', 'guard'])
    } else {
      await assert.rejects(result, scenario === 'non-owner'
        ? /Only the requester can resubmit this request/
        : /Request does not have any rejections/)
      assert.deepEqual(calls, [])
    }
  })
}
