import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth-config'
import prisma from '@/lib/prisma'
import { loadNavigationDepartment } from '@/lib/navigation-department'
import { createSolutionWorkActorDb } from '@/lib/solution-work-actor'

export async function GET() {
  try {
    const session = await auth()

    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const department = await loadNavigationDepartment(createSolutionWorkActorDb(prisma), session.user.id)
    return NextResponse.json(department)
  } catch (error) {
    console.error('Failed to fetch user unit:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
