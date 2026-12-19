import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pdfFilename } from '../../src/lib/pdf-filename'

const request = {
  title: 'ซ่อม / Pump: 2?',
  organizationUnit: { name: 'หน่วย A-1' },
  createdAt: new Date(2026, 2, 25),
}

test('both PDF downloads include the topic and request unit', () => {
  for (const type of ['Request', 'Approval_Package'] as const) {
    assert.equal(pdfFilename(type, request), `${type}_ซ่อม_Pump_2_หน่วย_A-1_20260325.pdf`)
  }
})

test('requests without a unit omit that filename segment', () => {
  assert.equal(pdfFilename('Request', { ...request, organizationUnit: null }), 'Request_ซ่อม_Pump_2_20260325.pdf')
})

test('long Thai names leave room for both fields and the date', () => {
  const name = pdfFilename('Approval_Package', {
    ...request, title: 'ก'.repeat(200), organizationUnit: { name: 'ข'.repeat(200) },
  })
  assert.ok(Buffer.byteLength(name) <= 255)
  assert.match(name, /^Approval_Package_ก+_ข+_20260325\.pdf$/)
})

test('the filename pads single-digit months and days', () => {
  const name = pdfFilename('Request', { ...request, createdAt: new Date(2026, 2, 5) })
  assert.ok(name.endsWith('_20260305.pdf'))
})
