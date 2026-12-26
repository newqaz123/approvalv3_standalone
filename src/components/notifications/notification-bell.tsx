'use client'

import { useState, useEffect, useRef } from 'react'
import { useTranslations } from '@/lib/i18n/client'
import { Bell } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Button } from '@/components/ui/button'
import { pollWhileVisible } from '@/components/navigation/poll-while-visible'
import { NotificationList } from './notification-list'
import { RequestModalRouter } from '@/components/requests/request-modal-router'
import {
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
} from '@/server-actions/notifications'
import { toast } from 'sonner'

interface NotificationBellProps {
  userId: string
}

export function NotificationBell({ userId }: NotificationBellProps) {
  const t = useTranslations()
  const latestTranslations = useRef(t)
  useEffect(() => { latestTranslations.current = t }, [t])
  const [notifications, setNotifications] = useState<Awaited<ReturnType<typeof getNotifications>>>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [isOpen, setIsOpen] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [isFetching, setIsFetching] = useState(false)
  const retryLoad = useRef<(() => void) | null>(null)
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null)
  const [isModalOpen, setIsModalOpen] = useState(false)

  // Fetch once per user, then refresh in place. A loaded-flag dependency
  // restarts this effect, fetches again, and replaces the open list while a
  // click is in progress.
  useEffect(() => {
    let cancelled = false
    let loaded = false
    let fetching = false

    async function fetchNotifications() {
      if (fetching) return
      fetching = true
      setIsFetching(true)
      if (!loaded) setIsLoading(true)
      try {
        const [notifs, count] = await Promise.allSettled([
          getNotifications(userId, 20),
          getUnreadCount(userId),
        ])
        if (cancelled) return
        if (notifs.status === 'rejected') throw notifs.reason
        if (count.status === 'rejected') throw count.reason
        setNotifications(notifs.value)
        setUnreadCount(count.value)
        setLoadFailed(false)
        loaded = true
      } catch (error) {
        if (cancelled) return
        console.error('Failed to fetch notifications:', error)
        setLoadFailed(true)
        toast.error(latestTranslations.current('notifications.loadFailed'))
      } finally {
        fetching = false
        if (!cancelled) {
          setIsLoading(false)
          setIsFetching(false)
        }
      }
    }

    retryLoad.current = () => { void fetchNotifications() }
    // This bell lives in the desktop-only (lg) navigation.
    const stopPolling = pollWhileVisible(fetchNotifications, window.matchMedia('(min-width: 1024px)'))
    return () => {
      cancelled = true
      retryLoad.current = null
      stopPolling()
    }
  }, [userId])

  const handleMarkAsRead = async (notificationId: string) => {
    try {
      await markAsRead(notificationId)

      // Update local state
      setNotifications((prev) =>
        prev.map((notif) =>
          notif.id === notificationId ? { ...notif, isRead: true } : notif
        )
      )
      setUnreadCount((prev) => Math.max(0, prev - 1))
    } catch (error) {
      console.error('Failed to mark as read:', error)
      toast.error(latestTranslations.current('notifications.markReadFailed'))
    }
  }

  const handleMarkAllAsRead = async () => {
    try {
      const result = await markAllAsRead(userId)

      // Update local state
      setNotifications((prev) =>
        prev.map((notif) => ({ ...notif, isRead: true }))
      )
      setUnreadCount(0)

      toast.success(latestTranslations.current('notifications.markedAllRead', { count: result.count }))
    } catch (error) {
      console.error('Failed to mark all as read:', error)
      toast.error(latestTranslations.current('notifications.markAllReadFailed'))
    }
  }

  const handleOpenRequest = (requestId: string) => {
    setSelectedRequestId(requestId)
    setIsModalOpen(true)
    setIsOpen(false)
  }

  const handleModalChange = (open: boolean) => {
    setIsModalOpen(open)
    if (!open) {
      setSelectedRequestId(null)
    }
  }

  return (
    <>
      <Popover open={isOpen} onOpenChange={setIsOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            className="relative"
            aria-label={unreadCount > 0 ? t('notifications.unread', { count: unreadCount }) : t('notifications.heading')}
          >
            <Bell className="h-5 w-5" aria-hidden="true" />
            {unreadCount > 0 && (
              <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-xs text-white">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-96 p-0" align="end">
          {loadFailed && (
            <div className="space-y-2 border-b px-4 py-3">
              {notifications.length === 0 && <h3 className="font-semibold">{t('notifications.heading')}</h3>}
              <p role="alert" className="text-sm text-red-700">{t('notifications.loadFailed')}</p>
              <Button type="button" variant="outline" size="sm" disabled={isFetching} onClick={() => retryLoad.current?.()}>
                {t('fallback.retry')}
              </Button>
            </div>
          )}
          {isLoading && !loadFailed && (
            <div className="flex items-center justify-center py-12">
              <div className="text-sm text-gray-500">{t('notifications.loading')}</div>
            </div>
          )}
          {!isLoading && (!loadFailed || notifications.length > 0) && (
            <NotificationList
              notifications={notifications}
              onMarkAsRead={handleMarkAsRead}
              onMarkAllAsRead={handleMarkAllAsRead}
              onOpenRequest={handleOpenRequest}
            />
          )}
        </PopoverContent>
      </Popover>

      {selectedRequestId && (
        <RequestModalRouter
          requestId={selectedRequestId}
          open={isModalOpen}
          onOpenChange={handleModalChange}
        />
      )}
    </>
  )
}
