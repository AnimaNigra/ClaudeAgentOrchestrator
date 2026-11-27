<template>
  <div class="flex flex-col h-full min-h-0 bg-gray-950">
    <div
      v-if="message"
      class="flex items-start gap-2 px-3 py-1.5 border-b border-red-900/60 bg-red-950/40 text-xs text-red-300 flex-shrink-0"
    >
      <span class="flex-1 min-w-0 break-words">{{ message }}</span>
      <button
        v-if="openError"
        type="button"
        aria-label="Zavřít chybu"
        class="flex-shrink-0 text-red-400 hover:text-red-200"
        @click="openError = ''"
      >✕</button>
    </div>

    <div class="flex-1 min-h-0 overflow-auto py-1 text-[13px] leading-5">
      <div v-if="!root" class="px-3 py-1 text-xs text-gray-600">Načítám…</div>
      <template v-else>
        <FileTreeNode
          v-for="entry in rootEntries"
          :key="entry.path"
          :agent-id="agentId"
          :entry="entry"
          :depth="0"
        />
        <div v-if="!rootEntries.length" class="px-3 py-1 text-xs text-gray-600">Prázdná složka.</div>
        <div v-if="rootHidden > 0" class="py-0.5 text-xs italic text-gray-500" :style="indent(0)">
          … a dalších {{ rootHidden }}
        </div>
      </template>
    </div>

    <PromptDialog
      :show="!!pending"
      type="confirm"
      :title="confirmTitle"
      confirm-text="Zahodit"
      cancel-text="Zrušit"
      danger
      @close="pending = null"
      @confirm="confirmDiscard"
    />
  </div>
</template>

<script setup>
// The repository tree of one agent. Rows are FileTreeNode (recursive); this component
// owns the root listing, the status index shared by all rows and opening a file
// (with the "discard unsaved edits?" confirmation).
import { computed, provide, ref, watch } from 'vue'
import { useFilesStore } from '../../stores/files.js'
import { statusIndex, withDeleted } from '../../services/fileTree.js'
import PromptDialog from '../PromptDialog.vue'
import FileTreeNode, { FILE_TREE, indent } from './FileTreeNode.vue'

const props = defineProps({
  agentId: { type: String, required: true },
})

const store = useFilesStore()
const state = computed(() => store.byAgent[props.agentId])
const root = computed(() => state.value?.dirs[''])
const rootEntries = computed(() => (root.value ? withDeleted(root.value.entries, '', state.value.status) : []))
const rootHidden = computed(() => (root.value ? root.value.total - root.value.entries.length : 0))

const pending = ref(null)     // entry waiting for the discard confirmation
const openError = ref('')
const message = computed(() => openError.value || state.value?.error || '')

const baseName = path => path.split('/').pop()
const confirmTitle = computed(() =>
  `Zahodit neuložené úpravy v ${baseName(state.value?.open?.path ?? '')}?`)

provide(FILE_TREE, {
  index: computed(() => statusIndex(state.value?.status)),
  openEntry,
})

watch(() => props.agentId, () => {
  pending.value = null
  openError.value = ''
})

function openEntry(entry) {
  if (state.value?.open?.path === entry.path) return   // already open
  openError.value = ''
  if (store.hasUnsaved(props.agentId)) pending.value = entry
  else openFile(entry, false)
}

function confirmDiscard() {
  const entry = pending.value
  pending.value = null
  if (entry) openFile(entry, true)
}

async function openFile(entry, discard) {
  const agentId = props.agentId
  try {
    const result = await store.openFile(agentId, entry.path, { discard })
    // Edits made while the file was loading: ask now.
    if (result === 'needs-confirm' && agentId === props.agentId) pending.value = entry
  } catch (e) {
    if (agentId === props.agentId) openError.value = `Soubor ${entry.name} se nepodařilo otevřít: ${e.message}`
  }
}
</script>
