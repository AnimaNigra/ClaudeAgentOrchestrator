// A small stand-in for the monaco-editor namespace, enough to drive MonacoPane in jsdom.
// It copies two real Monaco behaviours the pane depends on:
// - createModel throws when a model with that URI already exists;
// - the diff editor reports a model that is disposed while it still shows it
//   ("TextModel got disposed before DiffEditorWidget model got reset").
import { vi } from 'vitest'

function emitter() {
  const listeners = new Set()
  return {
    on(fn) {
      listeners.add(fn)
      return { dispose: () => listeners.delete(fn) }
    },
    // Like Monaco's Emitter: a listener removed during delivery is not called.
    fire(e) {
      for (const fn of [...listeners]) if (listeners.has(fn)) fn(e)
    },
  }
}

export function createFakeMonaco() {
  const models = new Map()   // uri string → live model
  const editors = []
  const diffEditors = []
  const errors = []

  const Uri = {
    from: vi.fn(c => ({ ...c, toString: () => `${c.scheme}://${c.authority ?? ''}${c.path ?? ''}` })),
    file: vi.fn(p => Uri.from({ scheme: 'file', authority: '', path: p })),
  }

  let anon = 0
  function createModel(value, language, uri) {
    const key = uri ? uri.toString() : `inmemory://model/${++anon}`
    if (models.has(key)) throw new Error(`Cannot add model because it already exists: ${key}`)
    const change = emitter()
    const willDispose = emitter()
    let version = 1
    let nextVersion = 2
    const edit = (text) => {
      m.value = text
      version = nextVersion++
      change.fire({})
    }
    const m = {
      uri, language, value, disposed: false,
      getValue: () => m.value,
      getAlternativeVersionId: () => version,
      getFullModelRange: () => ({ full: true }),
      pushEditOperations: vi.fn((_sel, ops) => { edit(ops[0].text); return null }),
      setValue: vi.fn(edit),
      onDidChangeContent: fn => change.on(fn),
      onWillDispose: fn => willDispose.on(fn),
      isDisposed: () => m.disposed,
      dispose: vi.fn(() => {
        if (m.disposed) return
        willDispose.fire()
        m.disposed = true
        models.delete(key)
      }),
      // Test helpers: a user edit, and an undo back to an earlier version.
      type: edit,
      undoTo(text, toVersion) {
        m.value = text
        version = toVersion
        change.fire({})
      },
    }
    models.set(key, m)
    return m
  }

  function codeEditor(el, options = {}) {
    const ed = {
      el, options: { ...options }, model: options.model ?? null, commands: [], contextKeys: [],
      setModel: vi.fn(model => { ed.model = model }),
      getModel: () => ed.model,
      updateOptions: vi.fn(o => Object.assign(ed.options, o)),
      addCommand: vi.fn((keybinding, handler, context) => {
        ed.commands.push({ keybinding, handler, context })
        return `cmd${ed.commands.length}`
      }),
      createContextKey: vi.fn((key, value) => {
        ed.contextKeys.push({ key, value })
        return { set() {}, reset() {}, get: () => value }
      }),
      saveViewState: vi.fn(() => ({ cursor: 7 })),
      restoreViewState: vi.fn(),
      dispose: vi.fn(),
    }
    return ed
  }

  function diffEditor(el, options = {}) {
    const original = codeEditor()
    const modified = codeEditor()
    let subs = []
    const d = {
      el, options: { ...options }, model: null, original, modified,
      getOriginalEditor: () => original,
      getModifiedEditor: () => modified,
      setModel: vi.fn(model => {
        subs.forEach(s => s.dispose())
        subs = []
        d.model = model
        original.model = model?.original ?? null
        modified.model = model?.modified ?? null
        for (const x of model ? [model.original, model.modified] : []) {
          subs.push(x.onWillDispose(() => {
            errors.push('TextModel got disposed before DiffEditorWidget model got reset')
            d.setModel(null)
          }))
        }
      }),
      getModel: () => d.model,
      updateOptions: vi.fn(o => Object.assign(d.options, o)),
      addCommand: vi.fn((keybinding, handler, context) => modified.addCommand(keybinding, handler, context)),
      saveViewState: vi.fn(() => ({ diff: 3 })),
      restoreViewState: vi.fn(),
      dispose: vi.fn(),
    }
    return d
  }

  const monaco = {
    Uri,
    KeyMod: { CtrlCmd: 2048 },
    KeyCode: { KeyS: 49 },
    editor: {
      create: vi.fn((el, options) => {
        const ed = codeEditor(el, options)
        editors.push(ed)
        return ed
      }),
      createDiffEditor: vi.fn((el, options) => {
        const d = diffEditor(el, options)
        diffEditors.push(d)
        return d
      }),
      createModel: vi.fn(createModel),
      getModel: vi.fn(uri => models.get(uri.toString()) ?? null),
    },
  }

  return { monaco, models, editors, diffEditors, errors }
}
