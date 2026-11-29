import { describe, it, expect, vi, afterEach } from 'vitest'
import { fetchOllamaModels } from './ollamaApi.js'

const ok = (body) => ({ ok: true, status: 200, json: async () => body })

describe('ollamaApi', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('returns the cloud models Ollama offers', async () => {
    const body = { available: true, models: [{ name: 'a:cloud', contextLength: 1 }] }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok(body)))

    expect(await fetchOllamaModels()).toEqual(body)
    expect(fetch).toHaveBeenCalledWith('/api/ollama/models')
  })

  it('reports Ollama as unavailable when the request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))

    expect(await fetchOllamaModels()).toEqual({ available: false, models: [] })
  })

  it('reports Ollama as unavailable on an error status', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({}) }))

    expect(await fetchOllamaModels()).toEqual({ available: false, models: [] })
  })

  it('treats an empty body as unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(ok({})))

    expect(await fetchOllamaModels()).toEqual({ available: false, models: [] })
  })
})
