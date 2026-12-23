import { cpSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'

// Keep fonts, character maps and image decoders on the app's own origin.
// PDF.js requests individual resources only when a page needs them.
const pdfjs = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  cpSync(join(pdfjs, folder), join('public/pdfjs', folder), { recursive: true })
}
