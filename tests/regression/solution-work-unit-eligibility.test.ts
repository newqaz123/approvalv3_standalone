// H9: solution-work surfaces (engineering dashboard, needs-action list,
// Engineering navigation) use the unit
// "Can work on solutions" flag, never the user role.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import type { OrganizationUnitNode } from '@/lib/organization/model'
import { loadNavigationDepartment } from '@/lib/navigation-department'
import { isActorSolutionWorker, type SolutionWorkActorDb } from '@/lib/solution-work-actor'

const read = (path: string) => readFileSync(path, 'utf8')

function bodyOf(path: string, marker: string): string {
  const source = read(path)
  const start = source.indexOf(marker)
  assert.ok(start >= 0, `${path} missing ${marker}`)
  const end = source.indexOf('\nexport ', start + 1)
  return source.slice(start, end === -1 ? undefined : end)
}

const u = (id: string, parentId: string | null, over: Partial<OrganizationUnitNode> = {}): OrganizationUnitNode => ({
  id,
  name: id,
  parentId,
  isActive: true,
  shareRequests: false,
  canWorkOnSolutions: false,
  managerUserId: null,
  ...over,
})

const units: OrganizationUnitNode[] = [
  u('company', null),
  u('engineering', 'company', { canWorkOnSolutions: true }),
  u('eng-team', 'engineering'),
  u('ops', 'company'),
  u('retired-eng', 'company', { canWorkOnSolutions: true, isActive: false }),
]

function fakeDb(users: Record<string, { isActive: boolean; role: string; unitIds: string[] }>): SolutionWorkActorDb {
  return {
    async findUser(userId) {
      const user = users[userId]
      return user ? { isActive: user.isActive } : null
    },
    async findActiveAssignmentUnitIds(userId) {
      return users[userId]?.unitIds ?? []
    },
    async findUnits() {
      return units
    },
  }
}

describe('isActorSolutionWorker (unit-flag eligibility)', () => {
  const db = fakeDb({
    flaggedGeneral: { isActive: true, role: 'general_dept', unitIds: ['engineering'] },
    descendant: { isActive: true, role: 'general_dept', unitIds: ['eng-team'] },
    roleOnly: { isActive: true, role: 'engineering', unitIds: ['ops'] },
    inactive: { isActive: false, role: 'general_dept', unitIds: ['engineering'] },
    retired: { isActive: true, role: 'general_dept', unitIds: ['retired-eng'] },
    unassigned: { isActive: true, role: 'general_dept', unitIds: [] },
  })

  it('grants a non-engineering-role user assigned to a flagged unit', async () => {
    assert.equal(await isActorSolutionWorker(db, 'flaggedGeneral'), true)
  })
  it('grants a user in a descendant of a flagged unit', async () => {
    assert.equal(await isActorSolutionWorker(db, 'descendant'), true)
  })
  it('denies a legacy engineering-role row whose unit is not flagged', async () => {
    assert.equal(await isActorSolutionWorker(db, 'roleOnly'), false)
  })
  it('denies inactive users, inactive flagged units, unassigned and unknown users', async () => {
    assert.equal(await isActorSolutionWorker(db, 'inactive'), false)
    assert.equal(await isActorSolutionWorker(db, 'retired'), false)
    assert.equal(await isActorSolutionWorker(db, 'unassigned'), false)
    assert.equal(await isActorSolutionWorker(db, 'nobody'), false)
  })
})

describe('navigation department reads', () => {
  it('loads assignments and units once per request and still checks activity and inheritance', async () => {
    const reads: string[] = []
    const db: SolutionWorkActorDb = {
      async findUser(id) { reads.push('user:' + id); return { isActive: id === 'active' } },
      async findActiveAssignmentUnitIds(id) { reads.push('assignments:' + id); return ['eng-team'] },
      async findUnits() { reads.push('units'); return units },
    }
    assert.deepEqual(await loadNavigationDepartment(db, 'active'), {
      id: 'eng-team', name: 'eng-team', unitPathNames: ['eng-team', 'engineering', 'company'], canWorkOnSolutions: true,
    })
    assert.deepEqual(reads, ['assignments:active', 'units', 'user:active'])
    assert.equal((await loadNavigationDepartment(db, 'inactive')).canWorkOnSolutions, false)
    assert.deepEqual(reads.slice(3), ['assignments:inactive', 'units', 'user:inactive'])
  })

  it('skips the hierarchy entirely for an unassigned account', async () => {
    const db = fakeDb({})
    db.findUnits = async () => assert.fail('unexpected hierarchy read')
    assert.deepEqual(await loadNavigationDepartment(db, 'missing'), {
      id: null, name: null, unitPathNames: [], canWorkOnSolutions: false,
    })
  })
})

describe('solution-work surfaces are unit-flag gated, not role gated', () => {
  it('engineering dashboard page gates on isActorSolutionWorker', () => {
    const page = read('src/app/(dashboard)/engineering/page.tsx')
    assert.doesNotMatch(page, /role\s*!==\s*["']engineering["']/)
    assert.match(page, /isActorSolutionWorker\(/)
    // The only argument is the queue selection, never a client/user id.
    assert.match(page, /getRequestsNeedingEngineeringAction\(\s*["']approvalsOnly["']\s*\)/)
  })

  it('getRequestsNeedingEngineeringAction derives the actor from the session, not a parameter', () => {
    const body = bodyOf('src/server-actions/requests.ts', 'export async function getRequestsNeedingEngineeringAction')
    assert.match(body, /^export async function getRequestsNeedingEngineeringAction\(\s*mode\?:\s*["']approvalsOnly["']\s*\)/)
    assert.match(body, /await auth\(\)/)
    assert.match(body, /const userId = authUser\?\.id/)
    assert.match(body, /isActorSolutionWorker\(createSolutionWorkActorDb\(prisma\), userId\)/)
    assert.doesNotMatch(body, /role\s*!==\s*'engineering'/)
  })

  it('Engineering navigation follows the unit flag from /api/user/department', () => {
    const route = read('src/app/api/user/department/route.ts')
    assert.match(route, /loadNavigationDepartment\(createSolutionWorkActorDb\(prisma\), session\.user\.id\)/)
    for (const path of ['src/components/navigation/navbar.tsx', 'src/components/mobile/mobile-nav.tsx']) {
      const source = read(path)
      assert.doesNotMatch(source, /role\s*===\s*["']engineering["']/, path)
      assert.match(source, /canWorkOnSolutions/, path)
    }
  })
})

describe('engineer assignment and request capabilities resolve solution-work eligibility', () => {
  it('assignEngineers resolves eligibility once and passes it to its decision', () => {
    const body = bodyOf('src/server-actions/requests.ts', 'export async function assignEngineers')
    assert.equal((body.match(/await isActorSolutionWorker\(/g) ?? []).length, 1)
    assert.match(body, /if \(!user \|\| !isSolutionWorker\)/)
    assert.match(body, /existingAssignEngineersDecision\(\{\s*isActive: user\.isActive,\s*isSolutionWorker,/)
  })

  it('capabilities resolve eligibility once and pass it to both engineering decisions', () => {
    const source = read('src/server-actions/request-action-capabilities.ts')
    assert.equal((source.match(/await isActorSolutionWorker\(/g) ?? []).length, 1)
    assert.match(source, /existingAssignEngineersDecision\(\{\s*isActive: user\.isActive,\s*isSolutionWorker,/)
    assert.match(source, /existingManageSubTasksDecision\(\{\s*userRole: user\.role,\s*isActive: user\.isActive,\s*isSolutionWorker,/)
  })
})
