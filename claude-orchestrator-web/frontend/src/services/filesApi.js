import { parseError } from './readerApi.js'

const base = (agentId) => `/api/agents/${encodeURIComponent(agentId)}/files`

async function getJson(url) {
  const res = await fetch(url)
  if (!res.ok) throw await parseError(res)
  return res.json()
}

async function getJsonOrNull(url) {
  const res = await fetch(url)
  if (res.status === 404) return null
  if (!res.ok) throw await parseError(res)
  return res.json()
}

export const filesApi = {
  getInfo(agentId) {
    return getJson(`${base(agentId)}/info`)
  },

  listDir(agentId, dir) {
    const q = dir ? `?dir=${encodeURIComponent(dir)}` : ''
    return getJson(`${base(agentId)}/tree${q}`)
  },

  async getStatus(agentId) {
    const body = await getJson(`${base(agentId)}/status`)
    return body.files
  },

  getContent(agentId, path) {
    return getJsonOrNull(`${base(agentId)}/content?path=${encodeURIComponent(path)}`)
  },

  getHead(agentId, path) {
    return getJsonOrNull(`${base(agentId)}/head?path=${encodeURIComponent(path)}`)
  },

  async saveContent(agentId, { path, content, expectedMtime = null, force = false, hasBom = false, eol }) {
    const res = await fetch(`${base(agentId)}/content`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, content, expectedMtime, force, hasBom, eol }),
    })
    if (res.status === 409) {
      const body = await res.json()
      return { conflict: true, currentMtime: body.currentMtime }
    }
    if (!res.ok) throw await parseError(res)
    return res.json()
  },
}
