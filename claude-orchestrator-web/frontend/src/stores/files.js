import { defineStore } from 'pinia'
import { reactive, markRaw, onScopeDispose } from 'vue'
import * as signalR from '@microsoft/signalr'
import { filesApi } from '../services/filesApi.js'
import { ancestorsOf, staleDirs } from '../services/fileTree.js'
import * as readerApi from '../services/readerApi.js'

const STATUS_DEBOUNCE_MS = 1000

const emptyAgent = () => ({
  info: null, dirs: {}, expanded: [], status: [], open: null, loading: false, error: null,
})

// A folder git still lists deleted files under, so its listing 404s (R10).
const isDeletedDir = (files, dir) =>
  !!dir && files.some(f => f.status === 'D' && f.path.startsWith(dir + '/'))

// Expanded and not hidden under a collapsed parent.
const isVisible = (expanded, dir) => ancestorsOf(dir).slice(0, -1).every(a => expanded.includes(a))

// The root plus every visible expanded folder: the listings the tree shows.
const shownDirs = s => ['', ...s.expanded.filter(d => isVisible(s.expanded, d))]

// `file` is the disk version, or the HEAD version for a file that is gone from disk.
function newOpen(path, file, { deleted, head, statusEntry }) {
  return {
    path, fullPath: file.fullPath, mtime: deleted ? null : file.mtime, lastSavedMtime: null,
    hasBom: file.hasBom, eol: file.eol, readOnly: file.readOnly, isBinary: file.isBinary,
    tooLarge: file.tooLarge, deleted, statusEntry, mode: deleted ? 'diff' : 'content',
    diskContent: deleted ? '' : file.content, diskSeq: 0, head,
    dirty: false, savedVersionId: null, banner: null, saving: false,
  }
}

function applyDisk(o, file) {
  Object.assign(o, {
    mtime: file.mtime, hasBom: file.hasBom, eol: file.eol, readOnly: file.readOnly,
    isBinary: file.isBinary, tooLarge: file.tooLarge, deleted: false,
    diskContent: file.content, diskSeq: o.diskSeq + 1,
  })
}

// Per-agent state of the "Soubory" panel: tree, git status and the one open file.
// Monaco models live here too (not in the component) so unsaved edits survive remounts.
export const useFilesStore = defineStore('files', () => {
  const byAgent = reactive({})

  // Non-reactive bookkeeping, keyed by agentId.
  const models = new Map()        // Monaco model (markRaw)
  const watched = new Map()       // { path, ready: Promise<boolean> } — one watch per agent
  const statusTimers = new Map()  // pending debounced status refresh
  const inits = new Map()         // in-flight init
  const pending = new Map()       // disk event that arrived while a save was in flight
  const diskMtime = new Map()     // newest mtime seen on disk for the open file
  const saves = new Map()         // in-flight save (saves of one agent run in sequence)
  const latest = new Map()        // `${kind}:${agentId}` → token of the newest request
  let hub = null

  function begin(key) {
    const token = {}
    latest.set(key, token)
    return () => latest.get(key) === token
  }

  const alive = (agentId, s) => byAgent[agentId] === s

  function stateOf(agentId) {
    if (!byAgent[agentId]) byAgent[agentId] = emptyAgent()
    return byAgent[agentId]
  }

  // ── Tree ──────────────────────────────────────────────
  // First call loads info, root, the path to the agent's folder and status;
  // later calls only reload the git status. Failures land in `error`.
  function init(agentId) {
    const s = stateOf(agentId)
    if (s.info) return refreshStatus(agentId)
    let p = inits.get(agentId)
    if (!p) {
      p = loadTree(agentId, s).finally(() => { if (inits.get(agentId) === p) inits.delete(agentId) })
      inits.set(agentId, p)
    }
    return p
  }

  async function loadTree(agentId, s) {
    s.loading = true
    s.error = null
    try {
      const info = await filesApi.getInfo(agentId)
      if (!alive(agentId, s)) return
      s.info = info
      const path = ancestorsOf(info.cwdPath)
      s.expanded = [...new Set([...s.expanded, ...path])]
      await Promise.all([loadStatus(agentId), ...['', ...path].map(d => loadDir(agentId, s, d))])
    } catch (e) {
      if (alive(agentId, s)) s.error = e.message
    } finally {
      s.loading = false
    }
  }

  async function loadDir(agentId, s, dir) {
    try {
      const { entries, total } = await filesApi.listDir(agentId, dir)
      if (alive(agentId, s)) s.dirs[dir] = { entries, total }
    } catch (e) {
      if (!alive(agentId, s)) return
      if (isDeletedDir(s.status, dir)) s.dirs[dir] = { entries: [], total: 0 }
      else s.error = e.message
    }
  }

  // Expanding always re-lists the folder (the cached listing shows meanwhile).
  async function toggleDir(agentId, dir) {
    const s = byAgent[agentId]
    if (!s) return
    const i = s.expanded.indexOf(dir)
    if (i >= 0) {
      s.expanded.splice(i, 1)
      return
    }
    s.expanded.push(dir)
    await loadDir(agentId, s, dir)
  }

  // Reloads the git status. With `relist`, also re-lists the shown folders whose listing
  // lacks a changed path, so files and folders the agent creates show up (only these;
  // listings are not otherwise refreshed until ↻).
  async function loadStatus(agentId, { relist = false } = {}) {
    const s = byAgent[agentId]
    if (!s) return
    const isLatest = begin(`status:${agentId}`)
    try {
      const files = await filesApi.getStatus(agentId)
      if (!isLatest() || !alive(agentId, s)) return
      s.status = files
      if (s.open) s.open.statusEntry = files.find(f => f.path === s.open.path) ?? null
      if (relist)
        await Promise.all(staleDirs(files, s.dirs, new Set(shownDirs(s))).map(d => loadDir(agentId, s, d)))
    } catch (e) {
      if (alive(agentId, s)) s.error = e.message
    }
  }

  const refreshStatus = agentId => loadStatus(agentId, { relist: true })

  // The ↻ button: status plus every visible listing; retries a failed init.
  async function refreshTree(agentId) {
    const s = byAgent[agentId]
    if (!s?.info) return init(agentId)
    s.error = null
    await Promise.all([loadStatus(agentId), ...shownDirs(s).map(d => loadDir(agentId, s, d))])
  }

  // Coalesces a burst of files_changed into one reload at most 1 s after the
  // first event. The timer is not restarted, so a busy agent can't starve it.
  function scheduleStatusRefresh(agentId) {
    if (!byAgent[agentId]?.info || statusTimers.has(agentId)) return
    statusTimers.set(agentId, setTimeout(() => {
      statusTimers.delete(agentId)
      refreshStatus(agentId)
    }, STATUS_DEBOUNCE_MS))
  }

  // ── Watching ──────────────────────────────────────────
  function watchOpen(agentId, fullPath) {
    if (watched.get(agentId)?.path === fullPath) return
    unwatchOpen(agentId)
    const ready = Promise.resolve().then(() => readerApi.watch(fullPath)).then(() => true, () => false)
    watched.set(agentId, { path: fullPath, ready })
  }

  // Waits for the watch request so the backend's ref-count never sees them reversed.
  function unwatchOpen(agentId) {
    const w = watched.get(agentId)
    if (!w) return
    watched.delete(agentId)
    w.ready.then(ok => ok && readerApi.unwatch(w.path)).catch(() => {})
  }

  function ensureHub() {
    if (hub) return
    hub = new signalR.HubConnectionBuilder().withUrl('/hubs/reader').withAutomaticReconnect().build()
    hub.on('FileChanged', (fullPath, mtime) => onFileChanged(fullPath, mtime))
    hub.on('FileDeleted', fullPath => onFileDeleted(fullPath))
    hub.start().catch(() => {})   // no hub = no live updates; the panel still works
  }

  // ── Open file ─────────────────────────────────────────
  // 'needs-confirm' when unsaved edits would be lost (call again with discard),
  // 'stale' when a newer openFile won; rejects on API errors (old file stays).
  async function openFile(agentId, path, { discard = false } = {}) {
    const s = stateOf(agentId)
    if (s.open?.dirty && !discard) return 'needs-confirm'
    ensureHub()
    const isLatest = begin(`open:${agentId}`)
    const statusEntry = s.status.find(f => f.path === path) ?? null
    let deleted = statusEntry?.status === 'D'
    const file = deleted ? null : await filesApi.getContent(agentId, path)
    if (!file) deleted = true
    const head = deleted ? await filesApi.getHead(agentId, path) : null
    if (!isLatest() || !alive(agentId, s)) return 'stale'
    if (s.open?.dirty && !discard) return 'needs-confirm'
    if (deleted && !head) throw new Error(`Soubor ${path} neexistuje.`)

    disposeModel(agentId)
    pending.delete(agentId)
    diskMtime.delete(agentId)
    s.open = newOpen(path, file ?? head, { deleted, head, statusEntry })
    if (deleted) unwatchOpen(agentId)
    else watchOpen(agentId, file.fullPath)
    return 'opened'
  }

  async function setMode(agentId, mode) {
    const o = byAgent[agentId]?.open
    if (!o) return
    if (mode === 'diff') {
      const head = await filesApi.getHead(agentId, o.statusEntry?.oldPath ?? o.path)
      if (byAgent[agentId]?.open !== o) return
      o.head = head
    }
    o.mode = mode
  }

  function setDirty(agentId, dirty) {
    const o = byAgent[agentId]?.open
    if (o) o.dirty = !!dirty
  }

  function setSavedVersion(agentId, versionId) {
    const o = byAgent[agentId]?.open
    if (o) o.savedVersionId = versionId
  }

  // Resolves 'saved' | 'conflict'; rejects on other errors with `dirty` untouched.
  // A save issued while another is in flight waits for it, so it sends the new mtime.
  function save(agentId, content, opts = {}) {
    const o = byAgent[agentId]?.open
    const prev = saves.get(agentId)
    const run = prev
      ? prev.catch(() => {}).then(() => putContent(agentId, o, content, opts))
      : putContent(agentId, o, content, opts)
    saves.set(agentId, run)
    const done = () => { if (saves.get(agentId) === run) saves.delete(agentId) }
    run.then(done, done)
    return run
  }

  async function putContent(agentId, o, content, { force = false } = {}) {
    if (!o) throw new Error('Není otevřený žádný soubor.')
    if (byAgent[agentId]?.open !== o) throw new Error(`Soubor ${o.path} už není otevřený.`)
    o.saving = true
    try {
      const res = await filesApi.saveContent(agentId, {
        path: o.path, content, expectedMtime: o.mtime, force, hasBom: o.hasBom, eol: o.eol,
      })
      if (res.conflict) {
        diskMtime.set(agentId, res.currentMtime)
        o.banner = 'conflict'
        return 'conflict'
      }
      Object.assign(o, {
        mtime: res.mtime, lastSavedMtime: res.mtime, diskContent: content,
        dirty: false, deleted: false, banner: null,
      })
      if (byAgent[agentId]?.open === o) watchOpen(agentId, o.fullPath)
      return 'saved'
    } finally {
      o.saving = false
      const ev = pending.get(agentId)
      pending.delete(agentId)
      if (ev && byAgent[agentId]?.open === o) {
        if (ev.deleted) markDeleted(o)
        else diskChanged(agentId, o, ev.mtime)
      }
    }
  }

  async function reloadFromDisk(agentId) {
    const o = byAgent[agentId]?.open
    if (!o) return
    const isLatest = begin(`disk:${agentId}`)
    const file = await filesApi.getContent(agentId, o.path)
    if (!isLatest() || byAgent[agentId]?.open !== o) return
    if (!file) return markDeleted(o)
    applyDisk(o, file)
    Object.assign(o, { dirty: false, banner: null })
    diskMtime.delete(agentId)
    watchOpen(agentId, o.fullPath)
  }

  // "Keep mine": the next save is checked against the version now on disk.
  function keepMine(agentId) {
    const o = byAgent[agentId]?.open
    if (!o) return
    if (diskMtime.has(agentId)) o.mtime = diskMtime.get(agentId)
    o.banner = null
  }

  // ── Disk events (/hubs/reader, shared with the Reader) ──
  // The version the editor is based on, or the echo of our own save.
  const isKnownMtime = (o, mtime) => mtime === o.mtime || mtime === o.lastSavedMtime

  function forOpen(fullPath, fn) {
    for (const [agentId, s] of Object.entries(byAgent))
      if (s.open?.fullPath === fullPath) fn(agentId, s.open)
  }

  function onFileChanged(fullPath, mtime) {
    forOpen(fullPath, (agentId, o) => {
      if (isKnownMtime(o, mtime)) return
      if (o.saving) pending.set(agentId, { mtime })
      else diskChanged(agentId, o, mtime)
    })
  }

  function onFileDeleted(fullPath) {
    forOpen(fullPath, (agentId, o) => {
      if (o.saving) pending.set(agentId, { deleted: true })
      else markDeleted(o)
    })
  }

  function markDeleted(o) {
    o.deleted = true
    o.banner = 'deleted'
  }

  function diskChanged(agentId, o, mtime) {
    if (isKnownMtime(o, mtime)) return   // re-checked: a replayed event may echo our save
    diskMtime.set(agentId, mtime)
    if (o.banner === 'conflict') return   // its bar already offers reload / overwrite
    if (o.dirty) o.banner = 'changed'
    else reloadQuietly(agentId, o)
  }

  async function reloadQuietly(agentId, o) {
    const isLatest = begin(`disk:${agentId}`)
    let file
    try { file = await filesApi.getContent(agentId, o.path) } catch { return }
    if (!isLatest() || byAgent[agentId]?.open !== o) return
    if (!file) return markDeleted(o)
    if (o.dirty) {               // the user started typing meanwhile
      o.banner = 'changed'
      return
    }
    applyDisk(o, file)
    o.banner = null
    diskMtime.delete(agentId)
    watchOpen(agentId, o.fullPath)   // no-op when already watched
  }

  // ── Unsaved edits, agent exit ─────────────────────────
  const hasUnsaved = agentId => !!byAgent[agentId]?.open?.dirty
  const anyUnsaved = () => Object.keys(byAgent).some(hasUnsaved)

  // Always discards; the kill confirmation happens before this.
  function forgetAgent(agentId) {
    unwatchOpen(agentId)
    disposeModel(agentId)
    clearTimeout(statusTimers.get(agentId))
    for (const m of [statusTimers, inits, pending, diskMtime, saves]) m.delete(agentId)
    for (const kind of ['status', 'open', 'disk']) latest.delete(`${kind}:${agentId}`)
    delete byAgent[agentId]
  }

  // ── Monaco models (never reactive) ────────────────────
  function setModel(agentId, model) {
    const old = models.get(agentId)
    if (old && old !== model) old.dispose?.()
    if (model) models.set(agentId, markRaw(model))
    else models.delete(agentId)
  }

  const getModel = agentId => models.get(agentId) ?? null

  function disposeModel(agentId) {
    models.get(agentId)?.dispose?.()
    models.delete(agentId)
  }

  function onBeforeUnload(e) {
    if (!anyUnsaved()) return
    e.preventDefault()
    e.returnValue = ''
  }
  window.addEventListener('beforeunload', onBeforeUnload)
  onScopeDispose(() => {
    window.removeEventListener('beforeunload', onBeforeUnload)
    statusTimers.forEach(clearTimeout)
    hub?.stop().catch(() => {})
  })

  return {
    byAgent,
    init, toggleDir, refreshStatus, refreshTree, scheduleStatusRefresh,
    openFile, setMode, setDirty, setSavedVersion, save, reloadFromDisk, keepMine,
    onFileChanged, onFileDeleted, hasUnsaved, anyUnsaved, forgetAgent,
    setModel, getModel, disposeModel,
  }
})
