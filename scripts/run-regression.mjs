import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { availableParallelism, devNull } from 'node:os'
import { dirname, resolve } from 'node:path'

// Keep one process per file. Several files start a browser or process tree,
// so the CPU-derived default can overcommit memory on developer machines.
const workers = Number(process.env.REGRESSION_WORKERS ?? Math.min(4, Math.max(1, availableParallelism() - 1)))
if (!Number.isSafeInteger(workers) || workers < 1) {
  throw new Error('REGRESSION_WORKERS must be a positive integer')
}

const dir = resolve('tests/regression')
const requested = process.argv.slice(2)
const files = requested.length
  ? requested.map(file => resolve(file))
  : readdirSync(dir).filter(name => name.endsWith('.test.ts')).sort().map(name => resolve(dir, name))
if (!files.length || files.some(file => dirname(file) !== dir || !file.endsWith('.test.ts'))) {
  throw new Error('Expected test files directly under tests/regression/*.test.ts')
}

// Match the database-free CI environment just for these offline tests.
// Keep the native and integration runners' own preflight checks intact.
const env = { ...process.env, DOTENV_CONFIG_PATH: devNull }
const databaseKeys = new Set([
  'DATABASE_URL', 'DIRECT_URL', 'SHADOW_DATABASE_URL', 'CLEAN_START_CI_DATABASE_URL',
  'BUSINESS_DATABASE_URL', 'POSTGRES_URL', 'POSTGRES_USER', 'POSTGRES_PASSWORD',
  'POSTGRES_DB', 'PGHOST', 'PGHOSTADDR', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE',
  'PGSERVICE', 'PGSERVICEFILE', 'PGPASSFILE', 'PGOPTIONS',
])
for (const key of Object.keys(env)) {
  if (key.startsWith('SMTP_') || databaseKeys.has(key)) delete env[key]
}
if (!env.NODE_V8_COVERAGE && !env.NODE_DISABLE_COMPILE_CACHE) {
  env.NODE_COMPILE_CACHE ??= resolve('node_modules/.cache/approval-regression')
}

const result = spawnSync(process.execPath, [
  '--import', 'tsx', '--test', `--test-concurrency=${workers}`, '--', ...files,
], { env, stdio: 'inherit' })
if (result.error) throw result.error
process.exitCode = result.status ?? 1
