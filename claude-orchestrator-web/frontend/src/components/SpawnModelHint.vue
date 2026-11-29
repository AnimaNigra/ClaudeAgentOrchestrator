<template>
  <!-- Shown where new agents are started away from the command bar's model picker,
       so an agent isn't started on Ollama without noticing. -->
  <span
    v-if="store.spawnModel"
    class="text-[11px] text-white bg-purple-700 border border-purple-400 px-1.5 py-0.5 rounded truncate max-w-[16rem]"
    :title="title"
  >{{ prefix }}ollama · {{ store.spawnModel }}</span>
</template>

<script setup>
import { useAgentsStore } from '../stores/agents'

defineProps({
  // Names what the picker applies to where the view also starts agents another way.
  prefix: { type: String, default: '' },
  title: {
    type: String,
    default: 'Nový agent poběží přes Ollamu (přepínač je u příkazové řádky na stránce Agents)',
  },
})

const store = useAgentsStore()
</script>
