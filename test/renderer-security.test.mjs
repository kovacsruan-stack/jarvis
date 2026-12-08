import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const read = (relativePath) => fs.readFile(path.join(projectRoot, relativePath), 'utf8')

test('Renderer uses only the local bridge and never embeds provider credentials', async () => {
  const [brain, bridge, config, tts, capabilities, app, packageJson, envExample] = await Promise.all([
    read('src/lib/brain.ts'),
    read('src/lib/bridge.ts'),
    read('src/config.ts'),
    read('src/lib/tts.ts'),
    read('src/lib/capabilities.ts'),
    read('src/App.tsx'),
    read('package.json').then(JSON.parse),
    read('.env.example'),
  ])

  assert.match(brain, /export const usingBridge = true/)
  assert.match(brain, /return bridge\.ask\(prompt, handlers\)/)
  assert.doesNotMatch(brain, /from ['"]\.\/anthropic['"]/)
  assert.match(bridge, /from ['"]\.\/brain-types['"]/)
  assert.doesNotMatch(config, /VITE_ANTHROPIC_API_KEY|VITE_ELEVENLABS_API_KEY|MCP_SERVERS/)
  assert.doesNotMatch(tts, /api\.elevenlabs\.com|xi-api-key|env\.elevenKey/)
  assert.match(tts, /BRIDGE_HTTP_URL\s*\+\s*["']\/tts\/local["']/)
  assert.doesNotMatch(capabilities, /env\.elevenKey|BACKEND !==/)
  assert.doesNotMatch(app, /env\.anthropicKey/)
  assert.equal(packageJson.dependencies['@anthropic-ai/sdk'], undefined)
  assert.doesNotMatch(envExample, /VITE_ANTHROPIC_API_KEY|VITE_ELEVENLABS_API_KEY/)
  await assert.rejects(fs.access(path.join(projectRoot, 'src/lib/anthropic.ts')))
})

test('Built renderer bundle contains no direct provider-key markers when dist exists', async (t) => {
  const distAssets = path.join(projectRoot, 'dist', 'assets')
  let files
  try {
    files = await fs.readdir(distAssets)
  } catch {
    t.skip('Build de produÃ§Ã£o ainda nÃ£o foi gerado.')
    return
  }

  const jsFiles = files.filter((file) => file.endsWith('.js'))
  assert.ok(jsFiles.length > 0, 'Nenhum bundle JavaScript foi encontrado.')
  const contents = await Promise.all(
    jsFiles.map((file) => fs.readFile(path.join(distAssets, file), 'utf8')),
  )
  const bundle = contents.join('\n')
  for (const marker of [
    'api.anthropic.com',
    'xi-api-key',
    'sk-ant-',
    'VITE_ANTHROPIC_API_KEY',
    'VITE_ELEVENLABS_API_KEY',
    'mcp.notion.com',
    '@anthropic-ai/sdk',
  ]) {
    assert.equal(bundle.includes(marker), false, 'Marcador de credencial/provider encontrado: ' + marker)
  }
})
