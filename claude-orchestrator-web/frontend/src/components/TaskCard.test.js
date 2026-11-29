import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import TaskCard from './TaskCard.vue'

// "Resume Agent" continues the session on the model it ran on, so the card says when
// that is Ollama.
describe('TaskCard — model of the session Resume continues', () => {
  const MODEL = 'glm-5.3-flash:cloud'
  const task = { id: 't1', title: 'Task', status: 'done', agentName: 'proj' }
  const mountCard = agentRecord => mount(TaskCard, { props: { task, agentRecord } })

  it('shows the Ollama model next to Resume', () => {
    const text = mountCard({ id: 'a', sessionId: 's1', ollamaModel: MODEL }).text()
    expect(text).toContain('Resume Agent')
    expect(text).toContain(`ollama · ${MODEL}`)
  })

  it('shows no Ollama label for a Claude session', () => {
    const text = mountCard({ id: 'a', sessionId: 's1', ollamaModel: null }).text()
    expect(text).toContain('Resume Agent')
    expect(text).not.toContain('ollama ·')
  })
})
