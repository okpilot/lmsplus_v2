import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SERIAL_SUFFIX = '.serial.integration.test.ts'

/** For these statements `supautils` locks tables of `auth`, `storage` and `realtime`. */
const LOCKING_STATEMENT = /\b(?:(?:create|alter|drop)\s+policy|drop\s+trigger)\b/i

type SourceFile = { name: string; text: string }

const withLockingStatement = (files: SourceFile[]) =>
  files.filter((file) => LOCKING_STATEMENT.test(file.text)).map((file) => file.name)

const outsideSerialGroup = (files: SourceFile[]) =>
  withLockingStatement(files).filter((name) => !name.endsWith(SERIAL_SUFFIX))

/** This file holds the statements as test data. */
const sourceFiles = (): SourceFile[] =>
  readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && name !== 'serial-ddl.test.ts')
    .map((name) => ({ name, text: readFileSync(join(__dirname, name), 'utf8') }))

describe('integration files with a statement that locks shared tables', () => {
  it('are all in the serial group', () => {
    const files = sourceFiles()

    expect(withLockingStatement(files)).toEqual(
      expect.arrayContaining([
        'client-rights-catalog.serial.integration.test.ts',
        'row-rules-catalog.serial.integration.test.ts',
        'row-rules-live-rows-catalog.serial.integration.test.ts',
        'rpc-invigilation-staff-reads-edges.serial.integration.test.ts',
      ]),
    )
    expect(outsideSerialGroup(files)).toEqual([])
  })

  it.each([
    ['CREATE POLICY', 'CREATE POLICY zz_read ON public.zz_table USING (true);'],
    ['ALTER POLICY', 'ALTER POLICY zz_read ON public.zz_table USING (false);'],
    ['DROP POLICY', 'DROP POLICY zz_read ON public.zz_table;'],
    ['DROP TRIGGER', 'DROP TRIGGER zz_trigger ON public.zz_table;'],
    ['small letters and a line break', 'create\n  policy zz_read on public.zz_table;'],
  ])('are reported outside the serial group: %s', (_case, text) => {
    expect(
      outsideSerialGroup([
        { name: 'zz.integration.test.ts', text },
        { name: 'folder/zz-helper.ts', text },
        { name: 'zz.serial.integration.test.ts', text },
      ]),
    ).toEqual(['zz.integration.test.ts', 'folder/zz-helper.ts'])
  })

  it.each([
    ['CREATE TRIGGER', 'CREATE TRIGGER zz_trigger BEFORE UPDATE ON public.zz_table;'],
    ['COMMENT ON POLICY', "COMMENT ON POLICY zz_read ON public.zz_table IS 'text';"],
  ])('do not include a file with %s only', (_case, text) => {
    expect(outsideSerialGroup([{ name: 'zz.integration.test.ts', text }])).toEqual([])
  })
})
