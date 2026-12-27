import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ancestorUnitIds } from '@/lib/organization/hierarchy'
import type { OrganizationUnitNode } from '@/lib/organization/model'
import * as labels from '@/lib/unit-labels'
import { createFixtureCompiler } from './fixture-script'

const script = createFixtureCompiler()('src/app/api/users/route.ts')

function unit(id: string, parentId: string | null, isActive = true): OrganizationUnitNode {
  return { id, name: `Unit ${id}`, parentId, isActive, shareRequests: false, canWorkOnSolutions: false, managerUserId: null }
}

function fixture(unitIds: (string | null)[], units: OrganizationUnitNode[]) {
  let scans = 0
  Object.defineProperty(units, Symbol.iterator, {
    *value() {
      yield* units.values()
      scans++
    },
  })
  const users = unitIds.map((unitId, i) => ({
    id: String(i), name: `User ${i}`, email: `${i}@example.org`, role: 'general_dept',
    organizationAssignments: unitId === null ? [] : [{ unitId, position: { name: 'Staff' } }],
  }))
  const dependencies: Record<string, unknown> = {
    'next/server': { NextResponse: Response },
    '@/lib/auth-config': { auth: async () => ({ user: { id: 'viewer' } }) },
    '@/lib/prisma': { default: {
      user: { findMany: () => users },
      organization_units: { findMany: () => units },
    } },
    '@/lib/unit-labels': labels,
  }
  const route = {} as typeof import('@/app/api/users/route')
  script.runInNewContext({ exports: route, require: (name: string) => dependencies[name], URL })
  const get = () => route.GET(new Request('https://example.org/api/users?active=true'))
  return { get, scans: () => scans }
}

for (const distinct of [false, true]) {
  test(`GET /api/users scans units once for 256 ${distinct ? 'distinct' : 'repeated'} assignments`, async () => {
    const teams = Array.from({ length: 256 }, (_, i) => unit(`team-${i}`, 'mid'))
    const ids = teams.map(team => distinct ? team.id : teams[0].id)
    const units = [unit('root', null), unit('mid', 'root', false), ...teams, unit('cycle', 'cycle'), unit('orphan', 'missing')]
    const { get, scans } = fixture(ids, units)
    const response = await get()
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), ids.map((id, i) => ({
      id: String(i), name: `User ${i}`, email: `${i}@example.org`, role: 'general_dept',
      positionName: 'Staff', unitPathNames: [`Unit ${id}`, 'Unit mid', 'Unit root'],
    })))
    assert.equal(scans(), 1)
  })
}

test('GET /api/users skips even duplicate checks for unassigned users', async () => {
  const ids = [null, null]
  const units = [unit('root', null), unit('root', null)]
  const { get, scans } = fixture(ids, units)
  const unassigned = await get()
  assert.equal(unassigned.status, 200)
  assert.deepEqual(await unassigned.json(), ids.map((_, i) => ({
    id: String(i), name: `User ${i}`, email: `${i}@example.org`, role: 'general_dept',
    positionName: '', unitPathNames: [],
  })))
  assert.equal(scans(), 0)
})

test('GET /api/users resolves the current unit names on every request', async () => {
  const units = [unit('root', null)]
  const { get, scans } = fixture([null, 'root'], units)
  for (const name of ['First', 'Renamed']) {
    units[0] = { ...units[0], name }
    const rows = await (await get()).json()
    assert.ok(Array.isArray(rows))
    assert.deepEqual(rows.map(row => row.unitPathNames), [[], [name]])
  }
  assert.equal(scans(), 2)
})

for (const [id, message] of [
  ['absent', 'ancestorUnitIds: unit id "absent" is missing from the given units'],
  ['orphan', 'organization unit "orphan" references missing parent unit id "missing"'],
  ['cycle', 'organization unit cycle detected at unit "cycle"'],
  ['root', 'duplicate organization unit id "other"'],
]) {
  test(`unit paths preserve the error '${message}'`, async () => {
    const units = [unit('root', null), unit('orphan', 'missing'), unit('cycle', 'cycle')]
    if (id === 'root') units.push(unit('other', null), unit('other', null))
    assert.throws(() => ancestorUnitIds(units, id), { message })
    assert.throws(() => labels.unitPathNames(units, id), { message })
    const response = await fixture([id], units).get()
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: 'Internal server error' })
  })
}
