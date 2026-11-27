export function ancestorsOf(path) {
  if (!path) return []
  const parts = path.split('/')
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

export function statusIndex(files) {
  const byPath = new Map()
  const dirtyDirs = new Set()
  for (const f of files ?? []) {
    byPath.set(f.path, f)
    const parts = f.path.split('/')
    for (let i = 1; i < parts.length; i++) dirtyDirs.add(parts.slice(0, i).join('/'))
  }
  return { byPath, dirtyDirs }
}

const cmpName = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' })

export function withDeleted(entries, dir, files) {
  const prefix = dir ? dir + '/' : ''
  const seen = new Set(entries.map(e => e.path))
  const extra = []
  for (const f of files ?? []) {
    if (f.status !== 'D' || !f.path.startsWith(prefix)) continue
    const rest = f.path.slice(prefix.length)
    const slash = rest.indexOf('/')
    const isDir = slash >= 0
    const name = isDir ? rest.slice(0, slash) : rest
    const path = prefix + name
    if (!name || seen.has(path)) continue
    seen.add(path)
    extra.push({ name, path, isDir, ignored: false, deleted: true })
  }
  if (!extra.length) return entries
  return [...entries, ...extra].sort((a, b) =>
    (a.isDir === b.isDir ? 0 : a.isDir ? -1 : 1) || cmpName(a.name, b.name))
}

export function languageOverride(path) {
  const lower = path.toLowerCase()
  if (lower.endsWith('.vue')) return 'html'
  if (/\.(csproj|props|targets)$/.test(lower)) return 'xml'
  return undefined
}

export function canDiff(entry) {
  return ['M', 'D', 'R'].includes(entry?.status)
}
