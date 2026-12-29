import { describe, expect, it } from 'vitest'
import { parseImportArgs } from './parse-import-args'

describe('parseImportArgs', () => {
  it('reads both flag values from a well-formed invocation', () => {
    expect(parseImportArgs(['--file', 'q.json', '--base-dir', '/imgs'])).toEqual({
      file: 'q.json',
      baseDir: '/imgs',
    })
  })

  it('accepts the flags in either order', () => {
    expect(parseImportArgs(['--base-dir', '/imgs', '--file', 'q.json'])).toEqual({
      file: 'q.json',
      baseDir: '/imgs',
    })
  })

  it('leaves a value empty when its flag is absent', () => {
    expect(parseImportArgs(['--file', 'q.json'])).toEqual({ file: 'q.json', baseDir: '' })
    expect(parseImportArgs([])).toEqual({ file: '', baseDir: '' })
  })

  it.each([
    ['--file', ['--file']],
    ['--base-dir', ['--file', 'q.json', '--base-dir']],
    ['--file', ['--file', '']],
  ])('stops when %s has no value: %j', (flag, argv) => {
    expect(() => parseImportArgs(argv)).toThrow(new Error(`Missing value for ${flag}`))
  })

  it.each([
    ['--sync-content', ['--sync-content', '--file', 'q.json']],
    ['--sync-content', ['--file', 'q.json', '--sync-content']],
    ['q.json', ['q.json']],
  ])('stops on the unknown argument %s: %j', (unknown, argv) => {
    expect(() => parseImportArgs(argv)).toThrow(new Error(`Unknown argument: ${unknown}`))
  })

  it('accepts a value that starts with a dash', () => {
    expect(parseImportArgs(['--file', '-q.json'])).toEqual({ file: '-q.json', baseDir: '' })
  })

  it('never reads the value of one flag as another flag', () => {
    expect(() => parseImportArgs(['--file', '--base-dir', '/d'])).toThrow(
      new Error('Unknown argument: /d'),
    )
  })
})
