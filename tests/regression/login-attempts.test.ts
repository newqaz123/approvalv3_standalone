import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLoginAttempts } from '../../src/lib/login-attempts'

test('login limits are per account, expire without extension and clear after success', () => {
  const attempts = createLoginAttempts()
  for (let n = 0; n < 8; n++) assert.ok(attempts.reserve('employee@example.com', n))
  assert.equal(attempts.reserve(' Employee@example.com ', 59999), false)
  assert.ok(attempts.reserve('other@example.com', 59999))
  assert.ok(attempts.reserve('employee@example.com', 60000))
  for (let n = 0; n < 7; n++) assert.ok(attempts.reserve('employee@example.com', 60001))
  attempts.clear('Employee@example.com')
  assert.ok(attempts.reserve('employee@example.com', 60002))
})
