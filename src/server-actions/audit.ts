'use server'
import type { Prisma } from '@prisma/client'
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
 * Get audit trail for a specific request
 * Returns all RequestActivity records for the request with related user and request data
 *
 * @param requestId - ID of the request to query
 * @returns Array of activity records ordered by createdAt DESC (newest first)
 * @throws Error if not authenticated or not admin
 */
export async function getAuditTrailForRequest(requestId: string) {
  // Privileged admin audit: ordinary request visibility and list exclusions are not applied.
  const adminUserId = await requireAdmin()
  if (!adminUserId) {
    throw new Error('Unauthorized - Admin access required')
  }

  const activities = await prisma.request_activities.findMany({
    where: {
      requestId: requestId,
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
  })

  return activities
}

const rangeInclude = {
  user: { select: { id: true, name: true, email: true } },
  request: { select: { id: true, title: true, organizationUnitId: true, status: true } },
} as const
type RangeActivity = Prisma.request_activitiesGetPayload<{ include: typeof rangeInclude }>

/**
 * Get audit trail for a date range
 * Returns RequestActivity records within the specified date range
 * Supports pagination for large result sets
 *
 * @param startDate - Start of date range (inclusive)
 * @param endDate - End of date range (inclusive)
 * @param options - Optional pagination (skip, take)
 * @param mode - JSON exports load users later with the complete request snapshots
 * @returns Array of activity records ordered by createdAt DESC (newest first)
 * @throws Error if not authenticated or not admin
 */
export function getAuditTrailForDateRange(
  startDate: Date, endDate: Date, options: AuditQueryOptions, mode: 'json'
): Promise<Omit<RangeActivity, 'user'>[]>
export function getAuditTrailForDateRange(
  startDate: Date, endDate: Date, options?: AuditQueryOptions
): Promise<RangeActivity[]>
export async function getAuditTrailForDateRange(
  startDate: Date,
  endDate: Date,
  options?: AuditQueryOptions,
  mode?: 'json'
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
    // Keep the same activity columns and request relation at the export cutoff.
    include: mode === 'json' ? { request: rangeInclude.request } : rangeInclude,
    orderBy: {
      createdAt: 'desc',
    },
    take: options?.take || 100,
    skip: options?.skip || 0,
  })

  return activities
}
