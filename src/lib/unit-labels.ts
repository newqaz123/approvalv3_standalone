// Clean-start unit display and subtree filters (Plan B Task 12).
// unitPathNames is root-last: [unit, parent, ..., root].
import { createAncestorPathResolver, descendantUnitIds } from '@/lib/organization/hierarchy'
import type { OrganizationUnitNode } from '@/lib/organization/model'

export function createUnitPathNamesResolver(units: readonly OrganizationUnitNode[]) {
  return createAncestorPathResolver(units, (unit) => unit.name)
}

export function unitPathNames(units: readonly OrganizationUnitNode[], unitId: string): string[] {
  return createUnitPathNamesResolver(units)(unitId)
}

export function buildUnitSubtreeRequestFilter(
  units: readonly OrganizationUnitNode[],
  unitId: string,
): { organizationUnitId: { in: string[] } } {
  return { organizationUnitId: { in: descendantUnitIds(units, unitId) } }
}
