import type { OrganizationUnitNode } from './model'

type SetupUnit = Pick<OrganizationUnitNode, 'id' | 'name' | 'parentId' | 'isActive'>

export type CompanySetup =
  | { kind: 'create' }
  | { kind: 'restore'; unitId: string; name: string }
  | { kind: 'conflict' }

/** Never guess which archived tree to restore or replace a configured company. */
export function companySetupFor(
  units: readonly SetupUnit[],
  configuredRootId: string | null,
): CompanySetup | undefined {
  const roots = units.filter((unit) => unit.parentId === null)
  if (roots.some((unit) => unit.isActive)) return undefined
  if (!units.length && configuredRootId === null) return { kind: 'create' }
  const company = configuredRootId !== null
    ? roots.find((unit) => unit.id === configuredRootId)
    : roots.length === 1 ? roots[0] : undefined
  if (!company) return { kind: 'conflict' }
  return { kind: 'restore', unitId: company.id, name: company.name }
}

type SetupInput = { kind: 'create'; name: string } | { kind: 'restore'; unitId: string }

export async function setupCompany(input: SetupInput) {
  const { requireAdmin } = await import('@/lib/auth')
  const adminId = await requireAdmin()
  if (!adminId) throw new Error('Admin authorization is required for organization actions')

  const { default: prisma } = await import('@/lib/prisma')
  const { revalidatePath } = await import('next/cache')
  let saved = false
  try {
    saved = await prisma.$transaction(async (tx) => {
      // Recheck the offered action inside the write. A stale form must never
      // restore a different company or overwrite another admin's setup.
      const units = await tx.organization_units.findMany({
        select: { id: true, name: true, parentId: true, isActive: true },
      })
      const settings = await tx.company_settings.findUnique({ where: { id: 'default' } })
      const setup = companySetupFor(units, settings?.rootUnitId ?? null)
      let company: { id: string; name: string }
      if (setup?.kind === 'create' && input.kind === 'create') {
        const name = typeof input.name === 'string' ? input.name.trim() : ''
        if (!name) throw new Error('Company name is required')
        company = await tx.organization_units.create({
          data: { name, parentId: null },
        })
      } else if (setup?.kind === 'restore' && input.kind === 'restore' && input.unitId === setup.unitId) {
        company = await tx.organization_units.update({
          where: { id: setup.unitId },
          data: { isActive: true },
        })
      } else {
        return false
      }
      if (!settings) {
        await tx.company_settings.create({
          data: { id: 'default', rootUnitId: company.id, name: company.name },
        })
      }
      await tx.request_activities.create({
        data: {
          userId: adminId,
          action: input.kind === 'create' ? 'company_created' : 'company_restored',
          comments: `Company ${company.id} "${company.name}"`,
        },
      })
      return true
    }, { isolationLevel: 'Serializable' })
  } catch (error) {
    // Another admin may have won the unique root / settings race. Reload
    // the current state instead of prompting them to create a second root.
    if (!(error instanceof Error && 'code' in error && (error.code === 'P2002' || error.code === 'P2034'))) {
      throw error
    }
  }
  revalidatePath('/admin/organization')
  return { saved }
}
