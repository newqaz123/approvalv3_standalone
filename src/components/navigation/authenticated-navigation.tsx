'use client'

import { useEffect, useState } from 'react'
import type { Session } from 'next-auth'
import { useSession } from 'next-auth/react'
import { MobileNav } from '@/components/mobile/mobile-nav'
import { Navbar } from './navbar'
import { pollWhileVisible } from './poll-while-visible'

export interface NavigationProps {
  user: Session['user'] | undefined
  showBudgetMonitor: boolean
  pendingCount: number
  canWorkOnSolutions: boolean
}

export function AuthenticatedNavigation({ showBudgetMonitor = false }: { showBudgetMonitor?: boolean }) {
  const { data } = useSession()
  const user = data?.user
  // Never show one account's badge or unit while the next account loads.
  return <AccountNavigation key={user?.id} user={user} showBudgetMonitor={showBudgetMonitor} />
}

function AccountNavigation({ user, showBudgetMonitor }: Pick<NavigationProps, 'user' | 'showBudgetMonitor'>) {
  const [pendingCount, setPendingCount] = useState(0)
  const [department, setDepartment] = useState<{ name: string | null; canWorkOnSolutions: boolean }>()

  useEffect(() => {
    if (!user?.id) return
    const controller = new AbortController()
    const { signal } = controller

    async function loadDepartment() {
      try {
        const response = await fetch('/api/user/department', { signal })
        if (!response.ok) return
        const data = await response.json()
        if (!signal.aborted) setDepartment({ name: data?.name ?? null, canWorkOnSolutions: data?.canWorkOnSolutions === true })
      } catch (error) {
        if (!signal.aborted) console.error('Failed to fetch user department:', error)
      }
    }

    let loading = false
    let refreshQueued = false
    function onRequestChanged() {
      // A mutation during a read needs one follow-up, even if several
      // components dispatch the same change. Slow polls can skip a tick.
      if (loading) refreshQueued = true
      else void refreshPending()
    }

    async function refreshPending() {
      if (loading || signal.aborted || document.hidden) return
      loading = true
      try {
        const response = await fetch('/api/actions/pending-count', { signal })
        if (!response.ok) return
        const data = await response.json()
        if (!signal.aborted && !refreshQueued) setPendingCount(data.count || 0)
      } catch (error) {
        if (!signal.aborted) console.error('Failed to fetch pending count:', error)
      } finally {
        loading = false
        if (refreshQueued) {
          refreshQueued = false
          void refreshPending()
        }
      }
    }

    void loadDepartment()
    const stop = pollWhileVisible(refreshPending)
    window.addEventListener('approvalapp:request-data-changed', onRequestChanged)
    return () => {
      stop()
      window.removeEventListener('approvalapp:request-data-changed', onRequestChanged)
      controller.abort()
    }
  }, [user?.id])

  const props = { user, showBudgetMonitor, pendingCount, canWorkOnSolutions: department?.canWorkOnSolutions ?? false }
  return (
    <>
      <MobileNav {...props} />
      <div className="hidden lg:block">
        <Navbar {...props} departmentName={department?.name ?? null} />
      </div>
    </>
  )
}
