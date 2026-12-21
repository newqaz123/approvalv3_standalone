'use client'

import { useTranslations } from '@/lib/i18n/client'
import { useState, useEffect, useCallback, useMemo } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import type { AnalyticsData, AnalyticsFilters, DateRangePreset } from '@/types/analytics'
import { getAnalyticsData } from '@/server-actions/analytics'
import { SummaryCards } from '@/components/analytics/summary-cards'
import { FilterControls } from '@/components/analytics/filter-controls'
import { BottleneckAlerts } from '@/components/analytics/bottleneck-alerts'
import { Skeleton } from '@/components/ui/skeleton'
import { BarChart3, Building2, Clock, Activity, AlertTriangle, Wrench, Flag } from 'lucide-react'
import { cn } from '@/lib/utils'

// Dynamic imports for heavy chart components
const EngineeringResolutionTrendChart = dynamic(
  () => import('@/components/analytics/engineering-resolution-trend-chart').then(mod => ({ default: mod.EngineeringResolutionTrendChart })),
  { loading: () => <Skeleton className="h-[280px] w-full rounded-lg" /> }
)

import { WorkflowPipelineChart, WorkflowPipelineExits } from '@/components/analytics/workflow-pipeline-chart'
import { buildWorkflowPipelineView } from '@/lib/workflow-pipeline'

const DepartmentBreakdownChart = dynamic(
  () => import('@/components/analytics/department-breakdown-chart').then(mod => ({ default: mod.DepartmentBreakdownChart })),
  { loading: () => <Skeleton className="h-[200px] w-full rounded-lg" /> }
)

const TimeMetricsChart = dynamic(
  () => import('@/components/analytics/time-metrics-chart').then(mod => ({ default: mod.TimeMetricsChart })),
  { loading: () => <Skeleton className="h-[200px] w-full rounded-lg" /> }
)

const EngineeringMetricsPanel = dynamic(
  () => import('@/components/analytics/engineering-metrics').then(mod => ({ default: mod.EngineeringMetricsPanel })),
  { loading: () => <Skeleton className="h-[300px] w-full rounded-lg" /> }
)

const DepartmentSpeedChart = dynamic(
  () => import('@/components/analytics/department-speed-chart').then(mod => ({ default: mod.DepartmentSpeedChart })),
  { loading: () => <Skeleton className="h-[250px] w-full rounded-lg" /> }
)

interface AnalyticsPageProps {
  initialData: AnalyticsData
  filters: {
    departments: Array<{ id: string; name: string }>
    users: Array<{ id: string; name: string }>
  }
  userId: string
}

/**
 * Section card wrapper with consistent styling
 */
function SectionCard({
  title,
  subtitle,
  icon: Icon,
  actions,
  children,
  className,
}: {
  title: string
  subtitle?: string
  icon: React.ComponentType<{ className?: string }>
  actions?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('min-w-0 rounded-xl border bg-card shadow-sm', className)}>
      <div className="flex flex-wrap items-start justify-between gap-2 border-b px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-start gap-2">
          <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">{title}</h2>
            {subtitle && (
              <p className="mt-0.5 text-xs font-normal text-muted-foreground">{subtitle}</p>
            )}
          </div>
        </div>
        {actions}
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </div>
  )
}

export function AnalyticsPage({ initialData, filters, userId }: AnalyticsPageProps) {
  const t = useTranslations()
  const router = useRouter()
  const searchParams = useSearchParams()
  const [data, setData] = useState(initialData)
  const [hasError, setHasError] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isInitialLoad, setIsInitialLoad] = useState(true)
  const pipelineView = useMemo(() => buildWorkflowPipelineView(data.pipeline), [data.pipeline])

  const getActiveFilters = useCallback((): AnalyticsFilters => {
    const dateRange = searchParams.get('dateRange')
    const validDateRange: DateRangePreset =
      dateRange === '7days' || dateRange === '30days' || dateRange === '90days' || dateRange === 'all'
        ? dateRange
        : '30days'

    return {
      dateRange: validDateRange,
      unitId: searchParams.get('unitId') || undefined,
      status: searchParams.get('status') || undefined,
      requesterId: searchParams.get('requesterId') || undefined,
    }
  }, [searchParams])

  // Mark initial load as complete after first render
  useEffect(() => {
    setIsInitialLoad(false)
  }, [])

  /**
   * Handle filter changes
   * Fetches new analytics data based on applied filters
   * Updates URL search params for persistent, shareable state
   */
  async function handleFilterChange(newFilters: AnalyticsFilters) {
    setIsLoading(true)
    setHasError(false)
    try {
      const newData = await getAnalyticsData(newFilters)
      setData(newData)

      // Update URL with new filter params
      const params = new URLSearchParams()
      params.set('dateRange', newFilters.dateRange)
      if (newFilters.unitId) {
        params.set('unitId', newFilters.unitId)
      }
      if (newFilters.status) {
        params.set('status', newFilters.status)
      }
      if (newFilters.requesterId) {
        params.set('requesterId', newFilters.requesterId)
      }

      router.push(`/analytics?${params.toString()}`)
    } catch (error) {
      setHasError(true)
      console.error('Failed to fetch analytics data:', error)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    const handleRequestDataChanged = async () => {
      try {
        const freshData = await getAnalyticsData(getActiveFilters())
        setData(freshData)
        setHasError(false)
      } catch (error) {
        setHasError(true)
        console.error('Failed to refresh analytics data:', error)
      }
    }

    window.addEventListener('approvalapp:request-data-changed', handleRequestDataChanged)
    return () => {
      window.removeEventListener('approvalapp:request-data-changed', handleRequestDataChanged)
    }
  }, [getActiveFilters])

  // Redirect if not authenticated
  if (!userId) {
    router.push('/sign-in')
    return null
  }

  const showSkeleton = isLoading && !isInitialLoad

  return (
    <div className="w-full py-6 space-y-6">
      {/* Page header + filters */}
      <div className="space-y-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-bold tracking-tight">{t('nav.analytics')}</h1>
          <p className="text-sm text-muted-foreground">
            {t('analytics.intro')}
          </p>
        </div>
        <FilterControls filters={filters} onFilterChange={handleFilterChange} />
      </div>

      {hasError && <p role="alert" className="text-sm text-destructive">{t('analytics.error.load')}</p>}

      {/* Loading indicator */}
      {showSkeleton && (
        <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          {t('analytics.updating')}
        </div>
      )}

      {/* Main content */}
      {!data ? (
        <div className="text-center py-12 text-muted-foreground">
          {t('analytics.noData')}
        </div>
      ) : (
        <>
          {/* Row 1: KPI Summary Cards */}
          {showSkeleton ? (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-[120px] rounded-xl" />
              ))}
            </div>
          ) : (
            <SummaryCards summary={data.summary} trends={data.trends} />
          )}

          {/* Row 2: Engineering Resolution Trend (wide) + Department Breakdown (side) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <SectionCard
              title={t('analytics.trend')}
              subtitle={t('analytics.trendIntro')}
              icon={Activity}
              className="lg:col-span-2"
            >
              {showSkeleton ? (
                <Skeleton className="h-[280px] w-full rounded-lg" />
              ) : (
                <EngineeringResolutionTrendChart data={data.engineeringResolutionTrend} />
              )}
            </SectionCard>

            <SectionCard title={t('analytics.byDepartment')} icon={Building2}>
              {showSkeleton ? (
                <Skeleton className="h-[200px] w-full rounded-lg" />
              ) : (
                <DepartmentBreakdownChart data={data.departments} />
              )}
            </SectionCard>
          </div>

          {/* Row 3: Engineering KPIs (wide) + Approval Speed (side) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <SectionCard
              title={t('analytics.engineeringTime')}
              icon={Wrench}
              className="lg:col-span-2"
            >
              {showSkeleton ? (
                <Skeleton className="h-[300px] w-full rounded-lg" />
              ) : (
                <EngineeringMetricsPanel data={data.engineeringMetrics} />
              )}
            </SectionCard>

            <SectionCard title={t('analytics.approvalSpeed')} icon={Clock}>
              {showSkeleton ? (
                <Skeleton className="h-[200px] w-full rounded-lg" />
              ) : (
                <TimeMetricsChart data={data.timeMetrics} />
              )}
            </SectionCard>
          </div>

          {/* Row 4: Department Speed Racing Track */}
          <SectionCard title={t('analytics.departmentSpeed')} icon={Flag}>
            {showSkeleton ? (
              <Skeleton className="h-[250px] w-full rounded-lg" />
            ) : (
              <DepartmentSpeedChart data={data.departmentSpeeds} />
            )}
          </SectionCard>

          {/* Row 5: Workflow Pipeline */}
          <SectionCard
            title={t('analytics.pipeline')}
            subtitle={t('analytics.pipelineIntro')}
            icon={BarChart3}
            actions={
              data.pipeline.length > 0 ? <WorkflowPipelineExits view={pipelineView} /> : null
            }
          >
            {showSkeleton ? (
              <Skeleton className="h-[160px] w-full rounded-lg" />
            ) : (
              <WorkflowPipelineChart data={data.pipeline} />
            )}
          </SectionCard>

          {/* Row 6: Bottleneck Alerts */}
          <SectionCard title={t('analytics.bottlenecks')} icon={AlertTriangle}>
            {showSkeleton ? (
              <Skeleton className="h-[80px] w-full rounded-lg" />
            ) : (
              <BottleneckAlerts data={data.bottlenecks} />
            )}
          </SectionCard>
        </>
      )}
    </div>
  )
}
