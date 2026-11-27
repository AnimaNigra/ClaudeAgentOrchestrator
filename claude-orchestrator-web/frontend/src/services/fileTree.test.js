import { describe, it, expect } from 'vitest'
import { statusIndex, withDeleted, ancestorsOf, languageOverride, canDiff, staleDirs } from './fileTree.js'

describe('fileTree', () => {
  it('statusIndex - tečka na všech předcích', () => {
    const { dirtyDirs, byPath } = statusIndex([{ path: 'a/b/c.cs', status: 'M' }])
    expect([...dirtyDirs].sort()).toEqual(['a', 'a/b'])
    expect(byPath.get('a/b/c.cs').status).toBe('M')
  })

  it('statusIndex - kořenový soubor nemá žádné předky', () => {
    const { dirtyDirs } = statusIndex([{ path: 'x.cs', status: 'A' }])
    expect(dirtyDirs.size).toBe(0)
  })

  it('withDeleted - smazaný soubor i smazaná složka', () => {
    const r = withDeleted([{ name: 'x.cs', path: 'src/x.cs', isDir: false, ignored: false }], 'src',
      [{ path: 'src/gone.cs', status: 'D' }, { path: 'src/old/y.cs', status: 'D' }, { path: 'other/z.cs', status: 'D' }])
    expect(r.map(e => [e.path, e.isDir, !!e.deleted])).toEqual([['src/old', true, true], ['src/gone.cs', false, true], ['src/x.cs', false, false]])
  })

  it('withDeleted - kořen a řazení bez ohledu na velikost písmen', () => {
    const real = [{ name: 'b.txt', path: 'b.txt', isDir: false, ignored: false }]
    const r = withDeleted(real, '', [{ path: 'A.txt', status: 'D' }, { path: 'c.txt', status: 'M' }])
    expect(r.map(e => e.path)).toEqual(['A.txt', 'b.txt'])
    expect(r[0]).toEqual({ name: 'A.txt', path: 'A.txt', isDir: false, ignored: false, deleted: true })
    expect(r[1]).toBe(real[0])
  })

  it('withDeleted - nevytváří duplicity pro existující položky', () => {
    const real = [{ name: 'old', path: 'old', isDir: true, ignored: false }]
    const r = withDeleted(real, '', [{ path: 'old/y.cs', status: 'D' }, { path: 'old/z.cs', status: 'D' }])
    expect(r).toHaveLength(1)
  })

  const listing = (...paths) => ({
    entries: paths.map(p => ({ name: p.split('/').pop(), path: p, isDir: false, ignored: false })),
    total: paths.length,
  })

  it('staleDirs - zobrazené složky, kterým ve výpisu chybí cesta ke změně', () => {
    const dirs = { '': listing('src'), src: listing('src/a.cs'), 'src/gen': listing() }
    const files = [
      { path: 'src/a.cs', status: 'M' },
      { path: 'src/gen/x.cs', status: 'U' },       // src/gen je rozbalená a soubor v ní chybí
      { path: 'src/new/y.cs', status: 'A' },       // v src chybí podsložka new
      { path: 'top.cs', status: 'R', oldPath: 'src/old.cs' },
    ]
    expect(staleDirs(files, dirs, new Set(['', 'src', 'src/gen'])).sort()).toEqual(['', 'src', 'src/gen'])
    expect(staleDirs(files, dirs, new Set(['src']))).toEqual(['src'])
  })

  it('staleDirs - přeskočí smazané, skryté, nenačtené a zkrácené výpisy', () => {
    const dirs = { '': listing('src'), src: { ...listing('src/a.cs'), total: 2001 } }
    const files = [
      { path: 'gone.cs', status: 'D' },
      { path: 'Bin/tool.sh', status: 'M' },
      { path: 'src/node_modules/p/i.js', status: 'M' },
      { path: 'src/b.cs', status: 'U' },           // src má jen prvních 2000 položek
      { path: 'lib/c.cs', status: 'U' },
    ]
    expect(staleDirs(files, dirs, new Set(['src', 'lib']))).toEqual([])
    expect(staleDirs(undefined, dirs, new Set(['']))).toEqual([])
  })

  it('ancestorsOf', () => {
    expect(ancestorsOf('a/b/c')).toEqual(['a', 'a/b', 'a/b/c'])
    expect(ancestorsOf('')).toEqual([])
  })

  it('languageOverride', () => {
    expect(languageOverride('x/App.vue')).toBe('html')
    expect(languageOverride('a.csproj')).toBe('xml')
    expect(languageOverride('a.props')).toBe('xml')
    expect(languageOverride('a.targets')).toBe('xml')
    expect(languageOverride('a.cs')).toBeUndefined()
  })

  it('canDiff', () => {
    expect(['M', 'D', 'R', 'A', 'U', 'C'].map(s => canDiff({ status: s }))).toEqual([true, true, true, false, false, false])
    expect(canDiff({})).toBe(false)
    expect(canDiff(undefined)).toBe(false)
  })
})
