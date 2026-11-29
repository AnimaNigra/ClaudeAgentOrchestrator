import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import CommandBar from './CommandBar.vue'
import { useAgentsStore } from '../stores/agents'
import { useFilesStore } from '../stores/files'

let fetchMock
let wrapper

function setup({ unsaved }) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const agents = useAgentsStore()
  agents.agents['a1'] = { id: 'a1', name: 'alpha', status: 'idle' }
  const files = useFilesStore()
  files.byAgent['a1'] = { open: { path: 'src/app.js', dirty: unsaved } }
  vi.spyOn(files, 'hasUnsaved').mockImplementation(id => id === 'a1' && unsaved)
  wrapper = mount(CommandBar, { global: { plugins: [pinia] }, attachTo: document.body })
  return wrapper
}

async function typeCommand(text) {
  const input = wrapper.find('input')
  await input.setValue(text)
  await input.trigger('keydown.enter')
  await flushPromises()
}

const deletes = () => fetchMock.mock.calls.filter(([, o]) => o?.method === 'DELETE')

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  wrapper?.unmount()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('CommandBar kill guard', () => {
  it('asks for confirmation when the agent has unsaved edits and kills only after confirm', async () => {
    setup({ unsaved: true })
    await typeCommand('kill alpha')
    expect(deletes()).toHaveLength(0)
    expect(document.body.textContent).toContain('Agent alpha má neuložené úpravy v src/app.js. Opravdu ukončit?')

    const confirm = [...document.body.querySelectorAll('button')].find(b => b.textContent.trim() === 'Ukončit')
    confirm.click()
    await flushPromises()
    expect(deletes()).toHaveLength(1)
    expect(deletes()[0][0]).toBe('/api/agents/a1')
  })

  it('does not kill when the confirmation is cancelled', async () => {
    setup({ unsaved: true })
    await typeCommand('kill alpha')
    const cancel = [...document.body.querySelectorAll('button')].find(b => b.textContent.trim() === 'Zrušit')
    cancel.click()
    await flushPromises()
    expect(deletes()).toHaveLength(0)
  })

  it('kills immediately without unsaved edits', async () => {
    setup({ unsaved: false })
    await typeCommand('kill alpha')
    expect(deletes()).toHaveLength(1)
  })
})

describe('CommandBar model picker', () => {
  const MODEL = 'glm-5.3-flash:cloud'
  const picker = () => wrapper.find('select[aria-label="Model nového agenta"]')
  const optionTexts = () => picker().findAll('option').map(o => o.text())
  const spawnBody = () => JSON.parse(fetchMock.mock.calls.find(([u, o]) => u === '/api/agents' && o?.method === 'POST')[1].body)

  beforeEach(() => {
    localStorage.clear()
    fetchMock = vi.fn(async (url) => url === '/api/ollama/models'
      ? { ok: true, json: async () => ({ available: true, models: [{ name: MODEL, contextLength: 1048576 }] }) }
      : { ok: true, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
  })

  it('lists Claude and the Ollama cloud models', async () => {
    setup({ unsaved: false })
    await flushPromises()
    expect(optionTexts()).toEqual(['Claude', MODEL])
  })

  it('highlights the picker and spawns on the chosen model', async () => {
    setup({ unsaved: false })
    await flushPromises()
    expect(picker().attributes('data-ollama')).toBeUndefined()

    await picker().setValue(MODEL)
    expect(picker().attributes('data-ollama')).toBe('true')

    await typeCommand('create foo')
    expect(spawnBody().ollamaModel).toBe(MODEL)
  })

  it('shows the remembered model once the models have loaded', async () => {
    localStorage.setItem('spawnModel', MODEL)
    setup({ unsaved: false })
    await flushPromises()
    expect(picker().element.value).toBe(MODEL)
  })

  it('falls back to Claude when Ollama is unreachable', async () => {
    fetchMock.mockImplementation(async (url) => {
      if (url === '/api/ollama/models') throw new TypeError('Failed to fetch')
      return { ok: true, json: async () => ({}) }
    })
    localStorage.setItem('spawnModel', MODEL)
    setup({ unsaved: false })
    await flushPromises()

    expect(optionTexts()).toEqual(['Claude'])
    expect(picker().attributes('data-ollama')).toBeUndefined()
    expect(picker().attributes('title')).toBe('Ollama není dostupná — jen Claude')

    await typeCommand('create foo')
    expect(spawnBody().ollamaModel).toBeNull()
  })
})
