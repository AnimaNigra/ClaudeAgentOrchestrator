import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))

import HistoryView from './HistoryView.vue'

// Resume runs a session on the model it ran on (the backend looks it up), so each
// session row has to say when that is Ollama — otherwise it's a surprise after the click.
describe('HistoryView — model of each session', () => {
  const MODEL = 'glm-5.3-flash:cloud'
  const record = (id, ollamaModel) => ({
    id, name: 'proj', cwd: 'C:\\proj', sessionId: `s-${id}`, ollamaModel,
    finishedAt: '2026-11-29T10:00:00Z',
  })
  let wrapper

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })
  afterEach(() => {
    wrapper?.unmount()
    vi.unstubAllGlobals()
  })

  async function mountWithRecords(records) {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => records })))
    wrapper = mount(HistoryView)
    await flushPromises()
    await wrapper.find('button').trigger('click') // expand the only group
    return wrapper
  }

  it('labels a session that ran on Ollama with its model', async () => {
    await mountWithRecords([record('a', MODEL)])
    expect(wrapper.text()).toContain(`ollama · ${MODEL}`)
  })

  it('labels only the Ollama sessions, not the Claude ones', async () => {
    await mountWithRecords([record('a', MODEL), record('b', null)])
    expect(wrapper.text().split(`ollama · ${MODEL}`).length - 1).toBe(1)
  })

  it('shows no Ollama label for a Claude session', async () => {
    await mountWithRecords([record('b', null)])
    expect(wrapper.text()).not.toContain('ollama ·')
  })
})
