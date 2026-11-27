import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

// Zachytí handlery /hubs/reader, aby testy šly řídit skutečnými událostmi.
const hubHandlers = {}
vi.mock('@microsoft/signalr', () => ({
  HubConnectionBuilder: class {
    withUrl(url) { hubHandlers.url = url; return this }
    withAutomaticReconnect() { return this }
    build() {
      return {
        on: (name, fn) => { hubHandlers[name] = fn },
        onreconnected() {},
        onclose() {},
        start: async () => {},
        stop: async () => {},
      }
    }
  },
}))
vi.mock('../services/filesApi.js', () => ({
  filesApi: {
    getInfo: vi.fn(), listDir: vi.fn(), getStatus: vi.fn(),
    getContent: vi.fn(), getHead: vi.fn(), saveContent: vi.fn(),
  },
}))
vi.mock('../services/readerApi.js', () => ({ watch: vi.fn(), unwatch: vi.fn() }))

import { useFilesStore } from './files.js'
import { filesApi } from '../services/filesApi.js'
import * as readerApi from '../services/readerApi.js'

const PATH = 'web/src/a.js'
const FULL = 'C:\\repo\\web\\src\\a.js'

const content = (over = {}) => ({
  path: PATH, fullPath: FULL, content: 'puvodni', mtime: 10,
  hasBom: false, eol: 'crlf', isBinary: false, tooLarge: false, readOnly: false, ...over,
})

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

function mockBackend() {
  filesApi.getInfo.mockResolvedValue({ root: 'C:\\repo', cwdPath: 'web/src', isGitRepo: true, branch: 'main' })
  filesApi.listDir.mockImplementation(async (_, dir) => ({ entries: [{ name: 'x', path: dir ? `${dir}/x` : 'x', isDir: false, ignored: false }], total: 1 }))
  filesApi.getStatus.mockResolvedValue([])
  filesApi.getContent.mockResolvedValue(content())
  filesApi.getHead.mockResolvedValue(content({ content: 'head', mtime: 0 }))
  readerApi.watch.mockResolvedValue()
  readerApi.unwatch.mockResolvedValue()
}

// Agent a1 s inicializovaným stromem a otevřeným souborem PATH.
async function openedStore() {
  const s = useFilesStore()
  await s.init('a1')
  await s.openFile('a1', PATH)
  await flush()
  return s
}

describe('files store — strom', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.resetAllMocks(); mockBackend() })
  afterEach(() => { useFilesStore().$dispose(); vi.useRealTimers() })

  it('init rozbalí cestu ke složce agenta', async () => {
    const s = useFilesStore()
    await s.init('a1')
    const a = s.byAgent.a1
    expect(a.info.root).toBe('C:\\repo')
    expect(a.expanded).toEqual(expect.arrayContaining(['web', 'web/src']))
    expect(filesApi.listDir.mock.calls.map(c => c[1]).sort()).toEqual(['', 'web', 'web/src'])
    expect(Object.keys(a.dirs).sort()).toEqual(['', 'web', 'web/src'])
    expect(a.dirs['web/src']).toEqual({ entries: [expect.objectContaining({ path: 'web/src/x' })], total: 1 })
    expect(filesApi.getStatus).toHaveBeenCalledWith('a1')
    expect(a.loading).toBe(false)
    expect(a.error).toBeNull()
  })

  it('init bez pracovní složky nastaví chybu a nevyhodí', async () => {
    filesApi.getInfo.mockRejectedValue(new Error('Agent nemá pracovní složku.'))
    const s = useFilesStore()
    await expect(s.init('a1')).resolves.toBeUndefined()
    expect(s.byAgent.a1.error).toBe('Agent nemá pracovní složku.')
    expect(s.byAgent.a1.info).toBeNull()
    expect(s.byAgent.a1.loading).toBe(false)
  })

  it('opakovaný init jen znovu načte git stav', async () => {
    const s = useFilesStore()
    await Promise.all([s.init('a1'), s.init('a1')])
    await s.init('a1')
    expect(filesApi.getInfo).toHaveBeenCalledTimes(1)
    expect(filesApi.listDir).toHaveBeenCalledTimes(3)
    expect(filesApi.getStatus).toHaveBeenCalledTimes(2)
  })

  it('toggleDir rozbalí a načte složku, podruhé ji sbalí', async () => {
    const s = useFilesStore()
    await s.init('a1')
    await s.toggleDir('a1', 'lib')
    expect(s.byAgent.a1.expanded).toContain('lib')
    expect(s.byAgent.a1.dirs.lib.entries[0].path).toBe('lib/x')
    await s.toggleDir('a1', 'lib')
    expect(s.byAgent.a1.expanded).not.toContain('lib')
  })

  it('rozbalení smazané složky dá prázdný výpis, jiná chyba skončí v error', async () => {
    filesApi.getStatus.mockResolvedValue([{ path: 'old/gone.js', status: 'D', oldPath: null }])
    const s = useFilesStore()
    await s.init('a1')
    filesApi.listDir.mockRejectedValue(new Error('Složka neexistuje.'))

    await s.toggleDir('a1', 'old')
    expect(s.byAgent.a1.dirs.old).toEqual({ entries: [], total: 0 })
    expect(s.byAgent.a1.error).toBeNull()

    await s.toggleDir('a1', 'real')
    expect(s.byAgent.a1.error).toBe('Složka neexistuje.')
  })

  it('refreshStatus obnoví statusEntry otevřeného souboru', async () => {
    const s = await openedStore()
    expect(s.byAgent.a1.open.statusEntry).toBeNull()
    filesApi.getStatus.mockResolvedValue([{ path: PATH, status: 'M', oldPath: null }])
    await s.refreshStatus('a1')
    expect(s.byAgent.a1.status).toHaveLength(1)
    expect(s.byAgent.a1.open.statusEntry.status).toBe('M')
  })

  it('refreshTree znovu načte stav i rozbalené složky', async () => {
    const s = useFilesStore()
    await s.init('a1')
    vi.clearAllMocks()
    await s.refreshTree('a1')
    expect(filesApi.getStatus).toHaveBeenCalledTimes(1)
    expect(filesApi.listDir.mock.calls.map(c => c[1]).sort()).toEqual(['', 'web', 'web/src'])
  })

  // Výpisy podle stromu { složka: ['soubor', 'podslozka/'] }; `disk` se dá měnit za běhu testu.
  function mockTree(disk) {
    filesApi.listDir.mockImplementation(async (_, dir) => {
      const entries = (disk[dir] ?? []).map((p) => {
        const isDir = p.endsWith('/')
        const path = isDir ? p.slice(0, -1) : p
        return { name: path.split('/').pop(), path, isDir, ignored: false }
      })
      return { entries, total: entries.length }
    })
  }
  const listed = () => filesApi.listDir.mock.calls.map(c => c[1]).sort()
  const pathsIn = (s, dir) => s.byAgent.a1.dirs[dir].entries.map(e => e.path)

  it('refreshStatus znovu načte rozbalenou složku, ve které agent vytvořil soubor', async () => {
    const disk = { '': ['web/'], web: ['web/src/'], 'web/src': ['web/src/a.js'] }
    mockTree(disk)
    const s = useFilesStore()
    await s.init('a1')
    filesApi.listDir.mockClear()

    disk['web/src'] = ['web/src/a.js', 'web/src/new.js']
    filesApi.getStatus.mockResolvedValue([{ path: 'web/src/new.js', status: 'U', oldPath: null }])
    await s.refreshStatus('a1')
    expect(listed()).toEqual(['web/src'])
    expect(pathsIn(s, 'web/src')).toEqual(['web/src/a.js', 'web/src/new.js'])

    // Už je ve výpisu: další obnovení stavu složku znovu nenačítá.
    filesApi.listDir.mockClear()
    await s.refreshStatus('a1')
    expect(filesApi.listDir).not.toHaveBeenCalled()
  })

  it('soubor v nové podsložce rozbalené složky přidá do výpisu tu podsložku', async () => {
    const disk = { '': ['web/'], web: ['web/src/'], 'web/src': ['web/src/a.js'] }
    mockTree(disk)
    const s = useFilesStore()
    await s.init('a1')
    filesApi.listDir.mockClear()

    disk['web/src'] = ['web/src/gen/', 'web/src/a.js']
    filesApi.getStatus.mockResolvedValue([{ path: 'web/src/gen/out/b.js', status: 'U', oldPath: null }])
    await s.refreshStatus('a1')
    expect(listed()).toEqual(['web/src'])
    expect(s.byAgent.a1.dirs['web/src'].entries[0]).toEqual(
      { name: 'gen', path: 'web/src/gen', isDir: true, ignored: false })
  })

  it('refreshStatus nenačítá sbalené, skryté ani nezměněné složky', async () => {
    const disk = { '': ['lib/', 'web/'], web: ['web/src/'], 'web/src': ['web/src/a.js'], lib: [] }
    mockTree(disk)
    const s = useFilesStore()
    await s.init('a1')
    await s.toggleDir('a1', 'lib')
    await s.toggleDir('a1', 'lib')          // lib má výpis v cache, ale je sbalená
    await s.toggleDir('a1', 'web')          // web/src zůstává rozbalená pod sbalenou web
    filesApi.listDir.mockClear()

    filesApi.getStatus.mockResolvedValue([
      { path: 'web/src/a.js', status: 'M', oldPath: null },        // ve výpisu je
      { path: 'web/src/gone.js', status: 'D', oldPath: null },     // smazané doplní withDeleted
      { path: 'web/src/b.js', status: 'U', oldPath: null },        // web/src není vidět
      { path: 'lib/new.js', status: 'U', oldPath: null },          // lib je sbalená
      { path: 'bin/tool.sh', status: 'M', oldPath: null },         // bin backend nevypisuje
    ])
    await s.refreshStatus('a1')
    expect(filesApi.listDir).not.toHaveBeenCalled()
  })

  it('refreshTree načte každou složku jen jednou, i když v ní přibyl soubor', async () => {
    const disk = { '': ['web/'], web: ['web/src/'], 'web/src': ['web/src/a.js'] }
    mockTree(disk)
    const s = useFilesStore()
    await s.init('a1')
    filesApi.listDir.mockClear()

    disk['web/src'] = ['web/src/a.js', 'web/src/new.js']
    filesApi.getStatus.mockResolvedValue([{ path: 'web/src/new.js', status: 'U', oldPath: null }])
    await s.refreshTree('a1')
    expect(listed()).toEqual(['', 'web', 'web/src'])
    expect(pathsIn(s, 'web/src')).toContain('web/src/new.js')
  })

  it('files_changed se sloučí do jednoho načtení stavu', async () => {
    vi.useFakeTimers()
    const s = useFilesStore()
    await s.init('a1')
    filesApi.getStatus.mockClear()

    s.scheduleStatusRefresh('a1')
    s.scheduleStatusRefresh('a1')
    s.scheduleStatusRefresh('a1')
    await vi.advanceTimersByTimeAsync(999)
    expect(filesApi.getStatus).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(filesApi.getStatus).toHaveBeenCalledTimes(1)

    s.scheduleStatusRefresh('a1')
    await vi.advanceTimersByTimeAsync(1000)
    expect(filesApi.getStatus).toHaveBeenCalledTimes(2)
  })

  it('scheduleStatusRefresh ignoruje agenta bez otevřené záložky', async () => {
    vi.useFakeTimers()
    const s = useFilesStore()
    s.scheduleStatusRefresh('a2')
    await vi.advanceTimersByTimeAsync(2000)
    expect(filesApi.getStatus).not.toHaveBeenCalled()
    expect(s.byAgent.a2).toBeUndefined()
  })
})

describe('files store — otevření souboru', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.resetAllMocks(); mockBackend() })
  afterEach(() => { useFilesStore().$dispose() })

  it('otevře soubor, převezme metadata a začne ho sledovat', async () => {
    const s = useFilesStore()
    await s.init('a1')
    await expect(s.openFile('a1', PATH)).resolves.toBe('opened')
    await flush()
    expect(s.byAgent.a1.open).toMatchObject({
      path: PATH, fullPath: FULL, mtime: 10, lastSavedMtime: null, hasBom: false, eol: 'crlf',
      readOnly: false, isBinary: false, tooLarge: false, deleted: false, statusEntry: null,
      mode: 'content', diskContent: 'puvodni', head: null, dirty: false, savedVersionId: null,
      banner: null, saving: false,
    })
    expect(readerApi.watch).toHaveBeenCalledWith(FULL)
    expect(hubHandlers.url).toBe('/hubs/reader')
  })

  it('přepnutí na jiný soubor zruší sledování předchozího a uvolní jeho model', async () => {
    const s = await openedStore()
    const model = { dispose: vi.fn() }
    s.setModel('a1', model)
    expect(s.getModel('a1')).toBe(model)
    filesApi.getContent.mockResolvedValue(content({ path: 'b.js', fullPath: 'C:\\repo\\b.js' }))

    await s.openFile('a1', 'b.js')
    await flush()
    expect(readerApi.unwatch).toHaveBeenCalledWith(FULL)
    expect(readerApi.watch).toHaveBeenLastCalledWith('C:\\repo\\b.js')
    expect(model.dispose).toHaveBeenCalled()
    expect(s.getModel('a1')).toBeNull()
  })

  it('znovuotevření stejného souboru ho nezačne sledovat podruhé', async () => {
    const s = await openedStore()
    await s.openFile('a1', PATH)
    await flush()
    expect(readerApi.watch).toHaveBeenCalledTimes(1)
    expect(readerApi.unwatch).not.toHaveBeenCalled()
  })

  it('s neuloženými úpravami vrátí needs-confirm a nic nezmění', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    await expect(s.openFile('a1', 'b.js')).resolves.toBe('needs-confirm')
    expect(s.byAgent.a1.open.path).toBe(PATH)
    expect(filesApi.getContent).toHaveBeenCalledTimes(1)

    filesApi.getContent.mockResolvedValue(content({ path: 'b.js', fullPath: 'C:\\repo\\b.js' }))
    await expect(s.openFile('a1', 'b.js', { discard: true })).resolves.toBe('opened')
    expect(s.byAgent.a1.open.path).toBe('b.js')
    expect(s.byAgent.a1.open.dirty).toBe(false)
  })

  it('smazaný soubor se otevře jako diff proti HEAD a nesleduje se', async () => {
    filesApi.getStatus.mockResolvedValue([{ path: PATH, status: 'D', oldPath: null }])
    const s = useFilesStore()
    await s.init('a1')
    await s.openFile('a1', PATH)
    await flush()
    const o = s.byAgent.a1.open
    expect(o).toMatchObject({ mode: 'diff', deleted: true, diskContent: '', mtime: null, fullPath: FULL })
    expect(o.head.content).toBe('head')
    expect(o.statusEntry.status).toBe('D')
    expect(filesApi.getContent).not.toHaveBeenCalled()
    expect(readerApi.watch).not.toHaveBeenCalled()
  })

  it('chyba při načtení se propaguje a předchozí soubor zůstane', async () => {
    const s = await openedStore()
    filesApi.getContent.mockRejectedValue(new Error('Přístup odepřen.'))
    await expect(s.openFile('a1', 'b.js')).rejects.toThrow('Přístup odepřen.')
    expect(s.byAgent.a1.open.path).toBe(PATH)
  })

  it('pomalejší starší otevření nepřepíše novější', async () => {
    const s = useFilesStore()
    await s.init('a1')
    const slow = deferred()
    filesApi.getContent.mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(content({ path: 'b.js', fullPath: 'C:\\repo\\b.js' }))
    const first = s.openFile('a1', PATH)
    await s.openFile('a1', 'b.js')
    slow.resolve(content())
    await first
    expect(s.byAgent.a1.open.path).toBe('b.js')
  })

  it('setMode diff načte HEAD z původní cesty přejmenovaného souboru', async () => {
    filesApi.getStatus.mockResolvedValue([{ path: PATH, status: 'R', oldPath: 'web/src/old.js' }])
    const s = await openedStore()
    await s.setMode('a1', 'diff')
    expect(filesApi.getHead).toHaveBeenCalledWith('a1', 'web/src/old.js')
    expect(s.byAgent.a1.open.mode).toBe('diff')
    expect(s.byAgent.a1.open.head.content).toBe('head')
    await s.setMode('a1', 'content')
    expect(s.byAgent.a1.open.mode).toBe('content')
  })
})

describe('files store — změny na disku a ukládání', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.resetAllMocks(); mockBackend() })
  afterEach(() => { useFilesStore().$dispose() })

  it('změna na disku bez úprav obsah tiše nahradí', async () => {
    const s = await openedStore()
    filesApi.getContent.mockResolvedValue(content({ content: 'od agenta', mtime: 20 }))
    hubHandlers.FileChanged(FULL, 20)
    await flush()
    const o = s.byAgent.a1.open
    expect(o).toMatchObject({ diskContent: 'od agenta', diskSeq: 1, mtime: 20, banner: null, dirty: false })

    hubHandlers.FileChanged(FULL, 20)            // ozvěna se stejným mtime
    hubHandlers.FileChanged('C:\\jiny.md', 99)   // cizí soubor (Reader)
    await flush()
    expect(filesApi.getContent).toHaveBeenCalledTimes(2)
    expect(o.diskSeq).toBe(1)
  })

  it('změna na disku s úpravami ukáže lištu', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    s.onFileChanged(FULL, 20)
    await flush()
    expect(s.byAgent.a1.open.banner).toBe('changed')
    expect(s.byAgent.a1.open.diskContent).toBe('puvodni')
    expect(filesApi.getContent).toHaveBeenCalledTimes(1)
  })

  it('reloadFromDisk zahodí úpravy a načte verzi z disku', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    s.onFileChanged(FULL, 20)
    filesApi.getContent.mockResolvedValue(content({ content: 'od agenta', mtime: 20 }))
    await s.reloadFromDisk('a1')
    expect(s.byAgent.a1.open).toMatchObject({ diskContent: 'od agenta', diskSeq: 1, mtime: 20, dirty: false, banner: null })
  })

  it('vlastní uložení nevyvolá lištu ani při opačném pořadí', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    const put = deferred()
    filesApi.saveContent.mockReturnValue(put.promise)

    const saving = s.save('a1', 'moje')
    expect(s.byAgent.a1.open.saving).toBe(true)
    s.onFileChanged(FULL, 42)                     // watcher předběhl odpověď PUT
    expect(s.byAgent.a1.open.banner).toBeNull()   // ani na okamžik
    put.resolve({ mtime: 42 })
    await expect(saving).resolves.toBe('saved')
    await flush()

    expect(s.byAgent.a1.open).toMatchObject({ banner: null, dirty: false, saving: false, mtime: 42, lastSavedMtime: 42, diskContent: 'moje' })
    expect(filesApi.saveContent).toHaveBeenCalledWith('a1', {
      path: PATH, content: 'moje', expectedMtime: 10, force: false, hasBom: false, eol: 'crlf',
    })
    expect(filesApi.getContent).toHaveBeenCalledTimes(1)

    s.onFileChanged(FULL, 42)                     // ozvěna po odpovědi
    await flush()
    expect(s.byAgent.a1.open.banner).toBeNull()
  })

  it('cizí změna během ukládání se vyhodnotí až po odpovědi', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    const put = deferred()
    filesApi.saveContent.mockReturnValue(put.promise)
    const saving = s.save('a1', 'moje')
    s.onFileChanged(FULL, 50)
    expect(s.byAgent.a1.open.banner).toBeNull()

    filesApi.getContent.mockResolvedValue(content({ content: 'od agenta', mtime: 50 }))
    put.resolve({ mtime: 42 })
    await saving
    await flush()
    expect(s.byAgent.a1.open).toMatchObject({ diskContent: 'od agenta', mtime: 50, banner: null })
  })

  it('409 při uložení ukáže konflikt; force přepíše', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    filesApi.saveContent.mockResolvedValueOnce({ conflict: true, currentMtime: 30 })
    await expect(s.save('a1', 'moje')).resolves.toBe('conflict')
    expect(s.byAgent.a1.open).toMatchObject({ banner: 'conflict', dirty: true, saving: false, mtime: 10 })

    s.onFileChanged(FULL, 31)                     // konflikt nepřebije lišta „změněno“
    expect(s.byAgent.a1.open.banner).toBe('conflict')

    filesApi.saveContent.mockResolvedValueOnce({ mtime: 35 })
    await expect(s.save('a1', 'moje', { force: true })).resolves.toBe('saved')
    expect(filesApi.saveContent).toHaveBeenLastCalledWith('a1', expect.objectContaining({ force: true }))
    expect(s.byAgent.a1.open).toMatchObject({ banner: null, dirty: false, mtime: 35 })
  })

  it('keepMine po změně dovolí další uložení', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    s.onFileChanged(FULL, 77)
    expect(s.byAgent.a1.open.banner).toBe('changed')

    s.keepMine('a1')
    expect(s.byAgent.a1.open.banner).toBeNull()
    expect(s.byAgent.a1.open.dirty).toBe(true)

    filesApi.saveContent.mockResolvedValue({ mtime: 80 })
    await expect(s.save('a1', 'moje')).resolves.toBe('saved')
    expect(filesApi.saveContent).toHaveBeenCalledWith('a1', expect.objectContaining({ expectedMtime: 77 }))
  })

  it('druhé Ctrl+S počká na první uložení a pošle jeho mtime', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    const put = deferred()
    filesApi.saveContent.mockReturnValueOnce(put.promise).mockResolvedValueOnce({ mtime: 60 })
    const first = s.save('a1', 'v1')
    const second = s.save('a1', 'v2')
    await flush()
    expect(filesApi.saveContent).toHaveBeenCalledTimes(1)

    put.resolve({ mtime: 50 })
    await expect(first).resolves.toBe('saved')
    await expect(second).resolves.toBe('saved')
    expect(filesApi.saveContent).toHaveBeenLastCalledWith('a1', expect.objectContaining({ content: 'v2', expectedMtime: 50 }))
    expect(s.byAgent.a1.open.mtime).toBe(60)
  })

  it('čekající uložení se nezapíše do jiného mezitím otevřeného souboru', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    const put = deferred()
    filesApi.saveContent.mockReturnValueOnce(put.promise)
    const first = s.save('a1', 'v1')
    const second = s.save('a1', 'v2')
    filesApi.getContent.mockResolvedValue(content({ path: 'b.js', fullPath: 'C:\\repo\\b.js' }))
    await s.openFile('a1', 'b.js', { discard: true })

    put.resolve({ mtime: 50 })
    await first
    await expect(second).rejects.toThrow('už není otevřený')
    expect(filesApi.saveContent).toHaveBeenCalledTimes(1)
  })

  it('chyba při ukládání se propaguje a úpravy zůstanou neuložené', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    filesApi.saveContent.mockRejectedValue(new Error('Soubor je binární nebo jen pro čtení.'))
    await expect(s.save('a1', 'moje')).rejects.toThrow('jen pro čtení')
    expect(s.byAgent.a1.open).toMatchObject({ dirty: true, saving: false, banner: null })
  })

  it('smazání otevřeného souboru ukáže lištu, úpravy zůstanou', async () => {
    const s = await openedStore()
    s.setDirty('a1', true)
    hubHandlers.FileDeleted(FULL)
    expect(s.byAgent.a1.open).toMatchObject({ banner: 'deleted', deleted: true, dirty: true })

    filesApi.saveContent.mockResolvedValue({ mtime: 90 })
    await expect(s.save('a1', 'moje')).resolves.toBe('saved')
    expect(s.byAgent.a1.open).toMatchObject({ banner: null, deleted: false, dirty: false })
  })

  it('setSavedVersion a setDirty si pamatuje stav editoru', async () => {
    const s = await openedStore()
    s.setSavedVersion('a1', 7)
    s.setDirty('a1', true)
    expect(s.byAgent.a1.open.savedVersionId).toBe(7)
    expect(s.hasUnsaved('a1')).toBe(true)
    expect(s.hasUnsaved('a2')).toBe(false)
    expect(s.anyUnsaved()).toBe(true)
    s.setDirty('a1', false)
    expect(s.anyUnsaved()).toBe(false)
  })
})

describe('files store — konec agenta a zavření okna', () => {
  beforeEach(() => { setActivePinia(createPinia()); vi.resetAllMocks(); mockBackend() })
  afterEach(() => { useFilesStore().$dispose() })

  it('forgetAgent uvolní model a zruší sledování', async () => {
    const s = await openedStore()
    const model = { dispose: vi.fn() }
    s.setModel('a1', model)
    s.setDirty('a1', true)

    s.forgetAgent('a1')
    await flush()
    expect(model.dispose).toHaveBeenCalled()
    expect(s.getModel('a1')).toBeNull()
    expect(readerApi.unwatch).toHaveBeenCalledWith(FULL)
    expect(s.byAgent.a1).toBeUndefined()
    expect(s.anyUnsaved()).toBe(false)
  })

  it('beforeunload brání zavření s neuloženými úpravami', async () => {
    const s = await openedStore()
    const clean = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(clean)
    expect(clean.defaultPrevented).toBe(false)

    s.setDirty('a1', true)
    const dirty = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirty)
    expect(dirty.defaultPrevented).toBe(true)
  })
})
