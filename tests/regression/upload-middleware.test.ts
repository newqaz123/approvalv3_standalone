import assert from 'node:assert/strict'
import { it } from 'node:test'
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server'
import { config } from '../../src/middleware'

it('leaves multipart streams to the authenticated upload handlers', () => {
  for (const path of ['/api/inline-images', '/api/attachments/stage']) {
    for (const suffix of ['', '/', '?test=1']) {
      const url = path + suffix
      assert.equal(unstable_doesMiddlewareMatch({ config, url }), false, url)
    }
  }
})

it('still matches protected pages, sibling APIs and image reads', () => {
  for (const url of [
    '/requests', '/engineering', '/admin', '/dashboard', '/api/auth/session',
    '/api/inline-images/123', '/api/attachments/stage-other', '/api/attachments/123',
  ]) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url }), true, url)
  }
})
