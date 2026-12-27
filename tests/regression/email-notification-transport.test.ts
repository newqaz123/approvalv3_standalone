import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import * as settings from '@/lib/email-settings'
import { createFixtureCompiler } from './fixture-script'
import { renderDescriptionHtml } from '@/lib/formatted-text'

describe('notification SMTP transport', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/server-actions/notifications.ts'),
    'utf8',
  )

  it('does not create a module-level transporter from env', () => {
    assert.doesNotMatch(source, /const transporter = process\.env\.SMTP_HOST/)
    assert.match(source, /resolveRuntimeEmailTransport/)
    assert.match(source, /nodemailer\.createTransport/)
  })

  it('skips notification mail when resolver is not ready', () => {
    assert.match(source, /needsPasswordReset|disabled|unconfigured/)
  })

  it('warns only for configuration problems when email is skipped', async t => {
    const warnings: string[] = []
    let reads = 0
    const valid = { enabled: true, host: 'smtp.example.org', port: 587, fromAddress: 'noreply@example.org' }
    const rows = [
      ...Array(10).fill({ ...valid, enabled: false }),
      null, { ...valid, host: '' }, { ...valid, username: 'sender' },
    ]
    const prisma = {
      notifications: { create: ({ data }: { data: unknown }) => data },
      user: { findUnique: () => ({ email: 'user@example.org' }) },
      email_settings: { findUnique: () => rows[reads++] },
    }
    const modules: Record<string, unknown> = {
      '@/lib/prisma': { default: prisma },
      '@/lib/notification-display': { notificationDisplayFields: () => ({}) },
      '@/lib/email-settings': settings,
    }
    const actions = {} as { createNotification(input: object): Promise<{ userId: string }> }
    createFixtureCompiler()('src/server-actions/notifications.ts').runInNewContext({
      exports: actions, require: (id: string) => modules[id] ?? {}, process: { env: {} },
      console: { warn: (message: string) => warnings.push(message), error: assert.fail },
    })
    for (let i = 0; i < rows.length; i++) {
      const notification = await actions.createNotification({ userId: String(i), title: 'Update', message: 'Done', type: 'test' })
      assert.equal(notification.userId, String(i))
    }
    t.diagnostic(`${reads} settings reads, ${warnings.length} warnings`)
    assert.equal(reads, rows.length)
    assert.deepEqual(warnings, ['unconfigured', 'invalid', 'needsPasswordReset'].map(reason => `Email notification skipped: ${reason}`))
  })

  it('uses the resolved sender and creates one transporter per send', () => {
    assert.match(source, /from: resolved\.from/)
    assert.match(source, /await resolveNotificationTransport\(\)/)
    assert.match(
      source,
      /createTransport:\s*\(options\)\s*=>\s*nodemailer\.createTransport\(options\)/,
    )
  })

  it('reads saved settings by the singleton id', () => {
    assert.match(source, /prisma\.email_settings\.findUnique\([\s\S]*?where: \{ id: ['"]default['"] \}/)
    assert.match(source, /readEnvEmailConfig\(process\.env\)/)
    assert.match(source, /decryptEmailSecret\(envelope, aad\)/)
  })

  it('keeps private inline image locations out of materialized notification descriptions', () => {
    const html = renderDescriptionHtml(
      '<p><mark data-highlight="pink">Receipt <img src="/api/inline-images/123e4567-e89b-42d3-a456-426614174000" alt="invoice"></mark></p>',
      40,
    )

    assert.equal(
      html,
      '<p><mark style="background-color:#FCE7F3">Receipt [Image: invoice]</mark></p>',
    )
    assert.doesNotMatch(html, /\/api\/inline-images|data:|<img/i)
  })

  it('fix 3: redacts private image references embedded in notification image alt text', () => {
    const html = renderDescriptionHtml(
      '<p><mark data-highlight="pink"><img src="/api/inline-images/123e4567-e89b-42d3-a456-426614174000" alt="receipt /api/inline-images/123e4567-e89b-42d3-a456-426614174001 data:image/png;base64,AAAA"></mark></p>',
    )

    assert.match(html, /\[Image: receipt .* .*\]/)
    assert.doesNotMatch(html, /\/api\/inline-images\/[0-9a-f-]{36}|data:image\//i)
  })
})
