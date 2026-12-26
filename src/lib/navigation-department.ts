import { isActorSolutionWorker, type SolutionWorkActorDb } from './solution-work-actor'
import { unitPathNames } from './unit-labels'

export async function loadNavigationDepartment(db: SolutionWorkActorDb, userId: string) {
  const unitIds = await db.findActiveAssignmentUnitIds(userId)
  const id = unitIds[0]
  if (!id) return { id: null, name: null, unitPathNames: [], canWorkOnSolutions: false }

  const units = await db.findUnits()
  const names = unitPathNames(units, id)
  // Compute the label and eligibility from the same request-local snapshot.
  // Keep the standard active-user check and inherited solution-work rules.
  const canWorkOnSolutions = await isActorSolutionWorker({
    findUser: actorId => db.findUser(actorId),
    findActiveAssignmentUnitIds: async () => unitIds,
    findUnits: async () => units,
  }, userId)

  return { id, name: names[0] ?? null, unitPathNames: names, canWorkOnSolutions }
}
