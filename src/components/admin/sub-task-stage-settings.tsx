'use client'

import { useEffect, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { GripVertical, MoreHorizontal, Plus, Power, RotateCcw, Save, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  activateSubTaskStage,
  createSubTaskStage,
  deactivateSubTaskStage,
  deleteSubTaskStage,
  updateSubTaskStage,
} from '@/server-actions/sub-task-stages'
import { useTranslations } from '@/lib/i18n/client'

interface SubTaskStage {
  id: string
  name: string
  sortOrder: number
  isDefault: boolean
  isOthers: boolean
  isActive: boolean
}

interface SubTaskStageSettingsProps {
  initialStages: SubTaskStage[]
}

export function SubTaskStageSettings({ initialStages }: SubTaskStageSettingsProps) {
  const t = useTranslations()
  const router = useRouter()
  const [stages, setStages] = useState(initialStages)
  const [draftNames, setDraftNames] = useState<Record<string, string>>({})
  const [newName, setNewName] = useState('')
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [isCreating, startCreating] = useTransition()

  useEffect(() => {
    setStages(initialStages)
  }, [initialStages])

  const updateLocalStage = (id: string, patch: Partial<SubTaskStage>) => {
    setStages((current) => current.map((stage) => (
      stage.id === id ? { ...stage, ...patch } : stage
    )))
  }

  const handleSave = async (stage: SubTaskStage, name: string) => {
    setPendingId(stage.id)
    const result = await updateSubTaskStage({
      id: stage.id,
      name,
      isActive: stage.isActive,
    })
    setPendingId(null)

    if (!result.success) {
      toast.error(t(result.errorKey))
      return
    }

    updateLocalStage(stage.id, { name: name.trim() })
    setDraftNames(current => {
      if (current[stage.id] !== name) return current
      const next = { ...current }
      delete next[stage.id]
      return next
    })
    toast.success(t('admin.stageUpdated'))
    router.refresh()
  }

  const handleActivate = async (stage: SubTaskStage) => {
    setPendingId(stage.id)
    const result = await activateSubTaskStage(stage.id)
    setPendingId(null)

    if (!result.success) {
      toast.error(t(result.errorKey))
      return
    }

    updateLocalStage(stage.id, { isActive: true })
    toast.success(t('admin.stageActivated'))
    router.refresh()
  }

  const handleDeactivate = async (stage: SubTaskStage) => {
    setPendingId(stage.id)
    const result = await deactivateSubTaskStage(stage.id)
    setPendingId(null)

    if (!result.success) {
      toast.error(t(result.errorKey))
      return
    }

    updateLocalStage(stage.id, { isActive: false })
    toast.success(t('admin.stageDeactivated'))
    router.refresh()
  }

  const handleDelete = async (stage: SubTaskStage) => {
    setPendingId(stage.id)
    const result = await deleteSubTaskStage(stage.id)
    setPendingId(null)

    if (!result.success) {
      toast.error(t(result.errorKey))
      return
    }

    setStages((current) => current.filter((item) => item.id !== stage.id))
    toast.success(t('admin.stageDeleted'))
    router.refresh()
  }

  const handleCreate = () => {
    startCreating(async () => {
      const result = await createSubTaskStage({
        name: newName,
      })

      if (!result.success) {
        toast.error(t(result.errorKey))
        return
      }

      setNewName('')
      toast.success(t('admin.stageCreated'))
      router.refresh()
    })
  }

  return (
    <div className="space-y-6">
      <Card role="region" aria-label={t('admin.addStageCard')}>
        <CardHeader className="p-4 pb-3 sm:p-6 sm:pb-3">
          <CardTitle className="text-base">{t('admin.addStage')}</CardTitle>
          <CardDescription>{t('admin.addStageHelp')}</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 max-sm:px-4 max-sm:pb-4 sm:grid-cols-[minmax(0,1fr)_auto]">
          <Input
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder={t('admin.newStageName')}
            aria-label={t('admin.newSubTaskStageName')}
            className="h-11"
          />
          <Button
            type="button"
            onClick={handleCreate}
            disabled={isCreating || !newName.trim()}
            className="h-10 gap-2"
          >
            <Plus className="h-4 w-4" />
            {t('admin.addStage')}
          </Button>
        </CardContent>
      </Card>

      <Card role="region" aria-label={t('admin.stageListCard')}>
        <CardHeader className="p-4 pb-3 sm:p-6 sm:pb-3">
          <CardTitle className="text-base">{t('admin.stageList')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 max-sm:px-4 max-sm:pb-4">
          {stages.map((stage) => {
            const draftName = draftNames[stage.id] ?? stage.name
            const isPending = pendingId === stage.id
            const isCompletedDefaultStage = stage.name === 'Completed'

            return (
              <div
                key={stage.id}
                className="grid min-h-[68px] grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-lg border bg-background p-3 md:grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] md:gap-3"
              >
                <div
                  className="hidden h-10 w-8 items-center justify-center text-muted-foreground md:flex"
                  aria-label={t('admin.dragHandle')}
                  title={t('admin.dragHandle')}
                >
                  <GripVertical className="h-5 w-5" />
                </div>

                <Input
                  value={draftName}
                  disabled={stage.isOthers}
                  onChange={(event) => {
                    const name = event.target.value
                    setDraftNames(current => ({ ...current, [stage.id]: name }))
                  }}
                  aria-label={t('admin.stageNameFor', { name: stage.name })}
                  className="col-span-full h-11 min-w-0 md:col-span-1 md:max-w-xl"
                />

                <div className="flex flex-wrap items-center gap-1.5">
                  {isCompletedDefaultStage && (
                    <Badge variant="outline" className="w-fit">{t('admin.default')}</Badge>
                  )}
                  {stage.isOthers && (
                    <Badge variant="secondary" className="w-fit">Others</Badge>
                  )}
                  <Badge
                    variant={stage.isActive ? 'secondary' : 'outline'}
                    className={stage.isActive ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-50' : 'text-muted-foreground'}
                  >
                    {stage.isActive ? 'Active' : 'Inactive'}
                  </Badge>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleSave(stage, draftName)}
                  disabled={isPending || !draftName.trim()}
                  className="h-10 gap-2 max-md:px-3"
                  aria-label={t('admin.saveChanges')}
                >
                  <Save className="h-4 w-4" />
                  <span className="md:hidden">{t('admin.save')}</span>
                  <span className="hidden md:inline">{t('admin.saveChanges')}</span>
                </Button>

                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-10 w-10"
                      aria-label={t('admin.stageActionsFor', { name: stage.name })}
                      disabled={isPending}
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[160px]">
                    <DropdownMenuItem
                      onClick={() => handleActivate(stage)}
                      disabled={isPending || stage.isActive}
                    >
                      <RotateCcw className="mr-2 h-4 w-4" />
                      {t('admin.activate')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => handleDeactivate(stage)}
                      disabled={isPending || stage.isOthers || isCompletedDefaultStage || !stage.isActive}
                    >
                      <Power className="mr-2 h-4 w-4" />
                      {t('admin.deactivate')}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => handleDelete(stage)}
                      disabled={isPending || stage.isOthers || isCompletedDefaultStage}
                      className="text-red-600 focus:text-red-600"
                    >
                      <Trash2 className="mr-2 h-4 w-4" />
                      {t('admin.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )
          })}
        </CardContent>
      </Card>
    </div>
  )
}
