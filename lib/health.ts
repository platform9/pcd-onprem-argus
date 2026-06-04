import { runCommands, HEALTH_COMMANDS } from './ssh'
import { parseNodes, parsePods, parseTopNodes } from './kubectl'
import { parseAirctlStatus } from './airctl'
import { detectAlerts } from './alerts'
import type { ClusterSnapshot } from '@/types'

export async function buildSnapshot(
  clusterId: string,
  ip: string,
  sshUser: string,
  privateKey: string
): Promise<ClusterSnapshot> {
  const now = Date.now()
  try {
    const results = await runCommands(ip, sshUser, privateKey, HEALTH_COMMANDS)
    const [nodesResult, podsResult, topResult, statusResult, hostResult] = results

    const nodes = parseNodes(nodesResult.stdout)
    const pods = parsePods(podsResult.stdout)
    const memoryMap = parseTopNodes(topResult.stdout)

    // Merge memory usage into nodes
    for (const node of nodes) {
      if (memoryMap.has(node.name)) {
        node.memoryUsagePercent = memoryMap.get(node.name)
      }
    }

    const { raw: airctlStatus } = parseAirctlStatus(statusResult.stdout)
    const hostStatus = hostResult.stdout

    const alerts = detectAlerts(nodes, pods, airctlStatus, clusterId)

    return { clusterId, timestamp: now, nodes, pods, alerts, airctlStatus, hostStatus }
  } catch (err) {
    return {
      clusterId,
      timestamp: now,
      nodes: [],
      pods: [],
      alerts: [],
      airctlStatus: '',
      hostStatus: '',
      connectionError: err instanceof Error ? err.message : 'SSH connection failed',
    }
  }
}
