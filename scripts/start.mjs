/**
 * Inicializador unificado do JARVIS Desktop.
 *
 * Delega o ciclo de vida para o Electron Desktop, garantindo que
 * o ProcessSupervisor gerencie todos os serviços (Bridge, Vite, Voice, Holograma)
 * sem criar processos órfãos ou janelas CMD em segundo plano.
 */

import { spawn } from 'node:child_process';
import process from 'node:process';
import { cpSync, existsSync, mkdirSync } from 'node:fs';

function vendorWasm() {
  const from = 'node_modules/@mediapipe/tasks-vision/wasm';
  const to = 'public/mediapipe';
  if (!existsSync(from)) return;
  if (existsSync(`${to}/vision_wasm_internal.wasm`)) return;
  try {
    mkdirSync(to, { recursive: true });
    cpSync(from, to, { recursive: true });
    console.log('  [vendor] Runtime de rastreamento de mãos copiado para public/mediapipe.');
  } catch (err) {
    console.warn(`  [vendor] Aviso: não foi possível copiar runtime: ${err.message}`);
  }
}

vendorWasm();

console.log('\n[JARVIS] Iniciando JARVIS Desktop através do Electron supervisor...\n');

const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const child = spawn(cmd, ['electron', '.'], {
  stdio: 'inherit',
  windowsHide: false,
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
