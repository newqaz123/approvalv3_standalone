'use client'

import type { CSSProperties } from 'react'
import { useTranslations } from '@/lib/i18n/client'
import { Check, X } from 'lucide-react'
import type { WorkflowPipelineSegment } from '@/types/analytics'
import {
  buildWorkflowPipelineView,
  type PipelineStageView,
  type WorkflowPipelineView,
} from '@/lib/workflow-pipeline'
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card'
import { PIPELINE_STAGE_COLORS } from '@/components/analytics/chart-utils'
import { cn } from '@/lib/utils'

interface WorkflowPipelineChartProps {
  data: WorkflowPipelineSegment[]
}

function RequestList({ stage }: { stage: PipelineStageView }) {
  const t = useTranslations()
  return (
    <div>
      <div className="mb-1.5 flex items-baseline gap-1.5 text-xs">
        <span className="font-semibold">{stage.fullLabel}</span>
        <span className="text-muted-foreground">· {stage.count}</span>
      </div>
      {stage.count === 0 || stage.previews.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t('analytics.noOpenRequests')}</p>
      ) : (
        <ul className="space-y-0.5">
          {stage.previews.map((item) => (
            <li key={item.id} className="truncate text-xs">
              {item.title || t('insights.untitled')}
            </li>
          ))}
          {stage.moreCount > 0 && (
            <li className="text-xs text-muted-foreground">{t('insights.more', { count: stage.moreCount })}</li>
          )}
        </ul>
      )}
    </div>
  )
}

function ExitChip({
  stage,
  tone,
}: {
  stage: PipelineStageView
  tone: 'success' | 'muted'
}) {
  const Icon = tone === 'success' ? Check : X
  return (
    <HoverCard openDelay={150} closeDelay={80}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex h-[26px] items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium',
            tone === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
              : 'border-rose-200 bg-rose-50 text-rose-700',
          )}
        >
          <Icon className="h-3.5 w-3.5" />
          {stage.shortLabel} {stage.count}
        </button>
      </HoverCardTrigger>
      <HoverCardContent className="w-56 p-3" side="bottom" align="end">
        <RequestList stage={stage} />
      </HoverCardContent>
    </HoverCard>
  )
}

export function WorkflowPipelineExits({ view }: { view: WorkflowPipelineView }) {
  const t = useTranslations()
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <ExitChip stage={view.completed} tone="success" />
      <ExitChip stage={view.cancelled} tone="muted" />
      <span className="inline-flex h-[26px] items-center rounded-full bg-muted px-2.5 text-xs font-medium">
        {t('analytics.inFlight', { count: view.inFlightTotal })}
      </span>
    </div>
  )
}

function stageBarClass(stage: PipelineStageView) {
  return cn(
    'flex h-8 w-[var(--stage-width)] min-w-10 items-center justify-center rounded-lg text-xs font-semibold tabular-nums sm:w-full',
    stage.count === 0
      ? 'border border-dashed border-border bg-muted/40 text-muted-foreground'
      : cn(PIPELINE_STAGE_COLORS[stage.step] ?? 'bg-blue-500', 'text-white'),
  )
}

export function WorkflowPipelineChart({ data }: WorkflowPipelineChartProps) {
  const t = useTranslations()
  if (!data || data.length === 0) {
    return (
      <div className="flex h-[120px] items-center justify-center text-sm text-muted-foreground">
        {t('analytics.pipelineEmpty')}
      </div>
    )
  }

  const view = buildWorkflowPipelineView(data)
  const lastIndex = view.inFlight.length - 1
  const peakCount = Math.max(...view.inFlight.map(stage => stage.count))

  return (
    <div>
      <div className="grid gap-2 sm:flex sm:gap-1">
        {view.inFlight.map((stage, index) => (
          <div
            key={stage.step}
            className="grid grid-cols-[5rem_minmax(0,1fr)] items-center sm:flex sm:min-w-[4.5rem] sm:basis-0 sm:flex-col"
            style={{
              // Phones compare bars vertically. Wider screens share one strip.
              '--stage-width': peakCount ? `${(stage.count / peakCount) * 100}%` : '100%',
              flexGrow: stage.flexGrow,
            } as CSSProperties}
          >
            <HoverCard openDelay={150} closeDelay={80}>
              <HoverCardTrigger asChild>
                <button
                  type="button"
                  className={stageBarClass(stage)}
                  aria-label={t('analytics.pipelineOpenCount', { status: stage.fullLabel, count: stage.count })}
                >
                  {stage.count}
                </button>
              </HoverCardTrigger>
              <HoverCardContent
                className="w-56 p-3"
                side="top"
                align={index === 0 ? 'start' : index >= lastIndex - 1 ? 'end' : 'center'}
              >
                <RequestList stage={stage} />
              </HoverCardContent>
            </HoverCard>
            <span className="text-xs font-medium leading-tight max-sm:order-first sm:mt-2 sm:text-center">{stage.shortLabel}</span>
          </div>
        ))}
      </div>
      {view.bottleneck && (
        <p className="mt-2 text-xs text-muted-foreground">
          {t('analytics.pipelinePeak', { status: view.bottleneck.label })}
        </p>
      )}
    </div>
  )
}
