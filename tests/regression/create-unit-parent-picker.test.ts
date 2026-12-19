// Exercise the real dialog and shared picker without a server or database.
import { it } from 'node:test'
import { build } from 'esbuild'
import { chromium, expect } from '@playwright/test'

it('Create unit uses searchable hierarchy paths and submits the selected parent ID', async () => {
  const bundle = await build({
    stdin: {
      contents: `
        import React from 'react'
        import { createRoot } from 'react-dom/client'
        import { CreateUnitDialog } from './src/components/organization/CreateUnitDialog'
        import { UnitTreeSelect } from './src/components/organization/UnitTreeSelect'
        const unit = (id, name, parentId, isActive = true) => ({ id, name, parentId,
          isActive, shareRequests: false, canWorkOnSolutions: false, managerUserId: null })
        const units = [unit('qc', 'QC Section', 'qsec'), unit('factory', 'Factory', null),
          unit('admin', 'Admin Division', 'factory'), unit('qsec', 'QSEC Department', 'admin'),
          unit('ga', 'GA Department', 'admin'), unit('inactive', 'Old Section', 'qsec', false),
          unit('production', 'Production Division', 'factory'), unit('qc-other', 'QC Section', 'production')]
        function App() {
          const [first, setFirst] = React.useState(true)
          return <>
            <CreateUnitDialog units={first
              ? [unit('factory', 'Factory', null), unit('old', 'Archived', 'factory', false)]
              : units} />
            <button onClick={() => setFirst(false)}>Load departments</button>
            <UnitTreeSelect units={units} value={null} onChange={() => {}} />
          </>
        }
        createRoot(document.getElementById('root')).render(<App />)
      `,
      resolveDir: process.cwd(), loader: 'tsx',
    },
    bundle: true, write: false, platform: 'browser', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{
      name: 'server-boundaries',
      setup(builder) {
        builder.onResolve({ filter: /server-actions\/organization$/ }, () => ({ path: 'actions', namespace: 'test' }))
        builder.onResolve({ filter: /^next\/navigation$/ }, () => ({ path: 'router', namespace: 'test' }))
        builder.onLoad({ filter: /.*/, namespace: 'test' }, ({ path }) => ({ contents: path === 'router'
          ? 'export const useRouter = () => ({ refresh() {} })'
          : `export async function createOrganizationUnit(value) {
              if (value.name === 'Duplicate') return { errorKey: 'admin.duplicateUnitName' }
              document.getElementById("saved").textContent = JSON.stringify(value)
              return { id: 'created' }
            }`,
        }))
      },
    }],
  })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.setContent('<div id="root"></div><output id="saved"></output>')
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    // Existing Assign person identifiers remain unchanged.
    await page.getByTestId('assignment-unit-select').click()
    await expect(page.getByTestId('assignment-unit-search')).toBeVisible()
    await page.keyboard.press('Escape')

    const trigger = page.getByTestId('create-unit-parent-select')
    const save = page.getByTestId('create-unit-save')
    const name = page.getByTestId('create-unit-name-input')
    await page.getByRole('button', { name: 'Create your first unit' }).click()
    await expect(page.getByText('This unit will appear directly under Factory.')).toBeVisible()
    await expect(trigger).toHaveCount(0)
    await name.fill('  ')
    await expect(save).toBeDisabled()
    await name.fill('Engineering')
    await name.press('Enter')
    await expect(page.locator('#saved')).toHaveText('{"name":"Engineering","parentId":"factory"}')
    await expect(page.getByTestId('create-unit-dialog')).toHaveCount(0)

    await page.getByText('Load departments').click()
    await page.getByTestId('create-unit-open').click()
    await expect(save).toBeDisabled()
    await expect(trigger).toHaveAccessibleName('Parent unit')
    await expect(trigger).toHaveText('Select parent unit')
    await page.getByTestId('create-unit-name-input').fill('New Team Unit')
    await expect(save).toBeDisabled()
    await trigger.click()
    const search = page.getByPlaceholder('Search units…')
    await expect(search).toBeVisible()
    const options = page.getByRole('option')
    await expect(options).toHaveCount(7)
    await expect(options).toHaveText([
      'Factory', 'Admin DivisionFactory › Admin Division',
      'GA DepartmentFactory › Admin Division › GA Department',
      'QSEC DepartmentFactory › Admin Division › QSEC Department',
      'QC SectionFactory › Admin Division › QSEC Department › QC Section',
      'Production DivisionFactory › Production Division',
      'QC SectionFactory › Production Division › QC Section',
    ])
    await expect(page.getByRole('option', { name: 'Old Section' })).toHaveCount(0)
    const qc = page.getByRole('option', { name: 'QC Section', exact: true }).first()
    await expect(qc.locator('span[style]')).toHaveCSS('padding-left', '42px')

    await search.fill('not a unit')
    await expect(page.getByText('No unit found')).toBeVisible()
    await search.press('Escape')
    await trigger.click()
    await expect(search).toHaveValue('')
    await expect(options).toHaveCount(7)
    await search.fill('Admin Division')
    await expect(options).toHaveCount(4)
    await expect(qc).toBeVisible()
    await qc.click()
    await expect(trigger).toHaveText('Factory › Admin Division › QSEC Department › QC Section')
    await expect(save).toBeEnabled()
    await name.fill('Duplicate')
    await save.click()
    await expect(page.getByRole('alert')).toContainText('already exists')
    await expect(name).toHaveValue('Duplicate')
    await name.fill('New Team Unit')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await save.click()
    await expect(page.locator('#saved')).toHaveText('{"name":"New Team Unit","parentId":"qc"}')
    await expect(page.getByTestId('create-unit-dialog')).toHaveCount(0)

    // Reopening resets the parent; keyboard selection distinguishes duplicate names.
    await page.getByTestId('create-unit-open').click()
    await expect(trigger).toHaveText('Select parent unit')
    await page.getByTestId('create-unit-name-input').fill('Second Unit')
    await trigger.click()
    await search.fill('Production Division › QC Section')
    await expect(options).toHaveCount(1)
    await search.press('ArrowDown')
    await search.press('Enter')
    await expect(trigger).toHaveText('Factory › Production Division › QC Section')
    await save.click()
    await expect(page.locator('#saved')).toHaveText('{"name":"Second Unit","parentId":"qc-other"}')
  } finally {
    await browser.close()
  }
})
