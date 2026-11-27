import { describe, it, expect, vi, beforeEach } from 'vitest'

const setTs = vi.fn()
const setJs = vi.fn()
const setJson = vi.fn()
// The 0.58 defaults: comments are errors (`comments` wins over `allowComments`).
const JSON_DEFAULTS = {
  validate: true, allowComments: true, schemas: [], enableSchemaRequest: false,
  schemaRequest: 'warning', schemaValidation: 'warning', comments: 'error', trailingCommas: 'error',
}

vi.mock('monaco-editor', () => ({
  typescript: {
    typescriptDefaults: { setDiagnosticsOptions: setTs },
    javascriptDefaults: { setDiagnosticsOptions: setJs },
  },
  json: { jsonDefaults: { diagnosticsOptions: JSON_DEFAULTS, setDiagnosticsOptions: setJson } },
}))
vi.mock('monaco-editor/editor/editor.worker.js?worker', () => ({ default: class {} }))
vi.mock('monaco-editor/language/json/json.worker.js?worker', () => ({ default: class {} }))
vi.mock('monaco-editor/language/css/css.worker.js?worker', () => ({ default: class {} }))
vi.mock('monaco-editor/language/html/html.worker.js?worker', () => ({ default: class {} }))
vi.mock('monaco-editor/language/typescript/ts.worker.js?worker', () => ({ default: class {} }))

describe('loadMonaco', () => {
  beforeEach(() => {
    vi.resetModules()
    setTs.mockClear()
    setJs.mockClear()
    setJson.mockClear()
    delete self.MonacoEnvironment
  })

  it('caches the promise and sets up the environment once', async () => {
    const { loadMonaco } = await import('./monacoLoader.js')
    const p1 = loadMonaco()
    const p2 = loadMonaco()
    expect(p2).toBe(p1)
    await p1
    expect(setTs).toHaveBeenCalledTimes(1)
    expect(setJs).toHaveBeenCalledTimes(1)
    expect(typeof self.MonacoEnvironment.getWorker).toBe('function')
  })

  it('disables TS/JS diagnostics', async () => {
    const { loadMonaco } = await import('./monacoLoader.js')
    await loadMonaco()
    const off = { noSemanticValidation: true, noSyntaxValidation: true }
    expect(setTs).toHaveBeenCalledWith(off)
    expect(setJs).toHaveBeenCalledWith(off)
  })

  it('tolerates comments and trailing commas in JSON (tsconfig, appsettings)', async () => {
    const { loadMonaco } = await import('./monacoLoader.js')
    await loadMonaco()
    expect(setJson).toHaveBeenCalledTimes(1)
    expect(setJson).toHaveBeenCalledWith({
      ...JSON_DEFAULTS, validate: true, allowComments: true, comments: 'ignore', trailingCommas: 'ignore',
    })
  })
})
