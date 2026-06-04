import { runCommands, HEALTH_COMMANDS } from './ssh'
import { parseNodes, parsePods, parseTopNodes, parseTopPods } from './kubectl'
import { parseAirctlStatus } from './airctl'
import { detectAlerts } from './alerts'
import type { ClusterSnapshot } from '@/types'

async function buildSnapshotFromNode(
  clusterId: string,
  ip: string,
  sshUser: string,
  privateKey: string,
  usingFallback: boolean
): Promise<ClusterSnapshot> {
  const now = Date.now()
  const results = await runCommands(ip, sshUser, privateKey, HEALTH_COMMANDS)
  const [nodesResult, podsResult, topResult, statusResult, topPodsResult] = results

  const nodes = parseNodes(nodesResult.stdout)
  const pods = parsePods(podsResult.stdout)
  const metricsMap = parseTopNodes(topResult.stdout)
  const podTopMap = parseTopPods(topPodsResult?.stdout ?? '')

  for (const node of nodes) {
    const m = metricsMap.get(node.name)
    if (m) {
      node.memoryUsagePercent = m.memoryPct
      node.cpuUsagePercent = m.cpuPct
    }
  }

  const { raw: airctlStatus } = parseAirctlStatus(statusResult.stdout)
  const alerts = detectAlerts(nodes, pods, airctlStatus, clusterId, podTopMap)

  return {
    clusterId,
    timestamp: now,
    nodes,
    pods,
    alerts,
    airctlStatus,
    activeNode: ip,
    usingFallback,
    alertHistory: [],
  }
}

export async function buildSnapshot(
  clusterId: string,
  ips: string[],
  sshUser: string,
  privateKey: string
): Promise<ClusterSnapshot> {
  const now = Date.now()
  const errors: string[] = []

  for (let i = 0; i < ips.length; i++) {
    try {
      return await buildSnapshotFromNode(clusterId, ips[i], sshUser, privateKey, i > 0)
    } catch (err) {
      errors.push(`${ips[i]}: ${err instanceof Error ? err.message : 'failed'}`)
    }
  }

  return {
    clusterId,
    timestamp: now,
    nodes: [],
    pods: [],
    alerts: [],
    airctlStatus: '',
    connectionError: `All nodes unreachable — ${errors.join(' | ')}`,
    alertHistory: [],
  }
}
