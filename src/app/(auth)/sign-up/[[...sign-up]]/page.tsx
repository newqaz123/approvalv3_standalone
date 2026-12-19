'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { AuthCard, AuthField, AuthSubmit } from "@/components/auth/auth-card";
import { useTranslations } from '@/lib/i18n/client'
import type { MessageKey } from '@/lib/i18n/messages'
import { signUp } from '@/server-actions/auth'
import { User, Mail, Lock, CheckCircle, Info } from 'lucide-react'

export default function SignUpPage() {
  const t = useTranslations()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState<MessageKey | null>(null)
  const [loading, setLoading] = useState(false)
  const router = useRouter()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)

    if (password !== confirmPassword) {
      setError('account.passwordMismatch')
      return
    }

    if (password.length < 8) {
      setError('account.passwordTooShort')
      return
    }

    setLoading(true)

    try {
      const result = await signUp({ name, email, password })
      if (result.errorKey) {
        setError(result.errorKey)
        setLoading(false)
        return
      }

      router.push('/sign-in?registered=true')
    } catch {
      setError('account.signUpFailed')
      setLoading(false)
    }
  }

  return (
    <AuthCard
      title={t('account.signUpTitle')}
      intro={t('account.signUpIntro')}
      prompt={t('account.hasAccount')}
      href="/sign-in"
      linkLabel={t('account.signIn')}
    >
      <form method="post" onSubmit={handleSubmit} className="space-y-4">
        <AuthField
          icon={User}
          label={t('account.fullName')}
          id="name"
          type="text"
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('account.exampleName')}
        />
        <AuthField
          icon={Mail}
          label={t('account.emailAddress')}
          id="email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@company.com"
        />
        <AuthField
          icon={Lock}
          label={t('account.password')}
          id="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={t('account.minEight')}
        />
        <AuthField
          icon={CheckCircle}
          label={t('account.confirmPassword')}
          id="confirmPassword"
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder={t('account.enterConfirmPassword')}
        />
        <aside className="flex items-start gap-2 rounded-xl bg-blue-50 p-3 text-blue-950">
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-blue-600" />
          <div>
            <p className="text-sm font-semibold">{t('account.pendingAssignment')}</p>
            <p className="mt-1 text-[13px] leading-5 text-slate-700">{t('account.pendingAssignmentHelp')}</p>
          </div>
        </aside>
        <AuthSubmit loading={loading} error={error && t(error)}>
          {loading ? t('account.creatingAccount') : t('account.signUp')}
        </AuthSubmit>
      </form>
    </AuthCard>
  )
}
