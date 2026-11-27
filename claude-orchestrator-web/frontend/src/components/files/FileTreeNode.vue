<template>
  <div>
    <button
      type="button"
      :data-path="entry.path"
      :aria-expanded="entry.isDir ? String(expanded) : undefined"
      :title="entry.path"
      class="w-full flex items-center gap-1 pr-2 py-0.5 text-left select-none hover:bg-gray-800/70 focus:outline-none focus-visible:bg-gray-800"
      :class="{ 'bg-gray-800': isOpen, 'bg-blue-500/10': isAgentDir }"
      :style="indent(depth)"
      @click="onClick"
    >
      <span class="w-3 flex-shrink-0 text-center text-gray-500">{{ entry.isDir ? (expanded ? '▾' : '▸') : '' }}</span>
      <span
        data-testid="file-name"
        class="truncate"
        :class="[nameColor, { 'line-through': entry.deleted }]"
      >{{ entry.name }}</span>
      <span v-if="isAgentDir" class="flex-shrink-0 text-[10px] text-blue-400" title="Složka agenta">◀</span>
      <span class="ml-auto flex-shrink-0 flex items-center pl-2">
        <span
          v-if="status"
          data-testid="file-status"
          class="w-3 text-center text-[11px] font-semibold"
          :class="status.color"
          :title="status.label"
        >{{ status.letter }}</span>
        <span
          v-else-if="hasChanges"
          class="w-1.5 h-1.5 rounded-full bg-yellow-500/80"
          title="Obsahuje změny"
        />
      </span>
    </button>

    <template v-if="entry.isDir && expanded">
      <div v-if="!listing" class="py-0.5 text-xs text-gray-600" :style="indent(depth + 1)">Načítám…</div>
      <FileTreeNode
        v-for="child in children"
        :key="child.path"
        :agent-id="agentId"
        :entry="child"
        :depth="depth + 1"
      />
      <div v-if="hidden > 0" class="py-0.5 text-xs italic text-gray-500" :style="indent(depth + 1)">
        … a dalších {{ hidden }}
      </div>
    </template>
  </div>
</template>

<script>
// Provided by FileTree: { index: computed statusIndex, openEntry(entry) }.
export const FILE_TREE = Symbol('fileTree')

// Row indentation; also used by FileTree for its root-level "… a dalších N" row.
export const indent = depth => ({ paddingLeft: `${6 + depth * 12}px` })

const STATUS = {
  M: { color: 'text-yellow-400', label: 'Změněno' },
  A: { color: 'text-green-400', label: 'Přidáno' },
  U: { color: 'text-green-400', label: 'Nesledováno' },
  D: { color: 'text-red-400', label: 'Smazáno' },
  R: { color: 'text-blue-400', label: 'Přejmenováno' },
  C: { color: 'text-orange-400', label: 'Konflikt' },
}
</script>

<script setup>
import { computed, inject } from 'vue'
import { useFilesStore } from '../../stores/files.js'
import { withDeleted } from '../../services/fileTree.js'

const props = defineProps({
  agentId: { type: String, required: true },
  entry: { type: Object, required: true },   // { name, path, isDir, ignored, deleted? }
  depth: { type: Number, default: 0 },
})

const store = useFilesStore()
const tree = inject(FILE_TREE)
const state = computed(() => store.byAgent[props.agentId])

const expanded = computed(() => !!state.value?.expanded.includes(props.entry.path))
const listing = computed(() => state.value?.dirs[props.entry.path])
const children = computed(() =>
  listing.value ? withDeleted(listing.value.entries, props.entry.path, state.value.status) : [])
const hidden = computed(() => (listing.value ? listing.value.total - listing.value.entries.length : 0))

const isOpen = computed(() => state.value?.open?.path === props.entry.path)
const isAgentDir = computed(() => props.entry.isDir && !!props.entry.path && state.value?.info?.cwdPath === props.entry.path)
const hasChanges = computed(() => props.entry.isDir && tree.index.value.dirtyDirs.has(props.entry.path))
const status = computed(() => {
  if (props.entry.isDir) return null
  const letter = props.entry.deleted ? 'D' : tree.index.value.byPath.get(props.entry.path)?.status
  return STATUS[letter] ? { letter, ...STATUS[letter] } : null
})
const nameColor = computed(() => {
  if (props.entry.ignored) return 'text-gray-500'
  if (props.entry.deleted) return 'text-gray-400'
  return isAgentDir.value ? 'text-blue-300 font-medium' : 'text-gray-300'
})

function onClick() {
  if (props.entry.isDir) store.toggleDir(props.agentId, props.entry.path)
  else tree.openEntry(props.entry)
}
</script>
