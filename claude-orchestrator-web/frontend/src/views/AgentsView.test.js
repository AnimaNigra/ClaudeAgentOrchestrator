import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { nextTick } from 'vue'

// Těžké potomky (xterm, Monaco, SignalR) nahradí prázdné komponenty; test sleduje jen
// prop `maximized`, který AgentsView posílá do FilesPanel (bez závislosti na layoutu).
const { stub } = vi.hoisted(() => ({
  stub: (name, extra = {}) => ({ default: { name, render: () => null, ...extra } }),
}))
vi.mock('../components/AgentCard.vue', () => stub('AgentCard'))
vi.mock('../components/TerminalPanel.vue', () => stub('TerminalPanel'))
vi.mock('../components/ReviewPanel.vue', () => stub('ReviewPanel'))
vi.mock('../components/CommandBar.vue', () => stub('CommandBar', { methods: { focus() {} } }))
vi.mock('../components/PermissionDialog.vue', () => stub('PermissionDialog'))
vi.mock('../components/VoiceDictateButton.vue', () => stub('VoiceDictateButton'))
vi.mock('../components/VoiceDictateDialog.vue', () => stub('VoiceDictateDialog'))
vi.mock('../components/PromptDialog.vue', () => stub('PromptDialog'))
vi.mock('../components/ConversationDrawer.vue', () => stub('ConversationDrawer'))
vi.mock('../components/files/FilesPanel.vue', () => stub('FilesPanel', {
  props: ['agentId', 'maximized'],
  emits: ['close', 'toggle-maximize'],
}))

import AgentsView from './AgentsView.vue'
import { useAgentsStore } from '../stores/agents.js'

describe('AgentsView — maximalizovaný panel souborů', () => {
  let store, wrapper
  const panel = () => wrapper.findComponent({ name: 'FilesPanel' })

  beforeEach(async () => {
    localStorage.setItem('showConversation', '1')
    localStorage.setItem('rightPanelTab', 'files')
    const pinia = createPinia()
    setActivePinia(pinia)
    store = useAgentsStore()
    store.activeAgentId = 'a1'
    wrapper = mount(AgentsView, { global: { plugins: [pinia] } })
    panel().vm.$emit('toggle-maximize')
    await nextTick()
    expect(panel().props('maximized')).toBe(true)
  })

  afterEach(() => wrapper.unmount())

  it('přepnutí na jiného agenta maximalizaci zruší (terminál dostane fokus)', async () => {
    store.activeAgentId = 'a2'
    await nextTick()
    expect(panel().props('agentId')).toBe('a2')
    expect(panel().props('maximized')).toBe(false)
  })

  it('po odchodu posledního agenta se další neotevře maximalizovaný', async () => {
    store.activeAgentId = null
    await nextTick()
    expect(panel().exists()).toBe(false)
    store.activeAgentId = 'a2'
    await nextTick()
    expect(panel().props('maximized')).toBe(false)
  })
})
