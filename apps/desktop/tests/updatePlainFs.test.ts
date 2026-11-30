import { readFileSync } from 'node:fs'
import * as nodeFs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { plainFs } from '../src/updates/plainFs'

// 30.11.2026: оновлення головної каси при перезапуску не встановилось — звичайний fs у Electron не читає файл app.asar.
describe('update code reads program files without asar unpacking', () => {
  const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

  it('outside Electron the plain file system is the ordinary one', () => {
    expect(process.versions.electron).toBeUndefined()
    expect(plainFs()).toBe(nodeFs)
  })

  it('the main till update and the manager PC folder never import fs directly', () => {
    for (const file of ['../src/updates/mainTillUpdate.ts', '../src/updates/managerAppFolder.ts']) {
      const source = read(file)
      expect(source, file).not.toContain("from 'node:fs'")
      expect(source, file).not.toContain("from 'node:fs/promises'")
      expect(source, file).not.toContain("from 'fs'")
      expect(source, file).toContain("import { plainFs } from './plainFs'")
      expect(source, file).toContain('= plainFs().promises')
    }
    expect(read('../src/updates/plainFs.ts')).toContain("require('original-fs')")
  })

  it('the check under real Electron is part of CI', () => {
    expect(read('../../../.github/workflows/verify.yml')).toContain('electron scripts/main-till-update-electron-smoke.cjs')
  })
})
