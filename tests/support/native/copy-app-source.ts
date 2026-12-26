import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { OwnedRuntime } from './postgres-instance'
import { runChild } from './runner-lifecycle'

// The native runners copy the working tree so local edits are exercised.
// Anchor generated directories at the root to keep same-named app paths.
export const RSYNC_EXCLUDES = [
  '.env*',
  '.next',
  'node_modules',
  'uploads',
  '.git',
  '.worktrees',
  'worktrees',
  'test-results',
  'playwright-report',
  'graphify-out',
  'scratch',
  '/backups/',
  '/deploy/',
  '/presentation-output/',
  '/.local-runtime/',
  '/.pi/',
  '/.pi-subagents/',
  '/.superpowers/',
  '/.planning/',
  '/.claude/',
  '/.windsurf/',
  '/.playwright-mcp/',
  '/failures/',
  '/tsconfig.tsbuildinfo',
] as const

export async function copyAppSource(
  repoRoot: string,
  runtime: OwnedRuntime,
  timeoutMs: number,
): Promise<string> {
  const appDir = path.join(runtime.paths.rootDir, 'app')
  await fs.mkdir(appDir, { mode: 0o700 })
  const args = ['-a']
  for (const exclude of RSYNC_EXCLUDES) args.push('--exclude', exclude)
  args.push(`${repoRoot}/`, appDir)
  await runChild(
    '/usr/bin/rsync',
    args,
    repoRoot,
    { PATH: process.env.PATH ?? '/usr/bin:/bin' },
    path.join(runtime.paths.logsDir, 'rsync.log'),
    timeoutMs,
  )
  await fs.symlink(path.join(repoRoot, 'node_modules'), path.join(appDir, 'node_modules'), 'dir')
  await fs.mkdir(path.join(appDir, 'uploads'), { recursive: true })
  return appDir
}
