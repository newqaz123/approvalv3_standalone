'use client'

import type { Translator } from '@/lib/i18n/messages'
import { useTranslations } from '@/lib/i18n/client'
import { Trophy } from 'lucide-react'
import type { DepartmentApprovalSpeed } from '@/types/analytics'
import { cn } from '@/lib/utils'

interface DepartmentSpeedChartProps {
  data: DepartmentApprovalSpeed[]
}

const STEP_CONFIG = [
  { key: 'avgImprovementHours' as const, labelKey: 'analytics.metric.improvementApproval' as const, color: 'bg-blue-500', textColor: 'text-blue-600', dotColor: 'bg-blue-500' },
  { key: 'avgEngineeringHours' as const, labelKey: 'analytics.metric.engineering' as const, color: 'bg-amber-500', textColor: 'text-amber-600', dotColor: 'bg-amber-500' },
  { key: 'avgFinalApprovalHours' as const, labelKey: 'analytics.metric.finalApproval' as const, color: 'bg-emerald-500', textColor: 'text-emerald-600', dotColor: 'bg-emerald-500' },
]

function formatDuration(hours: number, t: Translator): string {
  if (hours === 0) return '—'
  if (hours < 1) return t('insights.duration.minute', { value: Math.round(hours * 60) })
  if (hours < 24) return t('insights.duration.hour', { value: hours.toFixed(1) })
  const days = hours / 24
  return t('insights.duration.day', { value: days.toFixed(1) })
}

/**
 * Department Approval Speed - Stacked Racing Track Chart
 * Shows per-department avg approval speed with step-level breakdown
 * Steps: Improvement Approval → Engineering → Final Approval
 * Departments sorted fastest → slowest
 */
export function DepartmentSpeedChart({ data }: DepartmentSpeedChartProps) {
  const t = useTranslations()
  if (data.length === 0) {
    return (
      <div className="flex h-[200px] items-center justify-center text-muted-foreground text-sm">
        {t('analytics.departmentSpeedEmpty')}
      </div>
    )
  }

  const maxHours = Math.max(...data.map((d) => d.avgHours))

  return (
    <div className="space-y-4">
      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
        {STEP_CONFIG.map((step) => (
          <span key={step.key} className="flex items-center gap-1.5">
            <span className={cn('inline-block h-2.5 w-2.5 rounded-sm', step.dotColor)} />
            <span className="text-muted-foreground">{t(step.labelKey)}</span>
          </span>
        ))}
      </div>

      {/* Racing lanes */}
      <div className="space-y-3">
        {data.map((dept, index) => {
          const totalPct = maxHours > 0 ? (dept.avgHours / maxHours) * 100 : 0
          const isFirst = index === 0
          const departmentName = dept.isUnnamed ? t('requests.unknown') : dept.name

          // Calculate each step's proportion within this department's total bar
          const stepSegments = STEP_CONFIG.map((step) => {
            const hours = dept[step.key]
            const pct = dept.avgHours > 0 ? (hours / dept.avgHours) * totalPct : 0
            return { ...step, hours, pct }
          })

          return (
            <div key={dept.name} className="group">
              {/* Lane row */}
              <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:grid-cols-[auto_7rem_minmax(0,1fr)_4rem]">
                {/* Position */}
                <div
                  className={cn(
                    'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                    isFirst
                      ? 'bg-amber-100 text-amber-700'
                      : 'bg-muted text-muted-foreground'
                  )}
                >
                  {isFirst ? <Trophy className="h-3.5 w-3.5" /> : index + 1}
                </div>

                {/* Department name */}
                <span className="text-sm font-medium [overflow-wrap:anywhere] sm:truncate" title={departmentName}>
                  {departmentName}
                </span>

                {/* Stacked track bar */}
                <div className="relative h-5 overflow-hidden rounded-full bg-muted/40 max-sm:col-span-full max-sm:row-start-2 sm:h-7">
                  {/* Grid lines */}
                  {[25, 50, 75].map((pct) => (
                    <div
                      key={pct}
                      className="absolute top-0 bottom-0 w-px bg-muted-foreground/10 z-[1]"
                      style={{ left: `${pct}%` }}
                    />
                  ))}

                  {/* Stacked segments */}
                  <div className="flex h-full" style={{ width: `${Math.max(totalPct, 6)}%` }}>
                    {stepSegments.map((seg) => {
                      if (seg.pct <= 0) return null
                      // Each segment's width is its proportion of the total bar width
                      const segWidthInBar = dept.avgHours > 0
                        ? (seg.hours / dept.avgHours) * 100
                        : 0
                      return (
                        <div
                          key={seg.key}
                          className={cn('h-full first:rounded-l-full last:rounded-r-full', seg.color)}
                          style={{ width: `${segWidthInBar}%` }}
                          title={`${t(seg.labelKey)}: ${formatDuration(seg.hours, t)}`}
                        />
                      )
                    })}
                  </div>
                </div>

                {/* Total time label */}
                <div className="text-right">
                  <span className="text-sm font-semibold tabular-nums">
                    {formatDuration(dept.avgHours, t)}
                  </span>
                </div>
              </div>

              {/* Step detail on hover */}
              <div className="mt-1 hidden flex-wrap items-center gap-x-3 gap-y-1 text-[11px] group-hover:flex sm:pl-[160px] sm:pr-[76px]">
                {stepSegments.map((seg) => (
                  <span key={seg.key} className={cn('flex items-center gap-1', seg.textColor)}>
                    <span className={cn('h-1.5 w-1.5 rounded-full', seg.dotColor)} />
                    {t(seg.labelKey)}: <span className="font-semibold">{formatDuration(seg.hours, t)}</span>
                  </span>
                ))}
                <span className="text-muted-foreground ml-auto">{t('analytics.completedCount', { count: dept.completedCount })}</span>
              </div>
            </div>
          )
        })}
      </div>

      {/* Scale */}
      <div className="flex justify-between whitespace-nowrap text-[11px] tabular-nums text-muted-foreground sm:pl-[160px] sm:pr-[76px]">
        <span>0</span>
        <span className="hidden sm:inline">{formatDuration(maxHours * 0.25, t)}</span>
        <span>{formatDuration(maxHours * 0.5, t)}</span>
        <span className="hidden sm:inline">{formatDuration(maxHours * 0.75, t)}</span>
        <span>{formatDuration(maxHours, t)}</span>
      </div>
    </div>
  )
}
