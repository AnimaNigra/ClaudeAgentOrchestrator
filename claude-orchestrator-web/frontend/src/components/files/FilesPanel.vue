<template>
  <div class="flex flex-col h-full bg-gray-950 border-l border-gray-800 min-w-0">
    <!-- Header -->
    <header class="flex items-center justify-between gap-2 px-3 py-2 border-b border-gray-800 flex-shrink-0">
      <div class="flex items-center gap-2 min-w-0">
        <span class="text-sm">📁</span>
        <span
          data-testid="files-root"
          class="text-sm font-medium text-gray-200 truncate"
          :title="info?.root || ''"
        >{{ rootLabel || 'Soubory' }}</span>
        <span v-if="info?.branch" class="text-xs text-gray-500 truncate" :title="`Větev ${info.branch}`">· {{ info.branch }}</span>
      </div>
      <div class="flex items-center gap-1 flex-shrink-0">
        <button
          type="button"
          :disabled="!agentId || state?.loading"
          title="Obnovit"
          aria-label="Obnovit soubory"
          :class="ICON_BUTTON"
          @click="refresh"
        >
          <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
        </button>
        <button
          type="button"
          :title="maximizeLabel"
          :aria-label="maximizeLabel"
          :class="ICON_BUTTON"
          @click="$emit('toggle-maximize')"
        >
          <svg v-if="maximized" xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/></svg>
          <svg v-else xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
        </button>
        <button
          type="button"
          title="Zavřít"
          aria-label="Zavřít soubory"
          :class="ICON_BUTTON"
          @click="$emit('close')"
        >
          <svg xmlns="http://www.w3.org/2000/svg" class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
    </header>

    <div v-if="!agentId" class="flex-1 flex items-center justify-center p-6 text-center text-sm text-gray-500">
      Žádný aktivní agent.
    </div>
    <template v-else>
      <div v-if="!info" class="flex-1 flex items-center justify-center p-6 text-center text-sm text-gray-500">
        <div v-if="state?.error">
          <div class="text-3xl mb-2">⚠️</div>
          <p>Soubory se nepodařilo načíst.</p>
          <p class="text-xs mt-1 text-gray-600 break-all">{{ state.error }}</p>
          <button type="button" class="mt-3 text-xs px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-gray-300" @click="refresh">Zkusit znovu</button>
        </div>
        <div v-else>Načítám soubory…</div>
      </div>

      <!-- v-show, not v-if: the editor stays mounted while another agent's tree loads -->
      <div v-show="info" ref="splitEl" data-testid="files-split" class="flex-1 min-h-0 flex flex-col">
        <div
          data-testid="files-tree-region"
          class="flex-shrink-0 min-h-0 overflow-hidden"
          :style="{ height: `${split * 100}%` }"
        >
          <FileTree :agent-id="agentId" />
        </div>
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Velikost stromu a editoru"
          aria-valuemin="15"
          aria-valuemax="85"
          :aria-valuenow="Math.round(split * 100)"
          tabindex="0"
          class="h-1 flex-shrink-0 cursor-row-resize bg-gray-800 hover:bg-blue-500/50 active:bg-blue-500/70 focus:outline-none focus-visible:bg-blue-500/70 transition-colors"
          @pointerdown="startResize"
          @keydown.up.prevent="nudge(-0.05)"
          @keydown.down.prevent="nudge(0.05)"
        />
        <div class="flex-1 min-h-0">
          <MonacoPane :agent-id="agentId" />
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
// The "Soubory" panel of an agent: header (repository root, branch, refresh, maximize,
// close) over the file tree and the editor, split by a draggable divider.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useFilesStore } from '../../stores/files.js'
import FileTree from './FileTree.vue'
import MonacoPane from './MonacoPane.vue'

const ICON_BUTTON = 'w-7 h-7 flex items-center justify-center rounded text-gray-400 hover:text-gray-100 hover:bg-gray-800 transition-colors disabled:opacity-40'
const SPLIT_KEY = 'filesSplit'
const SPLIT_DEFAULT = 0.4

const props = defineProps({
  agentId: { type: String, default: null },
  maximized: { type: Boolean, default: false },
})
defineEmits(['close', 'toggle-maximize'])

const store = useFilesStore()
const state = computed(() => (props.agentId ? store.byAgent[props.agentId] : null))
const info = computed(() => state.value?.info ?? null)
const maximizeLabel = computed(() => (props.maximized ? 'Obnovit velikost' : 'Maximalizovat'))

// The last two path segments; the full root is in the title.
const rootLabel = computed(() => {
  const root = info.value?.root
  if (!root) return ''
  const sep = root.includes('\\') ? '\\' : '/'
  return root.split(/[\\/]+/).filter(Boolean).slice(-2).join(sep)
})

watch(() => props.agentId, (id) => { if (id) store.init(id) }, { immediate: true })

function refresh() {
  if (props.agentId) store.refreshTree(props.agentId)
}

// ── Tree / editor split ─────────────────────────────────
const clampSplit = v => Math.min(0.85, Math.max(0.15, v))

function readSplit() {
  try {
    const v = parseFloat(localStorage.getItem(SPLIT_KEY))
    return Number.isFinite(v) ? clampSplit(v) : SPLIT_DEFAULT
  } catch {
    return SPLIT_DEFAULT
  }
}

function saveSplit() {
  try {
    localStorage.setItem(SPLIT_KEY, String(split.value))
  } catch { /* storage unavailable: the ratio just isn't remembered */ }
}

const split = ref(readSplit())
const splitEl = ref(null)
let stopDrag = null

function startResize(e) {
  const rect = splitEl.value?.getBoundingClientRect()
  if (!rect?.height) return
  e.preventDefault()
  stopDrag?.()
  const onMove = (ev) => { split.value = clampSplit((ev.clientY - rect.top) / rect.height) }
  const onUp = () => {
    stopDrag()
    saveSplit()
  }
  stopDrag = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    stopDrag = null
  }
  document.body.style.cursor = 'row-resize'
  document.body.style.userSelect = 'none'
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}

function nudge(delta) {
  split.value = clampSplit(split.value + delta)
  saveSplit()
}

onBeforeUnmount(() => stopDrag?.())
</script>
