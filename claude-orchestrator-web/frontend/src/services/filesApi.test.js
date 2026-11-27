import { describe, it, expect, vi, beforeEach } from 'vitest'
import { filesApi } from './filesApi.js'

const ok = (body) => ({ ok: true, status: 200, json: async () => body })
const fail = (status, body) => ({ ok: false, status, json: async () => body })

describe('filesApi', () => {
  beforeEach(() => { vi.restoreAllMocks() })

  it('getInfo volá správnou URL', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(ok({ root: 'r' }))
    expect(await filesApi.getInfo('a1')).toEqual({ root: 'r' })
    expect(fetch).toHaveBeenCalledWith('/api/agents/a1/files/info')
  })

  it('listDir - kódování dir, prázdný dir bez parametru', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(ok({ entries: [], total: 0 }))
    await filesApi.listDir('a1', 'src/my dir')
    expect(fetch).toHaveBeenLastCalledWith('/api/agents/a1/files/tree?dir=src%2Fmy%20dir')
    await filesApi.listDir('a1', '')
    expect(fetch).toHaveBeenLastCalledWith('/api/agents/a1/files/tree')
  })

  it('getStatus vrací pole files', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(ok({ files: [{ path: 'a', status: 'M' }] }))
    expect(await filesApi.getStatus('a1')).toEqual([{ path: 'a', status: 'M' }])
  })

  it('getContent - 404 vrátí null', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(fail(404, { error: 'nope' }))
    expect(await filesApi.getContent('a1', 'x.cs')).toBeNull()
  })

  it('getContent - kódování path a chyba jinak', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(ok({ path: 'a b.cs' }))
    await filesApi.getContent('a1', 'a b.cs')
    expect(fetch).toHaveBeenCalledWith('/api/agents/a1/files/content?path=a%20b.cs')
    globalThis.fetch = vi.fn().mockResolvedValue(fail(403, { error: 'Forbidden path' }))
    await expect(filesApi.getContent('a1', 'x')).rejects.toThrow(/Forbidden path/)
  })

  it('getHead - 404 vrátí null', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(fail(404, {}))
    expect(await filesApi.getHead('a1', 'x.cs')).toBeNull()
    expect(fetch).toHaveBeenCalledWith('/api/agents/a1/files/head?path=x.cs')
  })

  it('saveContent - pošle všech šest polí s výchozími hodnotami', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(ok({ mtime: 7 }))
    const r = await filesApi.saveContent('a1', { path: 'x.cs', content: 'c', eol: '\n' })
    expect(r).toEqual({ mtime: 7 })
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/agents/a1/files/content')
    expect(init.method).toBe('PUT')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body)).toEqual({ path: 'x.cs', content: 'c', expectedMtime: null, force: false, hasBom: false, eol: '\n' })
  })

  it('saveContent - 409 vrátí conflict', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(fail(409, { currentMtime: 5 }))
    expect(await filesApi.saveContent('a1', { path: 'x', content: '', eol: '\n' })).toEqual({ conflict: true, currentMtime: 5 })
  })

  it('saveContent - 409 bez currentMtime (zamčený soubor) není konflikt, vyhodí', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(fail(409, { error: 'Soubor používá jiný proces.' }))
    await expect(filesApi.saveContent('a1', { path: 'x', content: '', eol: '\n' }))
      .rejects.toThrow('Soubor používá jiný proces.')
    globalThis.fetch = vi.fn().mockResolvedValue(fail(409, {}))
    await expect(filesApi.saveContent('a1', { path: 'x', content: '', eol: '\n' })).rejects.toThrow('HTTP 409')
  })

  it('saveContent - ostatní chyby vyhodí', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(fail(400, { error: 'Bad' }))
    await expect(filesApi.saveContent('a1', { path: 'x', content: '', eol: '\n' })).rejects.toThrow(/Bad/)
  })
})
