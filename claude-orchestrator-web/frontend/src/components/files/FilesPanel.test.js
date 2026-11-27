import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('@microsoft/signalr', () => ({
  HubConnectionBuilder: class {
    withUrl() { return this }
    withAutomaticReconnect() { return this }
    build() {
      return { on() {}, start: async () => {}, stop: async () => {} }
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

import FilesPanel from './FilesPanel.vue'
import { useFilesStore } from '../../stores/files.js'
import { filesApi } from '../../services/filesApi.js'
import * as readerApi from '../../services/readerApi.js'
import { loadMonaco } from '../../services/monacoLoader.js'
import { createFakeMonaco } from '../../__tests__/fakeMonaco.js'

const ROOT = 'C:\\Users\\me\\src\\repo'
const dir = (path, over = {}) => ({ name: path.split('/').pop(), path, isDir: true, ignored: false, ...over })
const file = (path, over = {}) => ({ name: path.split('/').pop(), path, isDir: false, ignored: false, ...over })

let listings
let fake
let wrapper

function mockBackend() {
  listings = {
    '': { entries: [dir('docs', { ignored: true }), dir('web'), file('README.md')], total: 3 },
    docs: { entries: [file('docs/plan.md', { ignored: true })], total: 1 },
    web: { entries: [dir('web/src'), file('web/package.json')], total: 2 },
    'web/src': { entries: [file('web/src/a.js'), file('web/src/b.js')], total: 2 },
  }
  filesApi.getInfo.mockResolvedValue({ root: ROOT, cwdPath: 'web/src', isGitRepo: true, branch: 'main' })
  filesApi.listDir.mockImplementation(async (_, d) => structuredClone(listings[d] ?? { entries: [], total: 0 }))
  filesApi.getStatus.mockResolvedValue([
    { path: 'web/src/a.js', status: 'M', oldPath: null },
    { path: 'web/src/gone.js', status: 'D', oldPath: null },
    { path: 'README.md', status: 'U', oldPath: null },
  ])
  filesApi.getContent.mockImplementation(async (_, path) => ({
    path, fullPath: `${ROOT}\\${path}`, content: `obsah ${path}`, mtime: 10,
    hasBom: false, eol: 'lf', isBinary: false, tooLarge: false, readOnly: false,
  }))
  filesApi.getHead.mockResolvedValue(null)
  readerApi.watch.mockResolvedValue()
  readerApi.unwatch.mockResolvedValue()
}

async function mountPanel(props = {}) {
  wrapper = mount(FilesPanel, { props: { agentId: 'a1', maximized: false, ...props }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

const row = path => wrapper.find(`[data-path="${path}"]`)
const statusOf = path => row(path).find('[data-testid="file-status"]')
const nameOf = path => row(path).find('[data-testid="file-name"]')
const button = text => wrapper.findAll('button').find(b => b.text() === text)
const store = () => useFilesStore()

async function click(path) {
  await row(path).trigger('click')
  await flushPromises()
}

describe('FilesPanel', () => {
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
    store().$dispose()
  })

  it('hlavička ukáže zkrácený kořen, větev a ovládání panelu', async () => {
    await mountPanel()
    const label = wrapper.find('[data-testid="files-root"]')
    expect(label.text()).toBe('src\\repo')
    expect(label.attributes('title')).toBe(ROOT)
    expect(wrapper.text()).toContain('main')

    vi.clearAllMocks()
    await wrapper.find('button[aria-label="Obnovit soubory"]').trigger('click')
    await flushPromises()
    expect(filesApi.getStatus).toHaveBeenCalledWith('a1')
    expect(filesApi.listDir).toHaveBeenCalledWith('a1', '')

    await wrapper.find('button[aria-label="Maximalizovat"]').trigger('click')
    expect(wrapper.emitted('toggle-maximize')).toHaveLength(1)
    await wrapper.setProps({ maximized: true })
    expect(wrapper.find('button[aria-label="Obnovit velikost"]').exists()).toBe(true)
    expect(wrapper.find('button[aria-label="Maximalizovat"]').exists()).toBe(false)

    await wrapper.find('button[aria-label="Zavřít soubory"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('strom zobrazí stav, tečku u složky a ztlumené ignorované', async () => {
    await mountPanel()

    expect(statusOf('web/src/a.js').text()).toBe('M')
    expect(statusOf('web/src/a.js').classes()).toContain('text-yellow-400')
    expect(statusOf('README.md').text()).toBe('U')
    expect(statusOf('README.md').classes()).toContain('text-green-400')
    expect(statusOf('web/src/b.js').exists()).toBe(false)

    expect(row('web').find('[title="Obsahuje změny"]').exists()).toBe(true)
    expect(row('web/src').find('[title="Obsahuje změny"]').exists()).toBe(true)
    expect(row('docs').find('[title="Obsahuje změny"]').exists()).toBe(false)

    expect(nameOf('docs').classes()).toContain('text-gray-500')
    expect(nameOf('web').classes()).not.toContain('text-gray-500')

    // smazaný soubor je ve stromu, i když na disku není
    expect(nameOf('web/src/gone.js').classes()).toContain('line-through')
    expect(statusOf('web/src/gone.js').text()).toBe('D')
    expect(statusOf('web/src/gone.js').classes()).toContain('text-red-400')
  })

  it('složka agenta je rozbalená a zvýrazněná', async () => {
    await mountPanel()
    expect(row('web/src').attributes('aria-expanded')).toBe('true')
    expect(row('web/src').find('[title="Složka agenta"]').exists()).toBe(true)
    expect(row('web').find('[title="Složka agenta"]').exists()).toBe(false)
  })

  it('klik na složku ji rozbalí a načte, další klik ji sbalí', async () => {
    await mountPanel()
    expect(row('docs').attributes('aria-expanded')).toBe('false')
    expect(row('docs/plan.md').exists()).toBe(false)

    await click('docs')
    expect(filesApi.listDir).toHaveBeenCalledWith('a1', 'docs')
    expect(row('docs').attributes('aria-expanded')).toBe('true')
    expect(nameOf('docs/plan.md').classes()).toContain('text-gray-500')

    await click('docs')
    expect(row('docs/plan.md').exists()).toBe(false)
  })

  it('zkrácená složka ukáže „… a dalších N"', async () => {
    listings['web/src'].total = 2500
    listings[''].total = 4
    await mountPanel()
    expect(wrapper.text()).toContain('… a dalších 2498')
    expect(wrapper.text()).toContain('… a dalších 1')
  })

  it('klik na soubor ho otevře v editoru', async () => {
    await mountPanel()
    await click('web/src/a.js')

    expect(filesApi.getContent).toHaveBeenCalledWith('a1', 'web/src/a.js')
    expect(store().byAgent.a1.open.path).toBe('web/src/a.js')
    expect(fake.editors[0].model.value).toBe('obsah web/src/a.js')
  })

  it('klik na už otevřený soubor nic nedělá', async () => {
    await mountPanel()
    await click('web/src/a.js')
    const open = store().byAgent.a1.open
    await click('web/src/a.js')

    expect(filesApi.getContent).toHaveBeenCalledTimes(1)
    expect(store().byAgent.a1.open).toBe(open)
  })

  it('klik na soubor s neuloženými úpravami se nejdřív zeptá', async () => {
    await mountPanel()
    await click('web/src/a.js')
    store().getModel('a1').type('rozdelane')

    await click('web/src/b.js')
    expect(wrapper.text()).toContain('Zahodit neuložené úpravy v a.js?')
    expect(filesApi.getContent).toHaveBeenCalledTimes(1)

    await button('Cancel').trigger('click')
    expect(wrapper.text()).not.toContain('Zahodit neuložené úpravy')
    expect(store().byAgent.a1.open.path).toBe('web/src/a.js')

    await click('web/src/b.js')
    await button('Zahodit').trigger('click')
    await flushPromises()
    expect(filesApi.getContent).toHaveBeenLastCalledWith('a1', 'web/src/b.js')
    expect(store().byAgent.a1.open.path).toBe('web/src/b.js')
    expect(store().byAgent.a1.open.dirty).toBe(false)
    expect(fake.editors[0].model.value).toBe('obsah web/src/b.js')
  })

  it('chyba při otevření se ukáže a předchozí soubor zůstane', async () => {
    await mountPanel()
    await click('web/src/a.js')
    filesApi.getContent.mockRejectedValueOnce(new Error('Přístup odepřen.'))

    await click('web/src/b.js')
    expect(wrapper.text()).toContain('Přístup odepřen.')
    expect(store().byAgent.a1.open.path).toBe('web/src/a.js')
  })

  it('změna agenta načte jeho strom', async () => {
    await mountPanel()
    await wrapper.setProps({ agentId: 'a2' })
    await flushPromises()
    expect(filesApi.getInfo).toHaveBeenCalledWith('a2')
    expect(store().byAgent.a2.info.root).toBe(ROOT)
  })

  it('agent bez pracovní složky ukáže hlášku', async () => {
    filesApi.getInfo.mockRejectedValue(new Error('Agent nemá pracovní složku.'))
    await mountPanel()
    expect(wrapper.text()).toContain('Agent nemá pracovní složku.')

    filesApi.getInfo.mockResolvedValue({ root: ROOT, cwdPath: '', isGitRepo: false, branch: '' })
    await button('Zkusit znovu').trigger('click')
    await flushPromises()
    expect(row('README.md').exists()).toBe(true)
  })

  it('poměr stromu a editoru se čte z localStorage a ukládá po tažení', async () => {
    localStorage.setItem('filesSplit', '0.9')
    await mountPanel()
    const tree = wrapper.find('[data-testid="files-tree-region"]')
    expect(tree.attributes('style')).toContain('height: 85%')

    const split = wrapper.find('[data-testid="files-split"]')
    split.element.getBoundingClientRect = () => ({ top: 100, height: 400, bottom: 500, left: 0, right: 0, width: 0 })
    await wrapper.find('[role="separator"]').trigger('pointerdown')
    window.dispatchEvent(new MouseEvent('pointermove', { clientY: 300 }))
    window.dispatchEvent(new MouseEvent('pointerup', { clientY: 300 }))
    await flushPromises()

    expect(tree.attributes('style')).toContain('height: 50%')
    expect(localStorage.getItem('filesSplit')).toBe('0.5')
  })

  it('bez uloženého poměru začne na 40 %', async () => {
    await mountPanel()
    expect(wrapper.find('[data-testid="files-tree-region"]').attributes('style')).toContain('height: 40%')
  })
})
