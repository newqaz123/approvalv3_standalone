import { readFileSync } from 'node:fs'
import { after } from 'node:test'
import { chromium, type Browser } from '@playwright/test'
import autoprefixer from 'autoprefixer'
import esbuild from 'esbuild'
import postcss from 'postcss'
import tailwindcss from 'tailwindcss'

// Node runs each file in its own process. Share the browser within that file.
// browser.newPage creates a fresh context that closes with the page.
let browser: Promise<Browser> | undefined
after(async () => {
  if (browser) await (await browser).close()
})

export async function newFlowchartPage(viewport: { width: number; height: number }) {
  browser ??= chromium.launch({ headless: true })
  return (await browser).newPage({ viewport })
}

let css: Promise<string> | undefined
export function compiledApplicationCss() {
  css ??= postcss([tailwindcss(), autoprefixer])
    .process(readFileSync('src/app/globals.css', 'utf8'), { from: 'src/app/globals.css' })
    .then(result => result.css)
  return css
}

export async function buildFlowchartHarness(entry: string) {
  const bundle = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    write: false,
    alias: {
      '@': `${process.cwd()}/src`,
      '@/server-actions/organization': `${process.cwd()}/tests/regression/fixtures/server-actions-browser-stub.ts`,
    },
    define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'silent',
  })
  return bundle.outputFiles[0].text
}
