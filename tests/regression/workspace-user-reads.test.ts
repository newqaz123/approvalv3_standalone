import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { User } from '@prisma/client'
import { verifyCleanStartReadiness } from '@/lib/clean-start-readiness'
import { OrganizationValidationError } from '@/lib/organization/assignments'
import { companySetupFor } from '@/lib/organization/company-setup'
import { createFixtureCompiler } from './fixture-script'

test('workspace and serializable validation read only the five workspace user fields', async t => {
  const users = [
    { id: 'z', name: 'Zoe', email: 'z@example.test', role: 'engineering', isActive: false },
    { id: 'a', name: 'Ari', email: 'a@example.test', role: 'general_dept', isActive: true },
  ] as const
  const rows: User[] = users.map(user => ({
    ...user, passwordHash: 'unused', forcePasswordChange: false, preferredLocale: 'en',
    createdAt: new Date(0), updatedAt: new Date(0),
  }))
  const calls: unknown[] = []
  const userTable = (client: string) => ({
    async findMany(args?: { select: Record<string, boolean> }) {
      calls.push([client, structuredClone(args)])
      const select = args?.select
      const fetched = select
        ? rows.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => select[key])))
        : rows
      t.diagnostic(`${client} fields per user: ${Object.keys(rows[0]).length} -> ${Object.keys(fetched[0]).length}`)
      return fetched
    },
  })
  const empty = { findMany: async () => [] }
  const tx = {
    user: userTable('transaction'), organization_units: empty, organization_assignments: empty,
    positions: empty, teams: empty,
  }
  const prisma = {
    ...tx, user: userTable('snapshot'), approval_route_versions: empty, requests: empty,
    company_settings: { findUnique: async () => null },
    $transaction: (run: (client: typeof tx) => Promise<unknown>, options: unknown) => {
      calls.push(structuredClone(options))
      return run(tx)
    },
  }
  const dependencies: Record<string, unknown> = {
    '@/lib/auth': { requireAdmin: async () => { calls.push('admin'); return 'admin' } },
    '@/lib/prisma': { default: prisma },
    '@/lib/clean-start-readiness': { verifyCleanStartReadiness },
    '@/lib/organization/assignments': { OrganizationValidationError },
    './company-setup': { companySetupFor },
  }
  const workspace = {} as typeof import('@/lib/organization/workspace-admin')
  createFixtureCompiler()('src/lib/organization/workspace-admin.ts').runInNewContext({
    exports: workspace, require: (name: string) => dependencies[name],
  })

  const snapshot = await workspace.getOrganizationWorkspaceData()
  assert.deepEqual(structuredClone(snapshot.users), users)
  assert.deepEqual(structuredClone(snapshot.unassignedUsers), [{ id: 'a', name: 'Ari', email: 'a@example.test' }])
  await assert.rejects(
    workspace.assignPerson({ userId: 'z', unitId: 'ops', positionId: 'staff', teamId: null }),
    /User is inactive/,
  )
  const query = { select: { id: true, name: true, email: true, role: true, isActive: true } }
  assert.deepEqual(calls, [
    'admin', ['snapshot', query],
    'admin', { isolationLevel: 'Serializable' }, ['transaction', query],
  ])
})
