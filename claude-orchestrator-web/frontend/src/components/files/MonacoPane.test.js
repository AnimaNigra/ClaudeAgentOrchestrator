import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'

// Zachytí handlery /hubs/reader, aby testy šly řídit skutečnými událostmi z disku.
const hubHandlers = {}
vi.mock('@microsoft/signalr', () => ({
  HubConnectionBuilder: class {
    withUrl() { return this }
    withAutomaticReconnect() { return this }
    build() {
      return {
        on: (name, fn) => { hubHandlers[name] = fn },
        start: async () => {},
        stop: async () => {},
      }
    }
  },
}))
vi.mock('../../services/filesApi.js', () => ({
  filesApi: {
    getInfo: vi.fn(), listDir: vi.fn(), getStatus: vi.fn(),
    getContent: vi.fn(), getHead: vi.fn(), saveContent: vi.fn(),
  },
}))
vi.mock('../../services/readerApi.js', () => ({ watch: vi.fn(), unwatch: vi.fn() }))
vi.mock('../../services/monacoLoader.js', () => ({ loadMonaco: vi.fn() }))

import MonacoPane from './MonacoPane.vue'
import { useFilesStore } from '../../stores/files.js'
import { filesApi } from '../../services/filesApi.js'
import * as readerApi from '../../services/readerApi.js'
import { loadMonaco } from '../../services/monacoLoader.js'
import { createFakeMonaco } from '../../__tests__/fakeMonaco.js'

const PATH = 'web/src/a.js'
const OTHER = 'web/src/b.js'
const FULL = 'C:\\repo\\web\\src\\a.js'
const CTRL_S = 2048 | 49

const content = (over = {}) => ({
  path: PATH, fullPath: FULL, content: 'puvodni', mtime: 10,
  hasBom: false, eol: 'lf', isBinary: false, tooLarge: false, readOnly: false, ...over,
})

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

let fake
let wrapper

function mockBackend() {
  filesApi.getInfo.mockResolvedValue({ root: 'C:\\repo', cwdPath: 'web/src', isGitRepo: true, branch: 'main' })
  filesApi.listDir.mockResolvedValue({ entries: [], total: 0 })
  filesApi.getStatus.mockResolvedValue([])
  filesApi.getContent.mockImplementation(async (_, path) =>
    path === PATH ? content() : content({ path, fullPath: `C:\\repo\\${path}`, content: 'jiny' }))
  filesApi.getHead.mockResolvedValue(content({ content: 'head', mtime: 0 }))
  readerApi.watch.mockResolvedValue()
  readerApi.unwatch.mockResolvedValue()
}

// Agent s otevřeným souborem; `status` je git stav, se kterým se soubor otevírá.
async function openStore(status = [], agentId = 'a1', path = PATH) {
  filesApi.getStatus.mockResolvedValue(status)
  const s = useFilesStore()
  await s.init(agentId)
  await s.openFile(agentId, path)
  return s
}

async function mountPane(agentId = 'a1') {
  wrapper = mount(MonacoPane, { props: { agentId } })
  await flushPromises()
  return wrapper
}

function unmountPane() {
  wrapper.unmount()
  wrapper = null
}

const model = (agentId = 'a1') => useFilesStore().getModel(agentId)
const editor = (i = 0) => fake.editors[i]
const button = text => wrapper.findAll('button').find(b => b.text() === text)
const ctrlS = (ed = editor()) => ed.commands.find(c => c.keybinding === CTRL_S).handler()
const dirtyMark = () => wrapper.find('[aria-label="Neuložené úpravy"]')

describe('MonacoPane', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
    mockBackend()
    fake = createFakeMonaco()
    loadMonaco.mockResolvedValue(fake.monaco)
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    useFilesStore().$dispose()
  })

  it('otevřený soubor ukáže v editoru s modelem jen pro tohoto agenta', async () => {
    const s = await openStore()
    await mountPane()

    expect(loadMonaco).toHaveBeenCalled()
    expect(fake.monaco.editor.createModel).toHaveBeenCalledWith(
      'puvodni', undefined, expect.objectContaining({ scheme: 'agent', authority: 'a1', path: '/' + PATH }))
    expect(editor().model).toBe(model())
    expect(editor().options).toMatchObject({ theme: 'vs-dark', automaticLayout: true, readOnly: false })
    expect(s.byAgent.a1.open.savedVersionId).toBe(model().getAlternativeVersionId())
    expect(wrapper.text()).toContain('a.js')
  })

  it('.vue soubor dostane jazyk html', async () => {
    await openStore([], 'a1', 'web/App.vue')
    await mountPane()
    expect(fake.monaco.editor.createModel).toHaveBeenCalledWith(
      'jiny', 'html', expect.objectContaining({ path: '/web/App.vue' }))
  })

  it('stejný soubor u dvou agentů má dva modely a úpravy se nepletou', async () => {
    const s = await openStore([], 'a1')
    await openStore([], 'a2')
    await mountPane('a1')
    await wrapper.setProps({ agentId: 'a2' })
    await flushPromises()

    expect(editor().model).toBe(model('a2'))
    expect(model('a1').disposed).toBe(false)
    expect(model('a2').uri.authority).toBe('a2')

    model('a2').type('jen a2')
    model('a1').type('jen a1')   // odpojený model už pane nesleduje
    expect(s.byAgent.a2.open.dirty).toBe(true)
    expect(s.byAgent.a1.open.dirty).toBe(false)
  })

  it('Ctrl+S zavolá store.save s obsahem modelu', async () => {
    const s = await openStore()
    await mountPane()
    const schedule = vi.spyOn(s, 'scheduleStatusRefresh')
    filesApi.saveContent.mockResolvedValue({ mtime: 20 })

    model().type('nove')
    await nextTick()
    expect(s.byAgent.a1.open.dirty).toBe(true)
    expect(dirtyMark().exists()).toBe(true)

    const cmd = editor().commands.find(c => c.keybinding === CTRL_S)
    expect(editor().contextKeys.map(k => k.key)).toContain(cmd.context)
    await cmd.handler()
    await flushPromises()

    expect(filesApi.saveContent).toHaveBeenCalledWith('a1', expect.objectContaining({
      path: PATH, content: 'nove', expectedMtime: 10, force: false,
    }))
    expect(s.byAgent.a1.open.dirty).toBe(false)
    expect(s.byAgent.a1.open.savedVersionId).toBe(model().getAlternativeVersionId())
    expect(schedule).toHaveBeenCalledWith('a1')
    expect(dirtyMark().exists()).toBe(false)
  })

  it('psaní během ukládání nechá soubor neuložený', async () => {
    const s = await openStore()
    await mountPane()
    const put = deferred()
    filesApi.saveContent.mockReturnValue(put.promise)

    model().type('v1')
    const v1 = model().getAlternativeVersionId()
    const saving = ctrlS()
    model().type('v2')
    put.resolve({ mtime: 20 })
    await saving
    await flushPromises()

    expect(s.byAgent.a1.open.savedVersionId).toBe(v1)
    expect(s.byAgent.a1.open.dirty).toBe(true)
    model().undoTo('v1', v1)
    expect(s.byAgent.a1.open.dirty).toBe(false)
  })

  it('chyba při ukládání se zobrazí v panelu a úpravy zůstanou', async () => {
    const s = await openStore()
    await mountPane()
    filesApi.saveContent.mockRejectedValue(new Error('Disk je plný.'))

    model().type('nove')
    await ctrlS()
    await flushPromises()

    expect(wrapper.text()).toContain('Disk je plný.')
    expect(s.byAgent.a1.open.dirty).toBe(true)
  })

  it('lišta changed nabízí Načíst znovu a Ponechat moje', async () => {
    const s = await openStore()
    await mountPane()
    model().type('moje')

    hubHandlers.FileChanged(FULL, 20)
    await flushPromises()
    expect(wrapper.text()).toContain('Soubor se změnil na disku.')
    expect(button('Načíst znovu')).toBeTruthy()

    await button('Ponechat moje').trigger('click')
    expect(s.byAgent.a1.open.banner).toBeNull()
    expect(wrapper.text()).not.toContain('Soubor se změnil na disku.')
    expect(model().getValue()).toBe('moje')

    hubHandlers.FileChanged(FULL, 30)
    await flushPromises()
    filesApi.getContent.mockResolvedValue(content({ content: 'od agenta', mtime: 30 }))
    await button('Načíst znovu').trigger('click')
    await flushPromises()

    expect(model().getValue()).toBe('od agenta')
    expect(s.byAgent.a1.open.dirty).toBe(false)
    expect(wrapper.text()).not.toContain('Soubor se změnil na disku.')
  })

  it('lišta conflict nabízí Načíst jeho verzi a Přepsat mojí', async () => {
    const s = await openStore()
    await mountPane()
    filesApi.saveContent.mockResolvedValueOnce({ conflict: true, currentMtime: 25 })

    model().type('moje')
    await ctrlS()
    await flushPromises()
    expect(wrapper.text()).toContain('Agent soubor mezitím změnil.')
    expect(button('Načíst jeho verzi')).toBeTruthy()

    filesApi.saveContent.mockResolvedValueOnce({ mtime: 30 })
    await button('Přepsat mojí').trigger('click')
    await flushPromises()

    expect(filesApi.saveContent).toHaveBeenLastCalledWith('a1', expect.objectContaining({ content: 'moje', force: true }))
    expect(s.byAgent.a1.open.dirty).toBe(false)
    expect(wrapper.text()).not.toContain('Agent soubor mezitím změnil.')
  })

  it('tiché obnovení z disku zachová pozici v editoru', async () => {
    const s = await openStore()
    await mountPane()
    filesApi.getContent.mockResolvedValue(content({ content: 'od agenta', mtime: 20 }))

    hubHandlers.FileChanged(FULL, 20)
    await flushPromises()

    expect(model().getValue()).toBe('od agenta')
    expect(model().pushEditOperations).toHaveBeenCalled()
    expect(editor().saveViewState).toHaveBeenCalled()
    expect(editor().restoreViewState).toHaveBeenCalledWith({ cursor: 7 })
    expect(s.byAgent.a1.open.dirty).toBe(false)
    expect(s.byAgent.a1.open.savedVersionId).toBe(model().getAlternativeVersionId())
  })

  it('změna na disku při odmontovaném panelu se po připojení promítne', async () => {
    const s = await openStore()
    await mountPane()
    unmountPane()

    filesApi.getContent.mockResolvedValue(content({ content: 'mezitim', mtime: 20 }))
    hubHandlers.FileChanged(FULL, 20)
    await flushPromises()
    await mountPane()

    expect(model().getValue()).toBe('mezitim')
    expect(s.byAgent.a1.open.dirty).toBe(false)
  })

  it('přepínač Diff jen u M/D/R', async () => {
    const s = await openStore()
    await mountPane()
    const o = s.byAgent.a1.open

    for (const [status, shown] of [['M', true], ['D', true], ['R', true], ['A', false], ['U', false], ['C', false]]) {
      o.statusEntry = { path: PATH, status, oldPath: null }
      await nextTick()
      expect(!!button('Diff'), status).toBe(shown)
    }
    o.statusEntry = null
    await nextTick()
    expect(button('Diff')).toBeUndefined()
  })

  it('Diff ukáže HEAD proti pracovnímu modelu a Obsah ho vrátí', async () => {
    await openStore([{ path: PATH, status: 'M', oldPath: null }])
    await mountPane()

    await button('Diff').trigger('click')
    await flushPromises()
    expect(filesApi.getHead).toHaveBeenCalledWith('a1', PATH)
    const diff = fake.diffEditors[0]
    const head = diff.model.original
    expect(head.value).toBe('head')
    expect(head.uri).toMatchObject({ scheme: 'agent-head', authority: 'a1', path: '/' + PATH })
    expect(diff.model.modified).toBe(model())
    expect(diff.options).toMatchObject({ theme: 'vs-dark', automaticLayout: true })
    expect(editor().model).toBeNull()
    expect(diff.modified.commands.some(c => c.keybinding === CTRL_S)).toBe(true)

    await button('Obsah').trigger('click')
    await flushPromises()
    expect(diff.model).toBeNull()
    expect(head.disposed).toBe(true)
    expect(editor().model).toBe(model())
    expect(fake.errors).toEqual([])
  })

  it('smazaný soubor ukáže diff proti prázdnému modelu', async () => {
    filesApi.getHead.mockResolvedValue(content({ content: 'byl tu', mtime: 0 }))
    await openStore([{ path: PATH, status: 'D', oldPath: null }])
    await mountPane()

    const diff = fake.diffEditors[0]
    expect(fake.editors).toHaveLength(0)
    expect(diff.model.original.value).toBe('byl tu')
    expect(diff.model.modified.uri).toMatchObject({ scheme: 'agent-empty', authority: 'a1' })
    expect(diff.model.modified.value).toBe('')
    expect(diff.options.readOnly).toBe(true)
    expect(wrapper.text()).toContain('Soubor byl smazán.')
  })

  it('Ctrl+S u nedotčeného smazaného souboru nic nezapíše', async () => {
    filesApi.getHead.mockResolvedValue(content({ content: 'byl tu', mtime: 0 }))
    const s = await openStore([{ path: PATH, status: 'D', oldPath: null }])
    await mountPane()

    await ctrlS(fake.diffEditors[0].modified)
    expect(filesApi.saveContent).not.toHaveBeenCalled()
    expect(wrapper.text()).not.toContain('Ctrl+S ho znovu vytvoří.')

    await button('Obsah').trigger('click')
    await flushPromises()
    await ctrlS()
    expect(filesApi.saveContent).not.toHaveBeenCalled()

    // vlastní obsah soubor znovu vytvoří
    model().type('novy obsah')
    await nextTick()
    expect(wrapper.text()).toContain('Ctrl+S ho znovu vytvoří.')
    filesApi.saveContent.mockResolvedValue({ mtime: 20 })
    await ctrlS()
    await flushPromises()
    expect(filesApi.saveContent).toHaveBeenCalledWith('a1', expect.objectContaining({ content: 'novy obsah' }))
    expect(s.byAgent.a1.open.deleted).toBe(false)
  })

  it('smazání neupraveného souboru v Diffu ukáže prázdnou stranu a Ctrl+S nic nezapíše', async () => {
    await openStore([{ path: PATH, status: 'M', oldPath: null }])
    await mountPane()
    await button('Diff').trigger('click')
    await flushPromises()
    const diff = fake.diffEditors[0]

    hubHandlers.FileDeleted(FULL)
    await flushPromises()
    expect(diff.model.modified.uri.scheme).toBe('agent-empty')
    expect(diff.options.readOnly).toBe(true)
    await ctrlS(diff.modified)
    expect(filesApi.saveContent).not.toHaveBeenCalled()
    expect(fake.errors).toEqual([])
  })

  it('smazání upraveného souboru v Diffu nechá vpravo moje úpravy a Ctrl+S uloží právě je', async () => {
    const s = await openStore([{ path: PATH, status: 'M', oldPath: null }])
    await mountPane()
    await button('Diff').trigger('click')
    await flushPromises()
    const diff = fake.diffEditors[0]
    model().type('moje upravy')

    hubHandlers.FileDeleted(FULL)
    await flushPromises()
    expect(s.byAgent.a1.open.deleted).toBe(true)
    expect(wrapper.text()).toContain('Soubor byl smazán.')
    expect(wrapper.text()).toContain('Ctrl+S ho znovu vytvoří.')
    expect(diff.model.modified).toBe(model())
    expect(diff.options.readOnly).toBe(false)

    filesApi.saveContent.mockResolvedValue({ mtime: 20 })
    const visible = diff.model.modified.getValue()
    await ctrlS(diff.modified)
    await flushPromises()
    expect(filesApi.saveContent).toHaveBeenCalledTimes(1)
    expect(filesApi.saveContent.mock.calls[0][1].content).toBe(visible)
    expect(visible).toBe('moje upravy')
    expect(fake.errors).toEqual([])
  })

  it('přepnutí souboru v režimu Diff odpojí modely dřív, než je store zruší', async () => {
    const s = await openStore([{ path: PATH, status: 'M', oldPath: null }])
    await mountPane()
    await button('Diff').trigger('click')
    await flushPromises()
    const head = fake.diffEditors[0].model.original
    const old = model()

    await s.openFile('a1', OTHER)
    await flushPromises()

    expect(fake.errors).toEqual([])
    expect(old.disposed).toBe(true)
    expect(head.disposed).toBe(true)
    expect(editor().model).toBe(model())
    expect(model().value).toBe('jiny')
  })

  it('odmontování nezruší model', async () => {
    const s = await openStore([{ path: PATH, status: 'M', oldPath: null }])
    await mountPane()
    const m = model()
    m.type('rozdelane')
    await button('Diff').trigger('click')
    await flushPromises()
    const head = fake.diffEditors[0].model.original
    await button('Obsah').trigger('click')
    await flushPromises()

    unmountPane()
    expect(editor().dispose).toHaveBeenCalled()
    expect(fake.diffEditors[0].dispose).toHaveBeenCalled()
    expect(m.dispose).not.toHaveBeenCalled()
    expect(head.disposed).toBe(true)
    expect(s.getModel('a1')).toBe(m)

    fake.monaco.editor.createModel.mockClear()
    await mountPane()
    expect(fake.monaco.editor.createModel).not.toHaveBeenCalled()
    expect(editor(1).model).toBe(m)
    expect(editor(1).restoreViewState).toHaveBeenCalledWith({ cursor: 7 })
    expect(s.byAgent.a1.open.dirty).toBe(true)
    expect(fake.errors).toEqual([])
  })

  it('binární, velký a ne-UTF-8 soubor ukáže hlášku', async () => {
    filesApi.getContent.mockResolvedValue(content({ isBinary: true, content: '' }))
    const s = await openStore()
    await mountPane()
    expect(wrapper.text()).toContain('Binární soubor — nelze zobrazit.')
    expect(fake.editors).toHaveLength(0)

    const o = s.byAgent.a1.open
    Object.assign(o, { isBinary: false, tooLarge: true })
    await flushPromises()
    expect(wrapper.text()).toContain('Soubor je větší než 5 MB.')
    expect(fake.editors).toHaveLength(0)

    Object.assign(o, { tooLarge: false, readOnly: true })
    await flushPromises()
    expect(wrapper.text()).toContain('Soubor není v UTF-8 — jen pro čtení.')
    expect(editor().options.readOnly).toBe(true)
    await ctrlS()
    expect(filesApi.saveContent).not.toHaveBeenCalled()
  })

  it('bez otevřeného souboru vyzve k výběru ve stromu', async () => {
    await useFilesStore().init('a1')
    await mountPane()
    expect(wrapper.text()).toContain('Vyber soubor ve stromu.')
    expect(fake.editors).toHaveLength(0)
  })
})
