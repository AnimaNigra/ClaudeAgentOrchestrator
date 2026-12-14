import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import * as signalR from '@microsoft/signalr'
import { useSettingsStore } from './settings'
import { useFilesStore } from './files'
import { fetchOllamaModels } from '../services/ollamaApi.js'

export const useAgentsStore = defineStore('agents', () => {
  const agents = ref({})        // id → agent object
  const agentOrder = ref([])    // session-only custom sidebar order (list of ids)
  const activeAgentId = ref(null)
  const connected = ref(false)
  const pendingPermissions = ref([])  // queue of { requestId, agentId, toolName, toolInput }
  const alwaysAllowedTools = ref(new Set())

  let connection = null

  // The server closes a hub connection whose single message tops 32 KB. JSON
  // escapes a control character as \u0001 (6 bytes), so 4096 UTF-16 units stay
  // under the limit whatever a paste contains.
  const HUB_KEYS_MAX = 4096

  // A backend older than the hub's SendKeystroke (e.g. only the frontend was
  // deployed) rejects the call with this, before anything is written, and keeps
  // the connection up: keys then go over HTTP until the next reconnect.
  const OLD_BACKEND_ERROR = /Method does not exist/
  let hubKeystrokes = true

  function splitForHub(data) {
    if (data.length <= HUB_KEYS_MAX) return [data]
    const parts = []
    for (let i = 0; i < data.length;) {
      let end = Math.min(i + HUB_KEYS_MAX, data.length)
      // Never cut an emoji's surrogate pair: each half would reach the PTY as U+FFFD.
      const last = data.charCodeAt(end - 1)
      if (end < data.length && last >= 0xD800 && last <= 0xDBFF) end--
      parts.push(data.slice(i, end))
      i = end
    }
    return parts
  }

  // Non-reactive PTY data callbacks (agentId → fn(base64chunk))
  const _ptyHandlers = {}
  // Persistent rolling buffer of base64 chunks per agent. Replayed on every
  // (re)registration so the terminal scrollback survives view switches that
  // unmount AgentsView (e.g. visiting /reader and coming back).
  const _ptyBuffers = {}
  const PTY_BUFFER_MAX_CHARS = 2_000_000  // ~1.5 MB of raw PTY bytes

  function _pushBuffer(agentId, chunk) {
    let buf = _ptyBuffers[agentId]
    if (!buf) { buf = { chunks: [], chars: 0 }; _ptyBuffers[agentId] = buf }
    buf.chunks.push(chunk)
    buf.chars += chunk.length
    while (buf.chars > PTY_BUFFER_MAX_CHARS && buf.chunks.length > 1) {
      buf.chars -= buf.chunks.shift().length
    }
  }

  function registerPtyHandler(agentId, fn) {
    _ptyHandlers[agentId] = fn
    // Replay everything we have so the new terminal regains its history
    const buf = _ptyBuffers[agentId]
    if (buf?.chunks.length) buf.chunks.forEach(chunk => fn(chunk))
  }

  function unregisterPtyHandler(agentId) {
    delete _ptyHandlers[agentId]
  }

  // ── Notifications ────────────────────────────────────
  // AudioContext must be created/resumed after a user gesture.
  // We create it lazily on first keydown/click, then reuse it.
  let _audioCtx = null

  async function _ensureAudio() {
    if (!window.AudioContext && !window.webkitAudioContext) return null
    if (!_audioCtx) _audioCtx = new (window.AudioContext || window.webkitAudioContext)()
    if (_audioCtx.state === 'suspended') await _audioCtx.resume()
    return _audioCtx
  }

  // Warm up AudioContext on first user interaction so it's ready when needed
  if (typeof window !== 'undefined') {
    const warm = () => { _ensureAudio(); window.removeEventListener('keydown', warm); window.removeEventListener('click', warm) }
    window.addEventListener('keydown', warm, { once: true })
    window.addEventListener('click', warm, { once: true })
  }

  async function playDing(agentId = null) {
    try {
      const gainValue = useSettingsStore().gainFor(agentId)
      if (gainValue <= 0) return   // muted globally or for this agent
      const ctx = await _ensureAudio()
      if (!ctx) return
      const gain = ctx.createGain()
      gain.connect(ctx.destination)
      // Two-tone ding: 880 Hz then 1100 Hz
      ;[880, 1100].forEach((freq, i) => {
        const osc = ctx.createOscillator()
        osc.connect(gain)
        osc.frequency.value = freq
        osc.type = 'sine'
        const t = ctx.currentTime + i * 0.15
        gain.gain.setValueAtTime(gainValue, t)
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3)
        osc.start(t)
        osc.stop(t + 0.3)
      })
    } catch { /* ignore */ }
  }

  async function notifyIdle(agent) {
    if (!agent) return
    await playDing(agent.id)
    if (Notification.permission === 'granted') {
      new Notification(`⏳ ${agent.name} waiting for input`, {
        body: 'Agent needs your response.',
        silent: true,
      })
    }
  }

  // Tracks which agents have already received an idle notification this session.
  // Cleared when the agent transitions back to running.
  const _notifiedIdle = new Set()

  // Drops every trace of an agent that exited, including a mute the user
  // set for it, so the persisted mute list can't grow forever, and its files
  // panel state (watch, Monaco model, unsaved edits).
  function removeAgent(agentId) {
    delete agents.value[agentId]
    delete _ptyBuffers[agentId]
    delete _ptyHandlers[agentId]
    useSettingsStore().forgetAgent(agentId)
    useFilesStore().forgetAgent(agentId)
    if (activeAgentId.value === agentId)
      activeAgentId.value = Object.keys(agents.value)[0] ?? null
  }

  // ── SignalR ──────────────────────────────────────────
  async function connect() {
    connection = new signalR.HubConnectionBuilder()
      .withUrl('/hubs/agents')
      .withAutomaticReconnect()
      .build()

    connection.on('InitialState', (agentList) => {
      agents.value = {}
      for (const a of agentList) agents.value[a.id] = a
      // Auto-select first agent so the terminal is opened on a visible element
      if (!activeAgentId.value && agentList.length > 0)
        activeAgentId.value = agentList[0].id
    })

    connection.on('AgentEvent', ({ agentId, eventType, data, agent }) => {
      if (agent) agents.value[agentId] = agent

      if (eventType === 'agent_spawned') {
        if (!activeAgentId.value) activeAgentId.value = agentId
      } else if (eventType === 'pty_data') {
        // Always buffer so re-mounts can replay history; deliver live if a handler is attached.
        _pushBuffer(agentId, data.chunk)
        _ptyHandlers[agentId]?.(data.chunk)
      } else if (eventType === 'agent_status_changed') {
        if (data?.status === 'idle' && !_notifiedIdle.has(agentId)) {
          _notifiedIdle.add(agentId)
          notifyIdle(agents.value[agentId])
        } else if (data?.status === 'running') {
          _notifiedIdle.delete(agentId)
        }
      } else if (eventType === 'permission_request') {
        if (alwaysAllowedTools.value.has(data.toolName)) {
          fetch(`/api/agents/${agentId}/permission/${data.requestId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ approved: true }),
          })
        } else {
          // One notification per batch of pending permissions — but a muted
          // agent must not swallow the batch's sound, so an audible request
          // still rings when nothing already queued could have been heard.
          const audible = id => useSettingsStore().gainFor(id) > 0
          const notify = pendingPermissions.value.length === 0
            || (audible(data.agentId) && !pendingPermissions.value.some(p => audible(p.agentId)))
          pendingPermissions.value.push(data)
          if (notify) notifyIdle(agents.value[agentId])
        }
      } else if (eventType === 'files_changed') {
        useFilesStore().scheduleStatusRefresh(agentId)
      } else if (eventType === 'agent_notification') {
        notifyIdle(agents.value[agentId])
      } else if (eventType === 'agent_usage_updated') {
        const a = agents.value[agentId]
        if (a && data) {
          a.contextPct = data.contextPct
          a.estimatedCost = data.estimatedCost
          a.rateLimitPct = data.rateLimitPct
          a.rateLimitResetAt = data.rateLimitResetAt
          a.modelName = data.modelName
        }
      } else if (eventType === 'agent_killed' || eventType === 'agent_exited') {
        // Remove from list after a brief pause so user sees the Done state
        setTimeout(() => removeAgent(agentId), 2000)
      }
    })

    connection.onreconnected(() => {
      connected.value = true
      hubKeystrokes = true  // the backend may have been updated meanwhile
    })
    connection.onclose(() => { connected.value = false })

    await connection.start()
    connected.value = true
    // App-level check of the remembered model: agents can be started from Worktrees
    // and History too, where the command bar's picker never mounts.
    await loadOllamaModels()
  }

  // ── Model for new agents ─────────────────────────────
  // '' = Claude, otherwise an Ollama cloud model. Applies to every new agent (command
  // bar, worktrees, "start fresh" in history); a resumed session keeps the model it
  // started on, which the backend looks up.
  const SPAWN_MODEL_KEY = 'spawnModel'
  const spawnModel = ref(localStorage.getItem(SPAWN_MODEL_KEY) ?? '')
  const ollamaModels = ref([])
  const ollamaAvailable = ref(false)

  function setSpawnModel(name) {
    spawnModel.value = name || ''
    if (spawnModel.value) localStorage.setItem(SPAWN_MODEL_KEY, spawnModel.value)
    else localStorage.removeItem(SPAWN_MODEL_KEY)
  }

  async function loadOllamaModels() {
    const { available, models } = await fetchOllamaModels()
    ollamaAvailable.value = available
    ollamaModels.value = models
    // A remembered model Ollama no longer offers (or Ollama down) must not
    // silently spawn agents that fail: fall back to Claude.
    if (spawnModel.value && !models.some(m => m.name === spawnModel.value)) setSpawnModel('')
  }

  // ── API calls ────────────────────────────────────────
  async function spawnAgent(name, cwd, resumeSessionId = null) {
    const res = await fetch('/api/agents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        cwd: cwd || null,
        resumeSessionId: resumeSessionId || null,
        ollamaModel: resumeSessionId ? null : (spawnModel.value || null),
      }),
    })
    if (!res.ok) {
      const err = await res.json()
      throw new Error(err.error ?? 'Failed to spawn')
    }
    return res.json()
  }

  // Keys go over the hub: SignalR handles one client's invocations one at a time, so
  // they reach the PTY in typed order, and no HTTP request per key queues behind the
  // browser's six-connections-per-host limit. The POST is the fallback while the hub
  // is (re)connecting.
  async function sendKeystroke(agentId, data) {
    if (hubKeystrokes && connection?.state === signalR.HubConnectionState.Connected) {
      try {
        // All parts are handed over before the first await, so a key typed while a
        // paste is still in flight can't land in its middle.
        await Promise.all(splitForHub(data).map(part => connection.invoke('SendKeystroke', agentId, part)))
        return
      } catch (e) {
        // Other failures aren't retried over HTTP: the hub may already have
        // written the keys, and they'd double.
        if (!OLD_BACKEND_ERROR.test(e?.message ?? '')) throw e
        hubKeystrokes = false
      }
    }
    await fetch(`/api/agents/${agentId}/keystroke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data }),
    })
  }

  async function resizePty(agentId, cols, rows) {
    await fetch(`/api/agents/${agentId}/resize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cols, rows }),
    })
  }

  async function killAgent(agentId) {
    await fetch(`/api/agents/${agentId}`, { method: 'DELETE' })
  }

  function addAlwaysAllowed(toolName) {
    alwaysAllowedTools.value.add(toolName)
  }

  async function createWorktree(name, cwd) {
    const res = await fetch('/api/worktree', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, cwd, ollamaModel: spawnModel.value || null }),
    })
    if (!res.ok) {
      const err = await res.json()
      throw new Error(err.error ?? 'Failed to create worktree')
    }
    return res.json()
  }

  // Sidebar order: honor the user's custom order (agentOrder), drop agents that
  // no longer exist, and append any agents missing from it (e.g. freshly
  // spawned) at the end. Self-healing, so the SignalR handlers don't need to
  // maintain agentOrder themselves.
  const agentList = computed(() => {
    const present = agents.value
    const ordered = agentOrder.value.map(id => present[id]).filter(Boolean)
    const seen = new Set(agentOrder.value)
    const extras = Object.values(present).filter(a => !seen.has(a.id))
    return [...ordered, ...extras]
  })

  // Set a new explicit sidebar order (list of agent ids). Session-only.
  function reorderAgents(orderedIds) {
    agentOrder.value = orderedIds
  }

  return {
    agents, activeAgentId, connected, pendingPermissions, alwaysAllowedTools,
    agentList,
    connect, spawnAgent, createWorktree, sendKeystroke, resizePty, killAgent,
    registerPtyHandler, unregisterPtyHandler, addAlwaysAllowed, reorderAgents,
    playDing, removeAgent,
    spawnModel, ollamaModels, ollamaAvailable, setSpawnModel, loadOllamaModels,
  }
})
