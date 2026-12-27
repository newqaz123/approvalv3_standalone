import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ApprovalChainsRouteVersion } from '@/lib/approval-routes/chains-admin'
import { createFixtureCompiler } from './fixture-script'

const chains = createFixtureCompiler()('src/lib/approval-routes/chains-admin.ts')
type Version = Omit<ApprovalChainsRouteVersion, 'versionId' | 'steps'> & { id: string }
type Step = { routeVersionId: string; stepOrder: number; positionId: string | null }
type VersionQuery = { where: { scopeUnitId: { in: string[] }; phase: string | { in: string[] } } }
type StepQuery = { where: { routeVersionId: { in: string[] } }; orderBy: { stepOrder: string } }

// Run the production adapter, including the admin gate. Accept both scalar and
// multi-phase filters so the same fixture can measure the previous reader.
function fixture(ids: string[], versions: Version[] = [], steps: Step[] = [], admin = true) {
  const versionReads: VersionQuery[] = []
  const stepReads: StepQuery[] = []
  const prisma = {
    organization_units: { findMany: async () => ids.map((id, i) => ({
      id, name: id, parentId: i ? ids[0] : null, isActive: i !== 1,
      managerUserId: null, shareRequests: false, canWorkOnSolutions: false,
    })) },
    positions: { findMany: async () => [{ id: 'staff', name: 'Staff', rank: 1, isActive: true }] },
    user: { findMany: async () => [{ id: 'pat', name: 'Pat', isActive: true }] },
    organization_assignments: { findMany: async () => [{
      id: 'assignment', userId: 'pat', unitId: ids[0], positionId: 'staff', teamId: null, isActive: true,
    }] },
    teams: { findMany: async () => [] },
    approval_instances: { findMany: async () => [] },
    approval_route_versions: { findMany(query: VersionQuery) {
      versionReads.push(structuredClone(query))
      const { scopeUnitId, phase } = query.where
      const phases = typeof phase === 'string' ? [phase] : phase.in
      return versions.filter(v => scopeUnitId.in.includes(v.scopeUnitId) && phases.includes(v.phase))
    } },
    approval_route_steps: { findMany(query: StepQuery) {
      stepReads.push(structuredClone(query))
      assert.equal(query.orderBy.stepOrder, 'asc')
      return steps.filter(s => query.where.routeVersionId.in.includes(s.routeVersionId))
        .sort((a, b) => a.stepOrder - b.stepOrder)
    } },
  }
  const actions = {} as typeof import('@/lib/approval-routes/chains-admin')
  chains.runInNewContext({ exports: actions, require(name: string) {
    if (name === '@/lib/auth') return { requireAdmin: async () => admin ? 'admin' : null }
    if (name === '@/lib/prisma') {
      assert.ok(admin, 'denied callers must not load the Prisma client')
      return { default: prisma }
    }
    return require(name)
  } })
  return { actions, read: actions.getApprovalChainsData, versionReads, stepReads }
}

test('admin list batches 108 versions and 324 ordered steps across all units and phases', async t => {
  const ids = Array.from({ length: 12 }, (_, i) => `unit-${i + 10}`)
  const phases = ['FINAL', 'REQUEST', 'SOLUTION'] as const
  const expected = phases.flatMap(phase => ids.flatMap(scopeUnitId => [3, 2, 1].map(version => {
    const versionId = `${scopeUnitId}-${phase}-${version}`
    return {
      versionId, phase, scopeUnitId, version, approvalLimitPositionId: 'limit',
      status: version === 3 ? 'RETIRED' : version === 2 ? 'PUBLISHED' : 'DRAFT',
      steps: [1, 2, 3].map(order => ({ order, positionId: `${versionId}-${order}` })),
    } satisfies ApprovalChainsRouteVersion
  })))
  const versions = expected.map(({ versionId: id, steps, ...row }) => ({ id, ...row })).reverse()
  const steps = expected.flatMap(({ versionId, steps }) =>
    steps.map(({ order, positionId }) => ({ routeVersionId: versionId, stepOrder: order, positionId }))).reverse()
  const { read, versionReads, stepReads } = fixture(ids, versions, steps)
  const data = await read()
  assert.deepEqual(structuredClone(data.versions), expected)
  t.diagnostic(`Route reads: ${versionReads.length} version, ${stepReads.length} step`)
  assert.deepEqual(versionReads, [{ where: {
    scopeUnitId: { in: ids }, phase: { in: ['REQUEST', 'SOLUTION', 'FINAL'] },
  } }])
  assert.deepEqual(stepReads, [{
    where: { routeVersionId: { in: versions.map(v => v.id) } }, orderBy: { stepOrder: 'asc' },
  }])
})

test('denied admin list stops before loading Prisma', async () => {
  await assert.rejects(fixture(['root'], [], [], false).read(), /Admin authorization is required/)
})

test('personal and submitter previews still read a single phase on the submitter path', async () => {
  const { actions, versionReads } = fixture(['root', 'other'], [{
    id: 'v1', scopeUnitId: 'root', phase: 'REQUEST', status: 'PUBLISHED', version: 1, approvalLimitPositionId: 'staff',
  }])
  const scopeUnitId = { in: ['root'] }
  const personal = await actions.loadPersonalApprovalChain('pat')
  assert.equal(personal.kind, 'assigned')
  assert.deepEqual(structuredClone(personal.phases[1]), { phase: 'SOLUTION', kind: 'not-permitted' })
  assert.deepEqual(versionReads, [
    { where: { scopeUnitId, phase: 'REQUEST' } }, { where: { scopeUnitId, phase: 'FINAL' } },
  ])
  versionReads.length = 0
  const preview = await actions.testWithSubmitter({ submitterUserId: 'pat', phase: 'REQUEST' })
  assert.equal(preview.routeVersionId, 'v1')
  assert.deepEqual(versionReads, [{ where: { scopeUnitId, phase: 'REQUEST' } }])
})

test('empty units skip both route reads and empty versions skip steps', async () => {
  for (const ids of [[], ['root']]) {
    const { read, versionReads, stepReads } = fixture(ids)
    assert.equal((await read()).versions.length, 0)
    assert.equal(versionReads.length, ids.length)
    assert.equal(stepReads.length, 0)
  }
})

test('mixed history keeps empty routes and duplicate steps, skipping missing limits and positions', async () => {
  const base = { scopeUnitId: 'root', phase: 'REQUEST', status: 'PUBLISHED', approvalLimitPositionId: 'limit' } as const
  const duplicate = { routeVersionId: 'old', stepOrder: 2, positionId: 'lead' }
  const { read, versionReads, stepReads } = fixture(['root'], [
    { ...base, id: 'bad', version: 4, approvalLimitPositionId: null },
    { ...base, id: 'old', version: 1, status: 'RETIRED' },
    { ...base, id: 'outside', version: 1, scopeUnitId: 'other' },
    { ...base, id: 'empty', version: 2 },
    { ...base, id: 'tied', version: 1, status: 'RETIRED' },
  ], [
    duplicate, { ...duplicate, stepOrder: 1, positionId: null }, duplicate,
    { ...duplicate, routeVersionId: 'bad' },
  ])
  assert.deepEqual(structuredClone((await read()).versions), [
    { ...base, versionId: 'empty', version: 2, steps: [] },
    { ...base, versionId: 'old', version: 1, status: 'RETIRED', steps: [
      { order: 2, positionId: 'lead' }, { order: 2, positionId: 'lead' },
    ] },
    { ...base, versionId: 'tied', version: 1, status: 'RETIRED', steps: [] },
  ])
  assert.equal(versionReads.length, 1)
  assert.equal(stepReads.length, 1)
  assert.ok(!stepReads[0].where.routeVersionId.in.includes('outside'))
})
