import { Parser } from 'json2csv'
import { format } from 'date-fns'
import type { Prisma, request_activities as RequestActivity } from '@prisma/client'
import { unitPathNames } from '@/lib/unit-labels'
import type { OrganizationUnitNode } from '@/lib/organization/model'

/**
 * Activity with related user and request data (from audit query API)
 */
export type AuditActivityRecord = RequestActivity & {
  user: {
    id: string
    name: string
    email: string
  }
  request: {
    id: string
    title: string
    organizationUnitId: string | null
    status: string
  } | null
}

/**
 * CSV row structure for audit trail export
 * One row per activity with flat structure
 */
export interface AuditCSVRow {
  timestamp: string // ISO 8601
  timestampLocale: string // Formatted: "31/01/2025 2:30 PM"
  userId: string
  userName: string
  userEmail: string
  action: string
  requestId: string
  requestTitle: string
  fromStatus: string | null
  toStatus: string | null
  comments: string | null
}

/**
 * JSON export structure for audit trail
 * Grouped by request with nested arrays
 */
export interface AuditExportJSON {
  requestId: string
  requestTitle: string
  organizationUnitId: string | null
  unitPathNames: string[]
  createdAt: string
  status: string
  requester: {
    userId: string
    userName: string | null
    email: string | null
  }
  approvals: Array<{
    approvalId: string
    approverName: string | null
    requiredLevel: number | null
    status: string
    approvedAt: string | null
    comments: string | null
  }>
  files: Array<{
    fileId: string
    fileName: string
    uploadedBy: string | null
    uploadedAt: string
  }>
  activities: Array<{
    activityId: string
    timestamp: string
    timestampLocale: string
    userId: string
    userName: string
    action: string
    fromStatus: string | null
    toStatus: string | null
    comments: string | null
  }>
}

// The date range determines which requests qualify. Export their complete history.
export const AUDIT_SNAPSHOT_SELECT = {
  id: true,
  title: true,
  organizationUnitId: true,
  createdAt: true,
  status: true,
  requester: { select: { id: true, name: true, email: true } },
  approvals: {
    orderBy: { order: 'asc' },
    select: {
      id: true,
      approver: { select: { name: true } },
      order: true,
      status: true,
      approvedAt: true,
      comments: true,
    },
  },
  fileAttachments: {
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      fileName: true,
      uploadedBy: { select: { name: true } },
      createdAt: true,
    },
  },
  activities: {
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      createdAt: true,
      user: { select: { id: true, name: true } },
      action: true,
      fromStatus: true,
      toStatus: true,
      comments: true,
    },
  },
} as const satisfies Prisma.requestsSelect

export type RequestSnapshot = Prisma.requestsGetPayload<{ select: typeof AUDIT_SNAPSHOT_SELECT }>

/**
 * Generate CSV export from audit activity records
 * One row per action with flat structure
 *
 * @param activities - Array of audit activity records from query API
 * @returns CSV string with headers
 */
export function generateCSVExport(activities: AuditActivityRecord[]): string {
  // Convert activities to CSV rows
  const rows: AuditCSVRow[] = activities.map((activity) => ({
    timestamp: activity.createdAt.toISOString(),
    timestampLocale: format(activity.createdAt, 'dd/MM/yyyy h:mm a'),
    userId: activity.user.id,
    userName: activity.user.name,
    userEmail: activity.user.email,
    action: activity.action,
    requestId: activity.request?.id || 'SYSTEM',
    requestTitle: activity.request?.title || 'System Activity',
    fromStatus: activity.fromStatus || null,
    toStatus: activity.toStatus || null,
    comments: activity.comments || null,
  }))

  // Define CSV field order
  const fields = [
    'timestamp',
    'timestampLocale',
    'userId',
    'userName',
    'userEmail',
    'action',
    'requestId',
    'requestTitle',
    'fromStatus',
    'toStatus',
    'comments',
  ]

  // Generate CSV using json2csv with proper escaping
  const parser = new Parser({ fields })
  const csv = parser.parse(rows)

  return csv
}

/**
 * Generate JSON export from request snapshot
 * Grouped by request with nested arrays
 *
 * @param requests - Request snapshots with ordered audit history
 * @param units - Organization units used by unitPathNames (root-last)
 * @returns JSON string (formatted)
 */
export function generateJSONExport(
  requests: RequestSnapshot[],
  units: readonly OrganizationUnitNode[],
): string {
  // Convert requests to export format
  const exportData: AuditExportJSON[] = requests.map((request) => ({
    requestId: request.id,
    requestTitle: request.title,
    organizationUnitId: request.organizationUnitId,
    unitPathNames: request.organizationUnitId
      ? unitPathNames(units, request.organizationUnitId)
      : [],
    createdAt: request.createdAt.toISOString(),
    status: request.status,
    requester: {
      userId: request.requester.id,
      userName: request.requester.name || null,
      email: request.requester.email || null,
    },
    approvals: request.approvals.map((approval) => ({
      approvalId: approval.id,
      approverName: approval.approver?.name || null,
      requiredLevel: approval.order,
      status: approval.status,
      approvedAt: approval.approvedAt?.toISOString() || null,
      comments: approval.comments || null,
    })),
    files: request.fileAttachments.map((file) => ({
      fileId: file.id,
      fileName: file.fileName,
      uploadedBy: file.uploadedBy.name || null,
      uploadedAt: file.createdAt.toISOString(),
    })),
    activities: request.activities.map((activity) => ({
      activityId: activity.id,
      timestamp: activity.createdAt.toISOString(),
      timestampLocale: format(activity.createdAt, 'dd/MM/yyyy h:mm a'),
      userId: activity.user.id,
      userName: activity.user.name,
      action: activity.action,
      fromStatus: activity.fromStatus || null,
      toStatus: activity.toStatus || null,
      comments: activity.comments || null,
    })),
  }))

  // Format JSON with 2-space indentation
  return JSON.stringify(exportData, null, 2)
}
