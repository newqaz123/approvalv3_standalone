import { readFileSync } from 'node:fs'
import { Script } from 'node:vm'
import ts from 'typescript'

// A cache belongs to one test file and one set of compiler options. Reuse
// only the compiled code. Each persona still gets its own VM and mocks.
export function createFixtureCompiler(options: ts.CompilerOptions = {}) {
  const scripts = new Map<string, Script>()
  const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, ...options }
  return (path: string): Script => {
    const cached = scripts.get(path)
    if (cached) return cached
    const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions })
    const script = new Script(outputText, { filename: path })
    scripts.set(path, script)
    return script
  }
}
