import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const web = join(__dirname, '../../..')
const dir = join(web, 'public/quiz-tools/fc')
const files = (): string[] => {
  try {
    return readdirSync(dir).filter((n) => n.endsWith('.webp'))
  } catch {
    return []
  }
}

function riffChunkIds(buf: Buffer): string[] {
  const ids: string[] = []
  let at = 12
  while (at + 8 <= buf.length) {
    ids.push(buf.toString('ascii', at, at + 4))
    const size = buf.readUInt32LE(at + 4)
    at += 8 + size + (size % 2)
  }
  return ids
}

describe('flight computer face images', () => {
  it('ships 16 WebP files', () => {
    expect(files()).toHaveLength(16)
  })

  it('keeps each file at or under 300 KB and the folder at or under 1.4 MB', () => {
    const sizes = files().map((f) => statSync(join(dir, f)).size)
    expect(sizes).toHaveLength(16)
    expect(Math.max(...sizes)).toBeLessThanOrEqual(300 * 1024)
    expect(sizes.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1.4 * 1024 * 1024)
  })

  it('pairs every -625 file with a -1250 file', () => {
    const names = files()
    expect(names.length).toBeGreaterThan(0)
    const small = names.filter((n) => n.endsWith('-625.webp'))
    expect(small).toHaveLength(8)
    expect(small.filter((n) => !names.includes(n.replace('-625', '-1250')))).toEqual([])
  })

  it('starts every file with the RIFF/WEBP signature', () => {
    const heads = files().map((f) => {
      const b = readFileSync(join(dir, f))
      return `${b.toString('ascii', 0, 4)}${b.toString('ascii', 8, 12)}`
    })
    expect(heads).toHaveLength(16)
    expect(heads.every((h) => h === 'RIFFWEBP')).toBe(true)
  })

  it('carries no EXIF, XMP or ICC chunk', () => {
    const all = files().flatMap((f) => riffChunkIds(readFileSync(join(dir, f))))
    expect(all.length).toBeGreaterThan(0)
    expect(all.filter((id) => ['EXIF', 'XMP ', 'ICCP'].includes(id))).toEqual([])
  })
})

describe('flight computer brand check', () => {
  const BRAND = new RegExp(['cr-?3', 'jeppe' + 'sen', '\\basa\\b', 'pool' + 'ey'].join('|'), 'i')
  const walk = (d: string): string[] => {
    try {
      return readdirSync(d).flatMap((n) => {
        const p = join(d, n)
        return statSync(p).isDirectory() ? walk(p) : [p]
      })
    } catch {
      return []
    }
  }
  const textFiles = [
    ...walk(join(web, 'app/app/quiz/session/_components/tools/flight-computer')),
    ...walk(join(web, 'app/app/quiz/session/_components/tools/help')),
  ].filter((f) => /\.(tsx?|ts)$/.test(f) && !f.includes('.test.'))

  it('names no brand in a public/quiz-tools file name', () => {
    const names = walk(join(web, 'public/quiz-tools')).map((f) => f.split('/').pop() ?? '')
    expect(names).toHaveLength(17)
    expect(names.filter((n) => BRAND.test(n))).toEqual([])
  })

  it('names no brand in the new flight computer and help sources', () => {
    expect(textFiles.length).toBeGreaterThan(0)
    expect(textFiles.filter((f) => BRAND.test(readFileSync(f, 'utf8')))).toEqual([])
  })
})
