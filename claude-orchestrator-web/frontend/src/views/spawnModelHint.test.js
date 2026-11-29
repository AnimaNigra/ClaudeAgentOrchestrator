import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))

import WorktreesView from './WorktreesView.vue'
import HistoryView from './HistoryView.vue'
import { useAgentsStore } from '../stores/agents'

// The model picker lives only in AgentsView's command bar, but Worktrees and History
// also start new agents with it — so those views must show when it is on Ollama.
describe('views that start new agents show the Ollama model', () => {
  const MODEL = 'glm-5.3-flash:cloud'
  let wrapper

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => [] })))
  })
  afterEach(() => {
    wrapper?.unmount()
    vi.unstubAllGlobals()
  })

  for (const [name, View] of [['WorktreesView', WorktreesView], ['HistoryView', HistoryView]]) {
    it(`${name} shows the Ollama model new agents will run on`, async () => {
      useAgentsStore().setSpawnModel(MODEL)
      wrapper = mount(View)
      await flushPromises()
      expect(wrapper.text()).toContain(`ollama · ${MODEL}`)
    })

    it(`${name} shows nothing for Claude`, async () => {
      wrapper = mount(View)
      await flushPromises()
      expect(wrapper.text()).not.toContain('ollama ·')
    })
  }

  // In History only "New" uses the picker; Resume keeps the session's own model.
  it('HistoryView ties the picker model to the New button', async () => {
    useAgentsStore().setSpawnModel(MODEL)
    wrapper = mount(HistoryView)
    await flushPromises()
    expect(wrapper.text()).toContain(`New: ollama · ${MODEL}`)
  })

  it('WorktreesView keeps the plain label (every agent there is new)', async () => {
    useAgentsStore().setSpawnModel(MODEL)
    wrapper = mount(WorktreesView)
    await flushPromises()
    expect(wrapper.text()).not.toContain('New: ollama')
  })
})
