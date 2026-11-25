import { createTranslator } from '@/lib/i18n/messages'
import { getRequestLocale } from '@/lib/i18n/server'
import { Suspense } from 'react'
import { RequestsListClient } from '@/components/requests/requests-list-client'
import { RequestDeepLinkModal } from '@/components/requests/request-deep-link-modal'
import { requireAdmin } from '@/lib/auth'
import { getMyRequests, getRequestFilterOptions } from '@/server-actions/requests'

interface RequestsPageProps {
  searchParams: Promise<{ requestId?: string }>
}

async function RequestsList() {
  const [requests, filterOptions, adminUserId] = await Promise.all([
    // Default to the no-WR filter so the server-rendered first page already
    // matches the client default ("Show only no WR" enabled) and there is no
    // unfiltered first render. Keep in sync with DEFAULT_WR_FILTER in
    // request-filters.tsx (cannot be imported here: it is a client module).
    getMyRequests({ wrStatus: 'not-received' }),
    getRequestFilterOptions(),
    requireAdmin(),
  ])

  return (
    <RequestsListClient
      initialRequests={requests as any}
      canArchive={Boolean(adminUserId)}
      departments={filterOptions.departments}
      requesters={filterOptions.requesters}
    />
  )
}

export default async function RequestsPage({ searchParams }: RequestsPageProps) {
  const t = createTranslator(await getRequestLocale())
  const { requestId } = await searchParams

  return (
    <>
      <RequestDeepLinkModal requestId={requestId} returnTo="/requests" />
      {requestId ? (
        <RequestsList />
      ) : (
        <Suspense fallback={<div>{t('requests.loading')}</div>}>
          <RequestsList />
        </Suspense>
      )}
    </>
  )
}
