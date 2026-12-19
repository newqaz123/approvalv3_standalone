// Reserve space for both fields, the export type, date and extension within 255 bytes.
function filenamePart(value: string): string {
  const cleaned = value.normalize().replace(/[^\p{L}\p{M}\p{N}-]+/gu, '_')
  let part = ''
  for (const character of cleaned) {
    if (Buffer.byteLength(part + character) > 110) break
    part += character
  }
  return part.replace(/^[_-]+|[_-]+$/g, '')
}

export function pdfFilename(
  type: 'Request' | 'Approval_Package',
  request: { title: string; organizationUnit: { name: string } | null; createdAt: Date },
): string {
  const topic = filenamePart(request.title) || 'Request'
  const unit = filenamePart(request.organizationUnit?.name ?? '')
  const date = request.createdAt
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return [type, topic, unit, `${year}${month}${day}.pdf`].filter(Boolean).join('_')
}
