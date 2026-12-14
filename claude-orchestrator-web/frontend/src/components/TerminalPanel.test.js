import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'

// xterm a jeho addony potřebují canvas/WebGL, které jsdom nemá; náhrady jen
// zaznamenají, který terminál vznikl, jaké addony nese a co se uvolnilo.
const created = vi.hoisted(() => ({ terminals: [], webgl: [] }))

vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    constructor() {
      this.addons = []
      this.disposed = false
      this.unicode = {}
      created.terminals.push(this)
    }
    loadAddon(addon) { this.addons.push(addon) }
    open(el) { this.element = el }
    attachCustomKeyEventHandler() {}
    onData(cb) { this.typeKeys = cb }
    onSelectionChange() {}
    write() {}
    focus() {}
    scrollToBottom() {}
    getSelection() { return '' }
    dispose() {
      this.disposed = true
      this.addons.forEach(a => a.dispose?.())
    }
  },
}))
vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class {
    constructor() { this.disposed = false; created.webgl.push(this) }
    onContextLoss(cb) { this.loseContext = cb }
    dispose() { this.disposed = true }
  },
}))
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class { fit() {} proposeDimensions() { return { cols: 120, rows: 40 } } },
}))
vi.mock('@xterm/addon-web-links', () => ({ WebLinksAddon: class {} }))
vi.mock('@xterm/addon-search', () => ({ SearchAddon: class {} }))
vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }))

import TerminalPanel from './TerminalPanel.vue'
import { useAgentsStore } from '../stores/agents.js'

describe('TerminalPanel — renderer a životnost terminálů', () => {
  let store, wrapper

  // Terminály vznikají v pořadí agentů: a1, a2, a3.
  const term = id => created.terminals[['a1', 'a2', 'a3'].indexOf(id)]
  const liveWebgl = () => created.webgl.filter(w => !w.disposed)
  const settle = async () => { await nextTick(); await nextTick() }

  beforeEach(async () => {
    created.terminals.length = 0
    created.webgl.length = 0
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: true, json: async () => ({}) })))
    vi.stubGlobal('requestAnimationFrame', cb => { cb(); return 0 })
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })

    const pinia = createPinia()
    setActivePinia(pinia)
    store = useAgentsStore()
    for (const id of ['a1', 'a2', 'a3']) store.agents[id] = { id, name: id }
    store.activeAgentId = 'a1'
    wrapper = mount(TerminalPanel, { global: { plugins: [pinia] } })
    await settle()
  })

  afterEach(() => {
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  // Chrome drží na stránce max. 16 živých WebGL kontextů a nad tím zabíjí
  // nejstarší; skryté terminály stejně nevykreslují, WebGL potřebuje jen viditelný.
  it('WebGL kontext má jen aktivní terminál, ne každý agent', () => {
    expect(created.terminals).toHaveLength(3)
    expect(liveWebgl()).toHaveLength(1)
    expect(term('a1').addons).toContain(liveWebgl()[0])
  })

  it('při přepnutí agenta se WebGL přesune na nově aktivní terminál', async () => {
    const first = liveWebgl()[0]
    store.activeAgentId = 'a2'
    await settle()
    expect(first.disposed).toBe(true)
    expect(liveWebgl()).toHaveLength(1)
    expect(term('a2').addons).toContain(liveWebgl()[0])
  })

  it('po ztrátě kontextu terminál spadne na DOM a další přepnutí WebGL zkusí znovu', async () => {
    liveWebgl()[0].loseContext()
    expect(liveWebgl()).toHaveLength(0)
    store.activeAgentId = 'a3'
    await settle()
    expect(liveWebgl()).toHaveLength(1)
    expect(term('a3').addons).toContain(liveWebgl()[0])
  })

  it('terminál agenta, který skončil, se uvolní (scrollback nezůstává v paměti)', async () => {
    delete store.agents.a2
    await settle()
    expect(term('a2').disposed).toBe(true)
    expect(term('a1').disposed).toBe(false)
    expect(term('a3').disposed).toBe(false)
  })

  // Když spadne SignalR spojení, odmítnou se všechny rozeslané klávesy; to nesmí
  // zahltit konzoli chybami "Uncaught (in promise)".
  it('nepovedené odeslání klávesy neskončí jako neošetřený promise', async () => {
    const unhandled = []
    const onUnhandled = reason => unhandled.push(reason)
    process.on('unhandledRejection', onUnhandled)
    try {
      // Plain function, not vi.fn(): a spy attaches .then to the promise it returns
      // (to record settled results), which would mark the rejection handled.
      const calls = []
      store.sendKeystroke = (...args) => { calls.push(args); return Promise.reject(new Error('connection lost')) }
      term('a1').typeKeys('x')
      await new Promise(r => setTimeout(r, 20))
      expect(calls).toEqual([['a1', 'x']])
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('odchod aktivního agenta předá WebGL dalšímu aktivnímu', async () => {
    delete store.agents.a1
    store.activeAgentId = 'a2'
    await settle()
    expect(term('a1').disposed).toBe(true)
    expect(liveWebgl()).toHaveLength(1)
    expect(term('a2').addons).toContain(liveWebgl()[0])
  })
})
