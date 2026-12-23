import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import esbuild from 'esbuild'
import { PDFDocument } from 'pdf-lib'
import { chromium } from 'playwright'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'
import * as XLSX from 'xlsx'

// Exercise the real dialog, CSS and worker with in-memory attachments. No
// running Next server, account or upload is needed.
test('attachment zoom stays inside the preview and resets for each file', { timeout: 60_000 }, async (t) => {
  const css = await postcss([tailwindcss()])
    .process(readFileSync('src/app/globals.css', 'utf8'), { from: 'src/app/globals.css' })
  const script = await esbuild.build({
    stdin: {
      contents: `
        import { createRoot } from 'react-dom/client'
        import { FilePreviewDialog } from '@/components/requests/file-preview-dialog'
        const root = createRoot(document.querySelector('main'))
        window.addEventListener('preview', ({ detail: fileName }) => root.render(
          <FilePreviewDialog file={{ fileName, id: fileName }} url={'/' + fileName}
            open onDownload={() => {}} onOpenChange={() => {}} />
        ))
      `,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.url': 'location.href' },
  })
  const pdf = await PDFDocument.create()
  pdf.addPage([400, 600])
  pdf.addPage([600, 400])
  const pdfBytes = Buffer.from(await pdf.save())
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([Array(18).fill('Assembly')]))
  const browser = await chromium.launch()
  t.after(() => browser.close())

  for (const mobile of [false, true]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 780 },
      hasTouch: mobile,
      isMobile: mobile,
    })
    await page.route('**/*', (route) => {
      switch (new URL(route.request().url()).pathname) {
        case '/':
          return route.fulfill({ contentType: 'text/html', body: '<meta name="viewport" content="width=device-width"><main></main>' })
        case '/parts.svg':
          return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="1200"/>' })
        case '/spec.pdf':
          return route.fulfill({ contentType: 'application/pdf', body: pdfBytes })
        case '/pdfjs-dist/legacy/build/pdf.worker.min.mjs':
          return route.fulfill({ contentType: 'text/javascript', path: 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs' })
        case '/costs.xlsx':
          return route.fulfill({ body: XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) })
        case '/notes.txt':
          return route.fulfill({ body: 'Review notes\n'.repeat(100) })
        default:
          return route.abort()
      }
    })
    await page.goto('http://preview.test/')
    await page.addStyleTag({ content: css.css + ' * {animation: none !important}' })
    await page.addScriptTag({ content: script.outputFiles[0].text })
    const open = (name: string) => page.evaluate(
      file => window.dispatchEvent(new CustomEvent('preview', { detail: file })),
      name,
    )
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const frame = page.getByRole('region', { name: 'Attachment preview' })
    const zoom = page.locator('output')
    await open('parts.svg')
    const image = frame.locator('img')
    await image.waitFor()
    await page.waitForFunction(() => {
      const img = document.querySelector('img')
      return img?.complete && img.naturalWidth > 0 && img.clientWidth < innerWidth
    })
    const fit = (await image.boundingBox())!
    assert.equal(await button('Zoom out').isDisabled(), true)
    await button('Zoom in').click()
    assert.equal(await zoom.innerText(), '125%')
    assert.ok(Math.abs((await image.boundingBox())!.width - fit.width * 1.25) < 2)
    await button('Reset zoom').click()
    assert.equal(await zoom.innerText(), '100%')

    if (!mobile) {
      await image.hover()
      await page.mouse.wheel(0, -300)
      await page.waitForFunction(() => document.querySelector('output')?.value !== '100%')
      const left = await frame.evaluate(el => el.scrollLeft)
      await page.mouse.down()
      await page.mouse.move(490, 300)
      await page.mouse.up()
      assert.ok(await frame.evaluate(el => el.scrollLeft) > left)
      await open('spec.pdf')
      await page.locator('iframe[title="PDF preview"]').waitFor()
      await page.close()
      continue
    }

    const cdp = await page.context().newCDPSession(page)
    for (const [name, selector] of [
      ['parts.svg', 'img'], ['spec.pdf', 'canvas'], ['notes.txt', 'pre'], ['costs.xlsx', 'table'],
    ]) {
      if (name !== 'parts.svg') await open(name)
      const content = frame.locator(selector).first()
      await content.waitFor()
      assert.equal(await zoom.innerText(), '100%', name)
      const width = (await content.boundingBox())!.width
      const pair = (d: number) => [{ x: 195 - d, y: 550, id: 1 }, { x: 195 + d, y: 550, id: 2 }]
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pair(40) })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pair(80) })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await page.waitForFunction(() => document.querySelector('output')?.value === '200%')
      assert.ok(Math.abs((await content.boundingBox())!.width - width * 2) < 2, name)
      assert.ok(await frame.evaluate(el => el.scrollLeft > 0), name)
      assert.equal(await page.evaluate(() => visualViewport?.scale), 1, name)
      if (name === 'spec.pdf') {
        await frame.evaluate(el => { el.scrollTop = el.scrollHeight })
        await page.getByRole('img', { name: 'Page 2 of 2' }).locator('canvas').waitFor()
      }
    }
    await open('archive.zip')
    await page.getByText(/Preview is not available/).waitFor()
    assert.equal(await zoom.count(), 0)
  }
})
