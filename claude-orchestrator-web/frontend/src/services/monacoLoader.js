// Lazy Monaco loader. Everything heavy (monaco-editor and its workers) is imported
// dynamically inside loadMonaco(), so Vite emits separate chunks and the main bundle
// does not pay for Monaco.
//
// Written against monaco-editor 0.58: the TS/JS language API lives at `monaco.typescript`
// (the old `monaco.languages.typescript` namespace is no longer exposed).

let monacoPromise = null

async function init() {
  const [
    { default: EditorWorker },
    { default: JsonWorker },
    { default: CssWorker },
    { default: HtmlWorker },
    { default: TsWorker },
  ] = await Promise.all([
    import('monaco-editor/editor/editor.worker.js?worker'),
    import('monaco-editor/language/json/json.worker.js?worker'),
    import('monaco-editor/language/css/css.worker.js?worker'),
    import('monaco-editor/language/html/html.worker.js?worker'),
    import('monaco-editor/language/typescript/ts.worker.js?worker'),
  ])

  self.MonacoEnvironment = {
    getWorker(_workerId, label) {
      switch (label) {
        case 'json':
          return new JsonWorker()
        case 'css':
        case 'scss':
        case 'less':
          return new CssWorker()
        case 'html':
        case 'handlebars':
        case 'razor':
          return new HtmlWorker()
        case 'typescript':
        case 'javascript':
          return new TsWorker()
        default:
          return new EditorWorker()
      }
    },
  }

  const monaco = await import('monaco-editor')

  // No project context in the browser: every import would be flagged as an error.
  const off = { noSemanticValidation: true, noSyntaxValidation: true }
  monaco.typescript.typescriptDefaults.setDiagnosticsOptions(off)
  monaco.typescript.javascriptDefaults.setDiagnosticsOptions(off)

  // tsconfig*.json, appsettings*.json and friends are JSONC. The 0.58 defaults flag
  // comments as errors (`comments: 'error'` overrides `allowComments`), so set both.
  const json = monaco.json.jsonDefaults
  json.setDiagnosticsOptions({
    ...json.diagnosticsOptions,
    validate: true, allowComments: true, comments: 'ignore', trailingCommas: 'ignore',
  })

  return monaco
}

export function loadMonaco() {
  if (!monacoPromise) {
    monacoPromise = init().catch((e) => {
      monacoPromise = null // allow retry after a failed load
      throw e
    })
  }
  return monacoPromise
}
