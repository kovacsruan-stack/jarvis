import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const mainSource = await fs.readFile(path.join(projectRoot, 'desktop/main.mjs'), 'utf8')

test('Electron IPC accepts only the main window main frame', () => {
  assert.match(mainSource, /function isTrustedIpcEvent\(event\)/)
  assert.match(mainSource, /event\?\.sender !== mainWindow\.webContents/)
  assert.match(mainSource, /event\.senderFrame === event\.sender\.mainFrame/)
})

test('Every privileged IPC handler validates its sender before acting', () => {
  const ipcSection = mainSource.slice(mainSource.indexOf('function registerIpc()'), mainSource.indexOf("app.on('before-quit'"))
  const registrations = [...ipcSection.matchAll(/ipcMain\.(?:on|handle)\(/g)]
  assert.ok(registrations.length >= 8, 'Expected all desktop IPC channels to be registered')
  assert.match(ipcSection, /ipcMain\.handle\('jarvis:panel:visibility', \(event\) => \{\s*if \(!isTrustedIpcEvent\(event\)\)/)
  assert.match(ipcSection, /ipcMain\.on\('jarvis:panel:show', \(event\) => \{\s*if \(isTrustedIpcEvent\(event\)\)/)
  assert.match(ipcSection, /ipcMain\.on\('jarvis:voice:send', \(event, payload\) => \{\s*if \(!isTrustedIpcEvent\(event\)/)
  assert.match(ipcSection, /ipcMain\.handle\('jarvis:voice:status', \(event\) => \{\s*if \(!isTrustedIpcEvent\(event\)\)/)
  assert.match(ipcSection, /ipcMain\.handle\('jarvis:processes:status', \(event\) => \{\s*if \(!isTrustedIpcEvent\(event\)\)/)
  assert.equal((ipcSection.match(/isTrustedIpcEvent\(event\)/g) || []).length >= registrations.length, true)
})

test('Electron blocks navigation outside the packaged app or current dev origin', () => {
  assert.match(mainSource, /webContents\.on\('will-navigate'/)
  assert.match(mainSource, /destination\.origin === expectedOrigin/)
  assert.match(mainSource, /path\.resolve\(destinationFile\)\.toLowerCase\(\) === path\.resolve\(expectedFile\)\.toLowerCase\(\)/)
  assert.match(mainSource, /event\.preventDefault\(\)/)
})
