import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
// Captures the hub callbacks so tests can drive the real event handler.
const hubHandlers = {}
vi.mock('@microsoft/signalr', () => ({
  HubConnectionBuilder: class {
    withUrl() { return this }
    withAutomaticReconnect() { return this }
    build() {
      return {
        on: (name, fn) => { hubHandlers[name] = fn },
        onreconnected() {},
        onclose() {},
        start: async () => {},
      }
    }
  },
}))

import { useAgentsStore } from './agents.js'
import { useSettingsStore } from './settings.js'
import { useFilesStore } from './files.js'

// Minimal stand-in for the Web Audio API, which jsdom does not implement.
// Records the gain the ding is scheduled at.
function installFakeAudio() {
  const gain = {
    connect: vi.fn(),
    gain: {
      setValueAtTime: vi.fn(),
      exponentialRampToValueAtTime: vi.fn(),
    },
  }
  const oscillators = []
  window.AudioContext = vi.fn(function () {
    this.state = 'running'
    this.currentTime = 0
    this.destination = {}
    this.resume = vi.fn()
    this.createGain = () => gain
    this.createOscillator = () => {
      const osc = { connect: vi.fn(), frequency: {}, type: '', start: vi.fn(), stop: vi.fn() }
      oscillators.push(osc)
      return osc
    }
  })
  return { gain, oscillators }
}

describe('agents store — ding volume', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('plays the ding at the volume from settings', async () => {
    const { gain, oscillators } = installFakeAudio()
    useSettingsStore().setVolume(100)
    await useAgentsStore().playDing('a1')
    expect(oscillators.length).toBe(2)
    expect(gain.gain.setValueAtTime).toHaveBeenCalledWith(0.5, expect.any(Number))
  })

  it('stays silent for an agent the user muted', async () => {
    const { gain, oscillators } = installFakeAudio()
    useSettingsStore().toggleAgentMute('a1')
    await useAgentsStore().playDing('a1')
    expect(oscillators.length).toBe(0)
    expect(gain.gain.setValueAtTime).not.toHaveBeenCalled()
  })

  it('still dings for the other agents', async () => {
    const { oscillators } = installFakeAudio()
    useSettingsStore().toggleAgentMute('a1')
    await useAgentsStore().playDing('a2')
    expect(oscillators.length).toBe(2)
  })

  it('stays silent for everything while global mute is on', async () => {
    const { oscillators } = installFakeAudio()
    useSettingsStore().toggleMuteAll()
    await useAgentsStore().playDing('a1')
    expect(oscillators.length).toBe(0)
  })
})

describe('agents store — removing an exited agent', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('drops the agent and stops remembering its mute', () => {
    const s = useAgentsStore()
    const settings = useSettingsStore()
    s.agents = { a1: { id: 'a1', name: 'one' }, a2: { id: 'a2', name: 'two' } }
    s.activeAgentId = 'a1'
    settings.toggleAgentMute('a1')

    s.removeAgent('a1')

    expect(s.agents.a1).toBeUndefined()
    expect(settings.isAgentMuted('a1')).toBe(false)
    expect(s.activeAgentId).toBe('a2')
  })

  it('leaves the active agent alone when a different one exits', () => {
    const s = useAgentsStore()
    s.agents = { a1: { id: 'a1' }, a2: { id: 'a2' } }
    s.activeAgentId = 'a1'

    s.removeAgent('a2')

    expect(s.activeAgentId).toBe('a1')
  })
})

describe('agents store — permission queue dings', () => {
  let audio

  async function connectedStore() {
    const s = useAgentsStore()
    await s.connect()
    s.agents = { a1: { id: 'a1', name: 'one' }, a2: { id: 'a2', name: 'two' } }
    return s
  }

  const request = (agentId, requestId) =>
    hubHandlers.AgentEvent({
      agentId,
      eventType: 'permission_request',
      data: { requestId, agentId, toolName: 'Bash', toolInput: {} },
      agent: null,
    })

  const settled = () => new Promise(resolve => setTimeout(resolve, 0))

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    audio = installFakeAudio()
    global.Notification = { permission: 'denied' }
  })

  it('a muted agent sitting in the queue does not swallow another agent ding', async () => {
    await connectedStore()
    useSettingsStore().toggleAgentMute('a1')

    request('a1', 'r1')
    await settled()
    expect(audio.oscillators.length).toBe(0)

    request('a2', 'r2')
    await settled()
    expect(audio.oscillators.length).toBe(2)
  })

  it('dings only once while an audible request is already queued', async () => {
    await connectedStore()

    request('a1', 'r1')
    await settled()
    request('a2', 'r2')
    await settled()

    expect(audio.oscillators.length).toBe(2)
  })

  it('dings again for a new batch once the queue has been drained', async () => {
    const s = await connectedStore()

    request('a1', 'r1')
    await settled()
    s.pendingPermissions.shift()

    request('a2', 'r2')
    await settled()
    expect(audio.oscillators.length).toBe(4)
  })

  it('still dings an idle agent when a different agent is muted', async () => {
    await connectedStore()
    useSettingsStore().toggleAgentMute('a1')

    hubHandlers.AgentEvent({ agentId: 'a2', eventType: 'agent_status_changed', data: { status: 'idle' }, agent: null })
    await settled()
    expect(audio.oscillators.length).toBe(2)
  })
})

describe('agents store — panel souborů', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('files_changed naplánuje obnovení git stavu agenta', async () => {
    const s = useAgentsStore()
    await s.connect()
    const spy = vi.spyOn(useFilesStore(), 'scheduleStatusRefresh').mockImplementation(() => {})

    hubHandlers.AgentEvent({ agentId: 'a1', eventType: 'files_changed', data: null, agent: null })

    expect(spy).toHaveBeenCalledWith('a1')
  })

  it('zabitý agent po 2 s zapomene i stav souborů', async () => {
    vi.useFakeTimers()
    const s = useAgentsStore()
    await s.connect()
    s.agents = { a1: { id: 'a1', name: 'one' } }
    const spy = vi.spyOn(useFilesStore(), 'forgetAgent').mockImplementation(() => {})

    hubHandlers.AgentEvent({ agentId: 'a1', eventType: 'agent_killed', data: null, agent: null })
    vi.advanceTimersByTime(1999)
    expect(spy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)

    expect(spy).toHaveBeenCalledWith('a1')
    expect(s.agents.a1).toBeUndefined()
  })
})

describe('agents store — Ollama model', () => {
  const MODEL = 'glm-5.3-flash:cloud'
  let fetchMock

  // Answers the models list with `models`, everything else with an empty agent.
  function stubFetch(models = [{ name: MODEL, contextLength: 1048576 }]) {
    fetchMock = vi.fn(async (url) => url === '/api/ollama/models'
      ? { ok: true, json: async () => ({ available: true, models }) }
      : { ok: true, json: async () => ({ id: 'n1' }) })
    vi.stubGlobal('fetch', fetchMock)
  }
  const bodyOf = (url) => JSON.parse(fetchMock.mock.calls.find(([u]) => u === url)[1].body)

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    stubFetch()
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('remembers the chosen model', () => {
    useAgentsStore().setSpawnModel(MODEL)
    expect(localStorage.getItem('spawnModel')).toBe(MODEL)

    setActivePinia(createPinia())
    expect(useAgentsStore().spawnModel).toBe(MODEL)
  })

  it('sends the chosen model with a new agent', async () => {
    const s = useAgentsStore()
    s.setSpawnModel(MODEL)
    await s.spawnAgent('x', 'C:\\p')
    expect(bodyOf('/api/agents').ollamaModel).toBe(MODEL)
  })

  it('sends no model for a Claude agent', async () => {
    await useAgentsStore().spawnAgent('x', 'C:\\p')
    expect(bodyOf('/api/agents').ollamaModel).toBeNull()
  })

  it('sends no ollamaModel when resuming', async () => {
    const s = useAgentsStore()
    s.setSpawnModel(MODEL)
    await s.spawnAgent('x', null, 's1')
    expect(bodyOf('/api/agents').ollamaModel).toBeNull()
  })

  it('sends the chosen model with a new worktree', async () => {
    const s = useAgentsStore()
    s.setSpawnModel(MODEL)
    await s.createWorktree('wt', 'C:\\p')
    expect(bodyOf('/api/worktree').ollamaModel).toBe(MODEL)
  })

  it('loads the cloud models', async () => {
    const s = useAgentsStore()
    await s.loadOllamaModels()
    expect(s.ollamaAvailable).toBe(true)
    expect(s.ollamaModels.map(m => m.name)).toEqual([MODEL])
  })

  it('keeps the remembered model while Ollama still offers it', async () => {
    const s = useAgentsStore()
    s.setSpawnModel(MODEL)
    await s.loadOllamaModels()
    expect(s.spawnModel).toBe(MODEL)
  })

  it('falls back to Claude when the remembered model is gone', async () => {
    const s = useAgentsStore()
    s.setSpawnModel('old:cloud')
    await s.loadOllamaModels()
    expect(s.spawnModel).toBe('')
    expect(localStorage.getItem('spawnModel')).toBeNull()
  })

  it('checks the remembered model when the app connects, whatever view is open', async () => {
    const s = useAgentsStore()
    s.setSpawnModel('old:cloud')
    await s.connect()
    expect(fetchMock).toHaveBeenCalledWith('/api/ollama/models')
    expect(s.spawnModel).toBe('')
  })

  it('falls back to Claude when Ollama is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    const s = useAgentsStore()
    s.setSpawnModel(MODEL)
    await s.loadOllamaModels()
    expect(s.ollamaAvailable).toBe(false)
    expect(s.ollamaModels).toEqual([])
    expect(s.spawnModel).toBe('')
  })
})
