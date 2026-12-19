// Code-review hardening: verified findings H4-H8 and L12.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const read = (path: string) => readFileSync(path, 'utf8')

function exportedFunctionBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}(`)
  assert.notEqual(start, -1, `${name} must be exported`)
  const next = source.indexOf('\nexport ', start + 1)
  return source.slice(start, next === -1 ? undefined : next)
}

describe('H4: the active request detail reader is gated by session and visibility', () => {
  const source = read('src/server-actions/requests.ts')
  const body = exportedFunctionBody(source, 'getRequest')

  it('requires an authenticated session before reading request details', () => {
    const authAt = body.indexOf('await auth()')
    assert.ok(authAt > -1, 'must call auth()')
    assert.match(body, /throw new Error\('Unauthorized'\)/)
    assert.ok(authAt < body.indexOf('prisma.requests.findUnique'))
  })

  it('checks canUserViewRequest and returns null before loading invisible details', () => {
    const gate = body.match(/if \(!\(await canUserViewRequest\(userId, id\)\)\) \{\s*return null\s*\}/)
    assert.ok(gate, 'denied callers must get null')
    assert.ok(body.indexOf(gate[0]) < body.indexOf('prisma.requests.findUnique'))
  })
})

describe('H7: initiateFinalApproval uses the real user.isActive', () => {
  const body = exportedFunctionBody(read('src/server-actions/solutions.ts'), 'initiateFinalApproval')

  it('loads isActive and denies inactive users before evaluating the action', () => {
    assert.match(body, /select: \{[^}]*isActive: true[^}]*\}/)
    const deny = body.indexOf('if (!user.isActive)')
    assert.ok(deny > -1, 'must deny inactive users explicitly')
    assert.ok(deny < body.indexOf("evaluateRequestAction('INITIATE_FINAL_APPROVAL'"))
  })

  it('never hard-codes isActive: true into the actor or the decision input', () => {
    const evaluation = body.slice(body.indexOf("evaluateRequestAction('INITIATE_FINAL_APPROVAL'"))
    const actorBlock = evaluation.slice(0, evaluation.indexOf('if (!initiateAction.allowed)'))
    assert.doesNotMatch(actorBlock, /isActive: true/)
    assert.equal((actorBlock.match(/isActive: user\.isActive/g) ?? []).length, 2)
  })
})

describe('H8: client-callable admin actions cannot skip requireAdmin via an injected db', () => {
  const pairs = [
    { wrapper: 'src/server-actions/organization.ts', core: 'src/lib/organization/workspace-admin.ts' },
    { wrapper: 'src/server-actions/approval-routes.ts', core: 'src/lib/approval-routes/chains-admin.ts' },
  ] as const

  for (const { wrapper, core } of pairs) {
    it(`${wrapper} exports thin wrappers that never accept or forward a db`, () => {
      const source = read(wrapper)
      assert.match(source, /^'use server'/)
      assert.doesNotMatch(source, /db \?\?/)
      assert.doesNotMatch(source, /createProduction\w*Db/)
      const exported = [...source.matchAll(/export async function (\w+)\(([^)]*)\)/g)]
      assert.ok(exported.length >= 4, 'wrappers must exist')
      for (const [, name, params] of exported) {
        assert.doesNotMatch(params, /\bdb\b/, `${name} must not accept a db argument`)
        const body = exportedFunctionBody(source, name)
        assert.match(body, new RegExp(`return (?:await )?core\\.${name}\\((input)?\\)`), `${name} must forward only its input`)
      }
    })

    it(`${core} is not a server-action module and its production stores require admin`, () => {
      const source = read(core)
      assert.doesNotMatch(source, /^'use server'/m)
      const factories = [...source.matchAll(/async function (createProduction\w*Db)\(\)[^{]*\{([\s\S]*?)\n\}/g)]
      assert.ok(factories.length > 0)
      for (const [, name, body] of factories) {
        assert.match(body, /await (requireAdmin|requireChainsAdmin)\(\)/, `${name} must require admin`)
      }
    })
  }
})

describe('H5: new units default to request sharing OFF', () => {
  it('Prisma schema defaults organization_units.shareRequests to false', () => {
    const schema = read('prisma/schema.prisma')
    const model = schema.slice(schema.indexOf('model organization_units'))
    const block = model.slice(0, model.indexOf('\n}'))
    assert.match(block, /shareRequests\s+Boolean\s+@default\(false\)/)
  })

  it('the production createUnit store writes shareRequests: false', () => {
    const source = read('src/lib/organization/workspace-admin.ts')
    const start = source.indexOf('async createUnit(input)')
    assert.ok(start > -1)
    const body = source.slice(start, source.indexOf('async updateUnitSettings', start))
    assert.match(body, /shareRequests: false/)
    assert.doesNotMatch(body, /shareRequests: true/)
  })

  it('the clean-start design spec documents the implemented sharing rule and default OFF', () => {
    const spec = read('docs/superpowers/specs/organization-clean-start-design.md')
    assert.match(spec, /default(s to)? OFF/i)
    assert.match(spec, /sister units/i)
    assert.doesNotMatch(spec, /Sharing is downward-inclusive/)
  })
})

describe('L12: dead code and PII log cleanup', () => {
  it('deletes the unreferenced legacy request-detail-modal', () => {
    assert.equal(existsSync('src/components/requests/request-detail-modal.tsx'), false)
  })

  it('keeps self-registration disabled', () => {
    assert.equal(existsSync('src/server-actions/auth.ts'), false)
    assert.match(read('src/app/(auth)/sign-up/[[...sign-up]]/page.tsx'), /redirect\('\/sign-in'\)/)
    assert.doesNotMatch(read('src/app/(auth)/sign-in/[[...sign-in]]/page.tsx'), /sign-up/)
  })
})
