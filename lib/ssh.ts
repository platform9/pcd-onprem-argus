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
  `airctl status --config ${AIRCTL_CONFIG} 2>/dev/null || echo "AIRCTL_ERROR"`,
  `airctl host-status --config ${AIRCTL_CONFIG} 2>/dev/null || echo "AIRCTL_ERROR"`,
]

export const ALLOWED_EXEC_PREFIXES = [
  'sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml get',
  'sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml logs',
  'sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml describe',
  'airctl status',
  'airctl host-status',
]

export function isCommandAllowed(command: string): boolean {
  // Reject any command containing shell metacharacters that could enable injection
  if (/[;&|`$(){}]/.test(command)) return false
  return ALLOWED_EXEC_PREFIXES.some((prefix) => command.startsWith(prefix))
}
