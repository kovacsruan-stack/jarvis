/**
 * JARVIS 4.0 — Process-Isolated Quality Gate Runner.
 *
 * Runs lint/test verification of sandboxed code ONLY inside a verified
 * process-isolation boundary (Docker container with --network=none,
 * --cap-drop=ALL, --memory=512m, --cpus=1, --pids-limit=64) when explicitly
 * enabled via JARVIS_ENABLE_DOCKER_SANDBOX=1.
 *
 * Never executes untrusted generated code directly on the host OS.
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export class IsolatedQualityGateRunner {
  constructor({
    enabled = process.env.JARVIS_ENABLE_DOCKER_SANDBOX === '1',
    dockerImage = process.env.JARVIS_SANDBOX_DOCKER_IMAGE || 'node:22-alpine',
    timeoutMs = 120_000,
    execFileImpl = execFileAsync,
  } = {}) {
    this.enabled = Boolean(enabled)
    this.dockerImage = String(dockerImage || 'node:22-alpine')
    this.timeoutMs = Number.isInteger(timeoutMs) && timeoutMs >= 5_000 ? timeoutMs : 120_000
    this.execFileImpl = execFileImpl
  }

  async detectBackend() {
    if (!this.enabled) {
      return {
        available: false,
        backend: 'none',
        reason: 'execution_isolation_not_configured',
      }
    }
    try {
      await this.execFileImpl('docker', ['info', '--format', '{{.ServerVersion}}'], {
        timeout: 5_000,
        windowsHide: true,
      })
      return {
        available: true,
        backend: 'docker_restricted',
        image: this.dockerImage,
      }
    } catch {
      return {
        available: false,
        backend: 'none',
        reason: 'docker_daemon_unavailable',
      }
    }
  }

  async runInContainer({ projectDir, command = ['node', '--check'] }) {
    const detection = await this.detectBackend()
    if (!detection.available) {
      return {
        executed: false,
        passed: false,
        backend: detection.backend,
        reason: detection.reason,
        stdout: '',
        stderr: '',
      }
    }

    const args = [
      'run', '--rm',
      '--network=none',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges',
      '--read-only',
      '--tmpfs', '/tmp:rw,noexec,nosuid,size=64m',
      '--memory=512m',
      '--cpus=1',
      '--pids-limit=64',
      '-v', `${projectDir}:/workspace:ro`,
      '-w', '/workspace',
      this.dockerImage,
      ...command,
    ]

    try {
      const { stdout = '', stderr = '' } = await this.execFileImpl('docker', args, {
        timeout: this.timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      })
      return {
        executed: true,
        passed: true,
        backend: detection.backend,
        stdout: String(stdout).slice(0, 4_000),
        stderr: String(stderr).slice(0, 4_000),
      }
    } catch (error) {
      return {
        executed: true,
        passed: false,
        backend: detection.backend,
        reason: 'container_check_failed',
        stdout: String(error?.stdout || '').slice(0, 4_000),
        stderr: String(error?.stderr || error?.message || '').slice(0, 4_000),
      }
    }
  }
}
