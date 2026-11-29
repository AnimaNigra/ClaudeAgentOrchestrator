// Cloud models from the local Ollama that a new agent can run on. Never throws:
// anything that goes wrong reads as "Ollama unavailable", so the picker offers only Claude.
const unavailable = () => ({ available: false, models: [] })

export async function fetchOllamaModels() {
  try {
    const res = await fetch('/api/ollama/models')
    if (!res.ok) return unavailable()
    const data = await res.json()
    return {
      available: data?.available === true,
      models: Array.isArray(data?.models) ? data.models : [],
    }
  } catch {
    return unavailable()
  }
}
