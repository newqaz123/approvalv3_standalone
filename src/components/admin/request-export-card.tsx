"use client"

import { useState, useEffect } from "react"
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { AuditExportButton } from "@/components/admin/audit-export-button"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Button } from "@/components/ui/button"
import { Check, Search } from "lucide-react"
import { cn } from "@/lib/utils"
import { toast } from "sonner"
import { useTranslations } from '@/lib/i18n/client'

interface Request {
  id: string
  title: string
  status: string
  department: {
    name: string | null
  } | null
  requester: {
    name: string | null
    email: string | null
  } | null
  createdAt: string
}

function RequestSummary({ request, showStatus = false }: { request: Request; showStatus?: boolean }) {
  return (
    <span className="min-w-0 text-left font-normal [overflow-wrap:anywhere]">
      <span className="block font-medium">{request.title}</span>
      <span className="mt-1 block text-xs text-muted-foreground">ID: {request.id}</span>
      <span className="text-sm text-muted-foreground">
        {[request.department?.name, request.requester?.name].filter(Boolean).join(' · ')}
        {showStatus && <span className="block">{request.status}</span>}
      </span>
    </span>
  )
}

export function RequestExportCard() {
  const t = useTranslations()
  const [selectedRequest, setSelectedRequest] = useState<Request | null>(null)
  const [requests, setRequests] = useState<Request[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [open, setOpen] = useState(false)

  // Fetch requests when search query changes
  useEffect(() => {
    if (searchQuery.length < 2) {
      setRequests([])
      setIsLoading(false)
      return
    }

    const controller = new AbortController()
    const { signal } = controller
    async function fetchRequests() {
      try {
        setIsLoading(true)
        const response = await fetch(`/api/requests?search=${encodeURIComponent(searchQuery)}&take=20`, { signal })
        if (!response.ok) throw new Error('Failed to fetch requests')
        const data = await response.json()
        if (!signal.aborted) setRequests(data || [])
      } catch (error) {
        if (signal.aborted) return
        console.error('Error fetching requests:', error)
        toast.error(t('admin.fetchRequestsFailed'))
      } finally {
        if (!signal.aborted) setIsLoading(false)
      }
    }
    void fetchRequests()
    return () => controller.abort()
  }, [searchQuery, t])

  const handleSelectRequest = (request: Request) => {
    setSelectedRequest(request)
    setOpen(false)
    setSearchQuery("")
  }

  const handleClearSelection = () => {
    setSelectedRequest(null)
    setSearchQuery("")
  }

  return (
    <Card className="min-w-0">
      <CardHeader className="max-sm:p-4">
        <CardTitle>{t('admin.exportByRequest')}</CardTitle>
        <CardDescription>
          {t('admin.exportByRequestHelp')}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 max-sm:px-4 max-sm:pb-4">
        <div className="space-y-2">
          <Label htmlFor="requestSearch">{t('admin.searchRequest')}</Label>
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                id="requestSearch"
                variant="outline"
                role="combobox"
                aria-expanded={open}
                className="h-auto w-full justify-start whitespace-normal p-3 text-left"
              >
                {selectedRequest ? (
                  <RequestSummary request={selectedRequest} />
                ) : (
                  <span className="flex items-center text-muted-foreground">
                    <Search className="mr-2 h-4 w-4" />
                    {t('admin.searchRequestTrigger')}
                  </span>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              className="w-[var(--radix-popover-trigger-width)] max-w-[var(--radix-popover-content-available-width)] p-0"
              align="start"
              onPointerDownOutside={(e) => {
                if (e.target instanceof Element && e.target.closest('[cmdk-input]')) {
                  e.preventDefault()
                }
              }}
            >
              <Command shouldFilter={false}>
                <CommandInput
                  placeholder={t('admin.searchRequestInput')}
                  value={searchQuery}
                  onValueChange={setSearchQuery}
                  className="min-w-0 border-0 text-base focus:ring-0 md:text-sm"
                />
                <CommandList>
                  {isLoading ? (
                    <div className="p-4 text-sm text-muted-foreground">{t('admin.loading')}</div>
                  ) : requests.length === 0 && searchQuery.length >= 2 ? (
                    <CommandEmpty>{t('admin.noRequestsFound')}</CommandEmpty>
                  ) : searchQuery.length < 2 ? (
                    <div className="p-4 text-sm text-muted-foreground">
                      {t('admin.searchRequestMinimum')}
                    </div>
                  ) : (
                    <CommandGroup>
                      {requests.map((request) => (
                        <CommandItem
                          key={request.id}
                          onSelect={() => handleSelectRequest(request)}
                          className="cursor-pointer items-start p-3"
                        >
                          <Check className={cn("mt-0.5 h-4 w-4", selectedRequest?.id !== request.id && "invisible")} />
                          <RequestSummary request={request} showStatus />
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
        
        {selectedRequest && (
          <div className="flex flex-wrap items-center gap-2">
            <AuditExportButton
              requestId={selectedRequest.id}
              disabled={false}
            />
            <Button
              variant="ghost"
              size="sm"
              onClick={handleClearSelection}
            >
              {t('admin.clear')}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
