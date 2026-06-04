import { NodeSSH } from 'node-ssh'

export type CommandResult = {
  stdout: string
  stderr: string
  code: number | null
}

const TIMEOUT_MS = 15_000
const AIRCTL_CONFIG = '/opt/pf9/airctl/conf/airctl-config.yaml'

export async function runCommands(
  ip: string,
  sshUser: string,
  privateKey: string,
  commands: string[]
): Promise<CommandResult[]> {
  const ssh = new NodeSSH()
  await ssh.connect({
    host: ip,
    username: sshUser,
    privateKey,
    readyTimeout: TIMEOUT_MS,
  })

  try {
    return await Promise.all(
      commands.map((cmd) =>
        ssh.execCommand(cmd, { execOptions: { pty: false } }).then((r) => ({
          stdout: r.stdout,
          stderr: r.stderr,
          code: r.code,
        }))
      )
    )
  } finally {
    ssh.dispose()
  }
}

export async function runSingleCommand(
  ip: string,
  sshUser: string,
  privateKey: string,
  command: string
): Promise<CommandResult> {
  const [result] = await runCommands(ip, sshUser, privateKey, [command])
  return result
}

export const HEALTH_COMMANDS = [
  'sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml get nodes -o json',
  'sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml get pods -A -o json',
  'sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml top nodes --no-headers 2>/dev/null || echo "METRICS_UNAVAILABLE"',
  `/opt/pf9/airctl/airctl status --config ${AIRCTL_CONFIG} 2>&1 || echo "AIRCTL_ERROR: command failed"`,
  'sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml top pods -A --no-headers 2>/dev/null || echo "POD_METRICS_UNAVAILABLE"',
]

const AIRCTL_BIN = '/opt/pf9/airctl/airctl'

// Full normalized prefixes — the command runner always sends these exact prefixes
export const KUBECTL_PREFIX = 'sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml'
export const AIRCTL_PREFIX = `${AIRCTL_BIN} --config ${AIRCTL_CONFIG}`

export const ALLOWED_EXEC_PREFIXES = [
  KUBECTL_PREFIX,
  AIRCTL_PREFIX,
]

export function isCommandAllowed(command: string): boolean {
  if (/[;&|`$(){}]/.test(command)) return false
  // Allow full-path kubectl/airctl, or the shorthand "airctl <cmd>" form
  return (
    command.startsWith(KUBECTL_PREFIX) ||
    command.startsWith(AIRCTL_BIN) ||
    command.startsWith('airctl ')
  )
}

// Normalize airctl shorthand (used by the AI chat panel)
export function normalizeCommand(command: string): string {
  if (!command.startsWith('airctl ')) return command
  const withBin = command.replace(/^airctl /, `${AIRCTL_BIN} `)
  if (withBin.includes('--config')) return withBin
  return `${withBin} --config ${AIRCTL_CONFIG}`
}

export async function collectDiskPercents(
  nodeIps: string[],
  sshUser: string,
  privateKey: string
): Promise<Map<string, number>> {
  const result = new Map<string, number>()
  // Strips the % sign and prints just the number from the "Use%" column of df
  const DISK_CMD = `df / | awk 'NR==2{gsub(/%/,"",$5); print $5}'`
  await Promise.allSettled(
    nodeIps.map(async (ip) => {
      const ssh = new NodeSSH()
      try {
        await ssh.connect({ host: ip, username: sshUser, privateKey, readyTimeout: 10_000 })
        const r = await ssh.execCommand(DISK_CMD)
        const pct = parseInt(r.stdout.trim(), 10)
        if (!isNaN(pct)) result.set(ip, pct)
      } catch { /* node unreachable — silently skip */ } finally {
        ssh.dispose()
      }
    })
  )
  return result
}
