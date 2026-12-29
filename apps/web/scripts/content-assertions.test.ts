import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isLocalSupabaseUrl, requireRecord, requireText, urlHostForLog } from './content-assertions'

const CONTENT_DIR = join(import.meta.dirname, 'content')

describe('requireText', () => {
  it('accepts a non-blank string', () => {
    expect(() => requireText('VRT-P2-DLG-01', "file[0]: 'num'")).not.toThrow()
  })

  it.each([
    ['an empty string', ''],
    ['a whitespace-only string', '   '],
    ['undefined', undefined],
    ['null', null],
    ['a number', 7],
    ['an object', { a: 1 }],
  ])('rejects %s', (_label, value) => {
    expect(() => requireText(value, "file[0]: 'num'")).toThrow(/must be a non-empty string/)
  })

  it('names the offending field in the message so the operator can find it', () => {
    expect(() => requireText('', "content/foo.json[3] (VRT-P2-DLG-04): 'canonical'")).toThrow(
      "content/foo.json[3] (VRT-P2-DLG-04): 'canonical'",
    )
  })

  it('shows the received value in the message', () => {
    expect(() => requireText(42, 'label')).toThrow('got 42')
  })
})

describe('requireRecord', () => {
  it('accepts a plain object', () => {
    expect(() => requireRecord({ num: 'x' }, 'file[0]')).not.toThrow()
  })

  it.each([
    ['null', null],
    ['an array', [1, 2]],
    ['a string', 'nope'],
    ['undefined', undefined],
  ])('rejects %s', (_label, value) => {
    expect(() => requireRecord(value, 'file[0]')).toThrow(/must be an object/)
  })

  it('names the offending node in the message so the operator can find it', () => {
    expect(() => requireRecord(null, 'content/foo.json[2]')).toThrow('content/foo.json[2]')
  })
})

describe('shipped content files', () => {
  it.each(readdirSync(CONTENT_DIR))('%s declares whether the batch is released', (name) => {
    const file: unknown = JSON.parse(readFileSync(join(CONTENT_DIR, name), 'utf8'))
    expect(file).toHaveProperty('lifecycle', expect.stringMatching(/^(released|pilot)$/))
  })
})

describe('isLocalSupabaseUrl', () => {
  it.each([
    'http://localhost:54321',
    'http://127.0.0.1:54321',
    // The scheme is not part of the predicate — the host is still this machine.
    'https://localhost',
    'http://[::1]:54321',
  ])('treats %s as this machine', (url) => {
    expect(isLocalSupabaseUrl(url)).toBe(true)
  })

  it.each([
    // A prefix check reads this one as local.
    'http://localhost.example.com',
    'http://localhost.attacker.test:54321',
    'http://127.0.0.10',
    'https://abcdefghijklm.supabase.co',
    'http://notlocalhost',
  ])('refuses %s', (url) => {
    expect(isLocalSupabaseUrl(url)).toBe(false)
  })

  it.each(['', 'localhost:54321', 'not a url'])('refuses the unparseable input %j', (url) => {
    expect(isLocalSupabaseUrl(url)).toBe(false)
  })
})

describe('urlHostForLog', () => {
  it('returns only the host, dropping userinfo, path and query', () => {
    expect(urlHostForLog('https://user:secret@db.example.com:5432/path?token=abc')).toBe(
      'db.example.com:5432',
    )
  })

  it('returns a placeholder for an unparseable URL without echoing it', () => {
    expect(urlHostForLog('not-a-url-secret')).toBe('unparseable URL')
  })

  it('returns a placeholder when the URL has no host', () => {
    expect(urlHostForLog('localhost:54321')).toBe('unparseable URL')
  })
})
