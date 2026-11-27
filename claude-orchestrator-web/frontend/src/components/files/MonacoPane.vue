<template>
  <div class="flex flex-col h-full min-h-0 bg-gray-950">
    <!-- File header -->
    <div v-if="open" class="flex items-center gap-2 px-3 py-1 min-h-[30px] border-b border-gray-800 flex-shrink-0 text-xs">
      <span class="font-medium text-gray-200 truncate" :title="open.fullPath || open.path">{{ fileName }}</span>
      <span v-if="open.dirty" class="flex-shrink-0 text-yellow-400" title="Neuložené úpravy" aria-label="Neuložené úpravy">●</span>
      <span v-if="open.saving" class="flex-shrink-0 text-gray-500">Ukládám…</span>
      <div
        v-if="showToggle"
        role="group"
        aria-label="Zobrazení souboru"
        class="ml-auto flex flex-shrink-0 rounded border border-gray-700 overflow-hidden"
      >
        <button
          v-for="m in MODES"
          :key="m.value"
          type="button"
          :aria-pressed="String(open.mode === m.value)"
          class="px-2 py-0.5 transition-colors"
          :class="open.mode === m.value ? 'bg-gray-700 text-gray-100' : 'text-gray-400 hover:text-gray-100 hover:bg-gray-800'"
          @click="setMode(m.value)"
        >{{ m.label }}</button>
      </div>
    </div>

    <!-- Bars -->
    <div v-if="bar === 'conflict'" :class="BAR" class="bg-amber-950/50 text-amber-200">
      <span class="flex-1 min-w-0">Agent soubor mezitím změnil.</span>
      <button type="button" :class="BAR_BUTTON" @click="reload">Načíst jeho verzi</button>
      <button type="button" :class="BAR_BUTTON" @click="save({ force: true })">Přepsat mojí</button>
    </div>
    <div v-else-if="bar === 'changed'" :class="BAR" class="bg-amber-950/50 text-amber-200">
      <span class="flex-1 min-w-0">Soubor se změnil na disku.</span>
      <button type="button" :class="BAR_BUTTON" @click="reload">Načíst znovu</button>
      <button type="button" :class="BAR_BUTTON" @click="keepMine">Ponechat moje</button>
    </div>
    <div v-else-if="bar === 'deleted'" :class="BAR" class="bg-red-950/40 text-red-200">
      <span>Soubor byl smazán.</span>
      <span v-if="open.dirty" class="text-red-300/70">Ctrl+S ho znovu vytvoří.</span>
    </div>
    <div v-if="editorWanted && open.readOnly" :class="BAR" class="bg-gray-900 text-gray-400">
      Soubor není v UTF-8 — jen pro čtení.
    </div>
    <div v-if="error" :class="BAR" class="bg-red-950/40 text-red-300">
      <span class="flex-1 min-w-0 break-words">{{ error }}</span>
      <button type="button" aria-label="Zavřít chybu" class="flex-shrink-0 text-red-400 hover:text-red-200" @click="error = ''">✕</button>
    </div>

    <!-- Editor -->
    <div class="relative flex-1 min-h-0">
      <div v-show="showEditor && open.mode !== 'diff'" ref="codeHost" class="absolute inset-0" />
      <div v-show="showEditor && open.mode === 'diff'" ref="diffHost" class="absolute inset-0" />
      <div
        v-if="editorWanted && loadError"
        class="absolute inset-0 flex flex-col items-center justify-center gap-1 p-6 text-center text-sm text-gray-500"
      >
        <p>Editor se nepodařilo načíst.</p>
        <p class="text-xs text-gray-600 break-all">{{ loadError }}</p>
        <button type="button" class="mt-2 text-xs px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-gray-300" @click="loadEditor">Zkusit znovu</button>
      </div>
      <div
        v-else-if="placeholder"
        class="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-gray-500"
      >{{ placeholder }}</div>
    </div>
  </div>
</template>

<script>
// Bookkeeping per working model. The model lives in the files store and outlives this
// component, so this has to survive remounts too.
const appliedSeq = new WeakMap()   // model → open.diskSeq whose diskContent it holds
const viewStates = new WeakMap()   // model → cursor/scroll of the content editor
let paneCount = 0
</script>

<script setup>
// Monaco for the agent's open file: the content editor or a diff against HEAD, Ctrl+S
// saving, dirty tracking and the disk-change / conflict bars. The editors are created
// once per mount and only their models change. The working model belongs to the store
// (unsaved edits survive remounts); the HEAD and empty models are this pane's own.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useFilesStore } from '../../stores/files.js'
import { canDiff, languageOverride } from '../../services/fileTree.js'
import { loadMonaco } from '../../services/monacoLoader.js'

const MODES = [{ value: 'content', label: 'Obsah' }, { value: 'diff', label: 'Diff' }]
const BAR = 'flex items-center gap-2 px-3 py-1 border-b border-gray-800 flex-shrink-0 text-xs'
const BAR_BUTTON = 'flex-shrink-0 px-2 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-200'

const props = defineProps({
  agentId: { type: String, required: true },
})

const store = useFilesStore()
const open = computed(() => store.byAgent[props.agentId]?.open ?? null)

const codeHost = ref(null)
const diffHost = ref(null)
const monacoReady = ref(false)
const loadError = ref('')
const error = ref('')

const editorWanted = computed(() => !!open.value && !open.value.isBinary && !open.value.tooLarge)
const showEditor = computed(() => editorWanted.value && monacoReady.value)
const fileName = computed(() => open.value?.path.split('/').pop() ?? '')
// Also shown in diff mode, so the view can't get stuck there once the status is gone.
const showToggle = computed(() =>
  editorWanted.value && (canDiff(open.value.statusEntry) || open.value.mode === 'diff'))
const bar = computed(() => open.value?.banner ?? (open.value?.deleted ? 'deleted' : null))
const placeholder = computed(() => {
  const o = open.value
  if (!o) return 'Vyber soubor ve stromu.'
  if (o.isBinary) return 'Binární soubor — nelze zobrazit.'
  if (o.tooLarge) return 'Soubor je větší než 5 MB.'
  return monacoReady.value ? '' : 'Načítám editor…'
})

// Monaco objects stay out of Vue's reactivity.
let monaco = null
let codeEditor = null
let diffEditor = null
let attached = null        // { agentId, open, model, subs, head, headSrc, empty }
let applyingDisk = false
let unmounted = false
// Monaco's addCommand keybindings are global and never removed. A context key that only
// this pane's editors carry keeps Ctrl+S on this pane, and dead once it is gone.
const saveContext = `agentFilesPane${++paneCount}`

async function loadEditor() {
  loadError.value = ''
  try {
    const m = await loadMonaco()
    if (unmounted) return
    monaco = m
    monacoReady.value = true
  } catch (e) {
    if (!unmounted) loadError.value = e?.message || String(e)
  }
}

onMounted(loadEditor)

onBeforeUnmount(() => {
  unmounted = true
  detach()
  codeEditor?.dispose()
  diffEditor?.dispose()
  codeEditor = diffEditor = monaco = null
})

watch(
  [monacoReady, open, () => open.value?.mode, () => open.value?.deleted, () => open.value?.head,
    () => open.value?.readOnly, () => open.value?.isBinary, () => open.value?.tooLarge],
  sync,
  { flush: 'post' },
)
watch(() => open.value?.diskSeq, syncDisk, { flush: 'post' })
watch(open, () => { error.value = '' })

// ── Models and editors ──────────────────────────────────
function sync() {
  if (!monaco) return
  const o = open.value
  if (attached && attached.open !== o) detach()   // store replaces `open` on every open
  if (!o || o.isBinary || o.tooLarge) return
  if (!attached) attach(props.agentId, o)
  if (o.mode === 'diff') showDiff(attached, o)
  else showContent(attached, o)
}

function attach(agentId, o) {
  const uri = modelUri('agent', agentId, o.path)
  let model = store.getModel(agentId)
  if (!model || model.isDisposed() || model.uri.path !== uri.path) {
    model = createModel(o.diskContent ?? '', o.path, uri)
    store.setModel(agentId, model)
    appliedSeq.set(model, o.diskSeq)
    store.setSavedVersion(agentId, model.getAlternativeVersionId())
    store.setDirty(agentId, false)
  }
  const a = { agentId, open: o, model, subs: [], head: null, headSrc: null, empty: null }
  a.subs.push(
    // Subscribed before any editor shows the model, so this runs ahead of the diff
    // editor's own listener, which reports a model disposed while it still shows it.
    model.onWillDispose(() => { if (attached === a) detach() }),
    model.onDidChangeContent(() => {
      if (!applyingDisk) store.setDirty(agentId, model.getAlternativeVersionId() !== o.savedVersionId)
    }),
  )
  attached = a
  syncDisk()   // the file may have changed on disk while no pane showed it
}

function detach() {
  const a = attached
  if (!a) return
  attached = null
  if (codeEditor?.getModel() === a.model) {
    viewStates.set(a.model, codeEditor.saveViewState())
    codeEditor.setModel(null)
  }
  diffEditor?.setModel(null)
  a.subs.forEach(s => s.dispose())
  disposeDiffModels(a)
}

// Callers detach the diff editor first: it must never show a disposed model.
function disposeDiffModels(a) {
  a.head?.dispose()
  a.empty?.dispose()
  a.head = a.empty = a.headSrc = null
}

function showContent(a, o) {
  diffEditor?.setModel(null)
  disposeDiffModels(a)
  const ed = ensureCodeEditor()
  if (ed.getModel() !== a.model) {
    ed.setModel(a.model)
    const view = viewStates.get(a.model)
    if (view) ed.restoreViewState(view)
  }
  ed.updateOptions({ readOnly: !!o.readOnly })
}

// HEAD on the left. On the right the working model, i.e. what Ctrl+S writes; only a
// deleted file without unsaved edits (nothing to recreate) gets an empty read-only model.
// This is decided when the diff is (re)built, not on every dirty change, so undoing back
// to the saved text doesn't swap the model under the cursor (save() refuses it then).
function showDiff(a, o) {
  if (codeEditor?.getModel() === a.model) {
    viewStates.set(a.model, codeEditor.saveViewState())
    codeEditor.setModel(null)
  }
  const ed = ensureDiffEditor()
  const showEmpty = !!o.deleted && !o.dirty
  const headStale = !a.head || a.headSrc !== o.head
  if (headStale || ed.getModel()?.modified !== (showEmpty ? a.empty : a.model)) {
    ed.setModel(null)
    if (headStale) {
      a.head?.dispose()
      a.head = createModel(o.head?.content ?? '', o.path, modelUri('agent-head', a.agentId, o.path))
      a.headSrc = o.head
    }
    if (showEmpty && !a.empty) a.empty = createModel('', o.path, modelUri('agent-empty', a.agentId, o.path))
    ed.setModel({ original: a.head, modified: showEmpty ? a.empty : a.model })
  }
  ed.updateOptions({ readOnly: showEmpty || !!o.readOnly })
}

function ensureCodeEditor() {
  if (!codeEditor) {
    codeEditor = monaco.editor.create(codeHost.value, {
      model: null, theme: 'vs-dark', automaticLayout: true, readOnly: false,
    })
    bindSave(codeEditor, [codeEditor])
  }
  return codeEditor
}

function ensureDiffEditor() {
  if (!diffEditor) {
    diffEditor = monaco.editor.createDiffEditor(diffHost.value, {
      theme: 'vs-dark', automaticLayout: true, readOnly: false, originalEditable: false,
    })
    bindSave(diffEditor, [diffEditor.getOriginalEditor(), diffEditor.getModifiedEditor()])
  }
  return diffEditor
}

function bindSave(ed, scopes) {
  for (const scope of scopes) scope.createContextKey(saveContext, true)
  ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => save(), saveContext)
}

// Unique per agent: Uri.file(fullPath) would collide when two agents open one file.
function modelUri(scheme, agentId, path) {
  return monaco.Uri.from({ scheme, authority: agentId, path: '/' + path })
}

function createModel(text, path, uri) {
  monaco.editor.getModel(uri)?.dispose()   // a leftover would make createModel throw
  return monaco.editor.createModel(text, languageOverride(path), uri)
}

// ── Disk content ────────────────────────────────────────
// The store bumps diskSeq when it silently reloaded the file (no unsaved edits).
function syncDisk() {
  const a = attached
  const o = open.value
  if (!a || a.open !== o || appliedSeq.get(a.model) === o.diskSeq) return
  if (o.dirty) return   // edits win; the store shows the 'changed' bar instead
  replaceText(a.model, o.diskContent ?? '')
  appliedSeq.set(a.model, o.diskSeq)
  store.setSavedVersion(a.agentId, a.model.getAlternativeVersionId())
  store.setDirty(a.agentId, false)
}

// One undoable edit; the cursor and scroll position stay where they were.
function replaceText(model, text) {
  if (model.getValue() === text) return
  const ed = codeEditor?.getModel() === model ? codeEditor
    : diffEditor?.getModel()?.modified === model ? diffEditor : null
  const view = ed?.saveViewState()
  applyingDisk = true
  try {
    model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null)
  } finally {
    applyingDisk = false
  }
  if (view) ed.restoreViewState(view)
}

// ── Actions ─────────────────────────────────────────────
async function save({ force = false } = {}) {
  const a = attached
  if (!a) return
  const o = a.open
  if (o.readOnly || o.isBinary || o.tooLarge) return
  if (o.deleted && !o.dirty) return   // no edits to keep: don't turn a deletion into an empty file
  error.value = ''
  const version = a.model.getAlternativeVersionId()
  try {
    const result = await store.save(a.agentId, a.model.getValue(), { force })
    if (result !== 'saved') return
    // The user may have typed during the PUT: only what was sent counts as saved.
    if (store.byAgent[a.agentId]?.open === o && !a.model.isDisposed()) {
      store.setSavedVersion(a.agentId, version)
      store.setDirty(a.agentId, a.model.getAlternativeVersionId() !== version)
    }
    store.scheduleStatusRefresh(a.agentId)   // no hook fires for our own write
  } catch (e) {
    if (attached === a) error.value = `Uložení selhalo: ${e.message}`
  }
}

async function setMode(mode) {
  const agentId = props.agentId
  if (!open.value || open.value.mode === mode) return
  error.value = ''
  try {
    await store.setMode(agentId, mode)
  } catch (e) {
    if (agentId === props.agentId) error.value = `Diff se nepodařilo načíst: ${e.message}`
  }
}

async function reload() {
  const agentId = props.agentId
  error.value = ''
  try {
    await store.reloadFromDisk(agentId)
  } catch (e) {
    if (agentId === props.agentId) error.value = `Soubor se nepodařilo načíst: ${e.message}`
  }
}

function keepMine() {
  store.keepMine(props.agentId)
}
</script>
