'use server'
import prisma from '@/lib/prisma'
import { requireAdmin } from '@/lib/auth'

/**
 * Query options for paginated audit trail queries
 */
export interface AuditQueryOptions {
  skip?: number
  take?: number
  dateFrom?: Date
  dateTo?: Date
}

/**
 * Return the full audit trail newest first, or just one activity ID when
 * checking for history before loading the JSON snapshot.
 */
export function getAuditTrailForRequest(requestId: string, projection: 'existence'): Promise<{ id: string } | null>
export function getAuditTrailForRequest(requestId: string): ReturnType<typeof listRequestActivities>
export async function getAuditTrailForRequest(requestId: string, projection?: 'existence') {
  // Privileged admin audit: ordinary request visibility and list exclusions are not applied.
  const adminUserId = await requireAdmin()
  if (!adminUserId) {
    throw new Error('Unauthorized - Admin access required')
  }

  const where = { requestId }
  if (projection === 'existence') {
    return prisma.request_activities.findFirst({ where, select: { id: true } })
  }

  return listRequestActivities(where)
}

async function listRequestActivities(where: { requestId: string }) {
  return prisma.request_activities.findMany({
    where,
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      request: {
        select: {
          id: true,
          title: true,
          organizationUnitId: true,
          status: true,
        },
      },
    },
    orderBy: {
      createdAt: 'desc',
    },
  })
}

/**
 * Get audit trail for a date range
 * Returns RequestActivity records within the specified date range
 * Supports pagination for large result sets
 *
 * @param startDate - Start of date range (inclusive)
 * @param endDate - End of date range (inclusive)
 * @param options - Optional pagination (skip, take)
 * @returns Array of activity records ordered by createdAt DESC (newest first)
 * @throws Error if not authenticated or not admin
 */
export async function getAuditTrailForDateRange(
  startDate: Date,
  endDate: Date,
  options?: AuditQueryOptions
) {
  // Admin-only access
  const adminUserId = await requireAdmin()
  if (!adminUserId) {
    throw new Error('Unauthorized - Admin access required')
  }

  const activities = await prisma.request_activities.findMany({
    where: {
      createdAt: {
        gte: startDate,
        lte: endDate,
      },
    },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
        },
      },
      request: {
        select: {
          id: true,
          title: true,
          organizationUnitId: true,
          status: true,
        },
      },
    },
    orderBy: {
      createdAt: 'desc',
    },
    take: options?.take || 100,
    skip: options?.skip || 0,
  })

  return activities
}
