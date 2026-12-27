'use client'

import { useState, useEffect, useCallback, useRef } from 'react'
import { RequestTable, RequestListRow } from './request-table'
import { DEFAULT_WR_FILTER, RequestFilters } from './request-filters'
import type { GetRequestsFilters } from '@/server-actions/requests'

interface RequestsListWithFiltersProps {
  initialRequests: RequestListRow[]
  canArchive: boolean
  departments: Array<{ id: string; name: string }>
  requesters: Array<{ id: string; name: string }>
  refreshSignal?: number
  onFiltersChange?: (filters: GetRequestsFilters) => void
}

export function RequestsListWithFilters({
  initialRequests,
  canArchive,
  departments,
  requesters,
  refreshSignal = 0,
  onFiltersChange,
}: RequestsListWithFiltersProps) {
  const [requests, setRequests] = useState<RequestListRow[]>(initialRequests)
  const filtersRef = useRef<GetRequestsFilters>({ wrStatus: DEFAULT_WR_FILTER })
  const [isLoading, setIsLoading] = useState(false)
  const fetchVersion = useRef(0)
  const previousServerData = useRef({ initialRequests, refreshSignal })

  const buildSearchParams = (activeFilters: GetRequestsFilters) => {
    const params = new URLSearchParams()
    const { wrStatus, ...remainingFilters } = activeFilters

    Object.entries(remainingFilters).forEach(([key, value]) => {
      if (!value) return

      if (Array.isArray(value)) {
        value.forEach((item) => params.append(key, item))
        return
      }

      params.set(key, String(value))
    })

    if (wrStatus) {
      params.set('wrStatus', wrStatus)
    }

    return params
  }

  const refreshData = useCallback(async () => {
    const version = ++fetchVersion.current
    setIsLoading(true)
    try {
      const response = await fetch('/api/requests?' + buildSearchParams(filtersRef.current), {
        cache: 'no-store',
      })
      if (response.ok && version === fetchVersion.current) {
        const data = await response.json()
        if (version === fetchVersion.current) setRequests(data)
      }
    } catch (error) {
      console.error('Failed to refresh requests:', error)
    } finally {
      if (version === fetchVersion.current) setIsLoading(false)
    }
  }, [])

  const handleFilterChange = (newFilters: GetRequestsFilters) => {
    filtersRef.current = newFilters
    onFiltersChange?.(newFilters)
    void refreshData()
  }

  const handleArchived = useCallback((requestId: string) => {
    setRequests((current) => current.filter((request) => request.id !== requestId))
    void refreshData()
  }, [refreshData])

  useEffect(() => {
    const previous = previousServerData.current
    if (previous.initialRequests === initialRequests && previous.refreshSignal === refreshSignal) return
    previousServerData.current = { initialRequests, refreshSignal }
    // Revalidation returns the server's default list, not the active filter results.
    void refreshData()
  }, [initialRequests, refreshSignal, refreshData])

  useEffect(() => {
    window.addEventListener('approvalapp:request-data-changed', refreshData)
    return () => {
      window.removeEventListener('approvalapp:request-data-changed', refreshData)
    }
  }, [refreshData])

  return (
    <div className="space-y-4">
      <RequestFilters
        departments={departments}
        requesters={requesters}
        onFilterChange={handleFilterChange}
      />

      {/* Keep the table mounted while loading: it owns the open request modal,
          and unmounting it would close the modal on every refresh. */}
      <div
        aria-busy={isLoading}
        className={isLoading ? 'opacity-60 transition-opacity' : 'transition-opacity'}
      >
        <RequestTable
          initialData={requests}
          onDataRefresh={refreshData}
          canArchive={canArchive}
          onArchived={handleArchived}
        />
      </div>
    </div>
  )
}
