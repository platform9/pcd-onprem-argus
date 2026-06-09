import type { NodeStatus, PodStatus } from '@/types'

export function parseNodes(nodesJson: string): NodeStatus[] {
  try {
    const data = JSON.parse(nodesJson)
    return (data.items ?? []).map((node: any) => {
      const readyCondition = node.status?.conditions?.find((c: any) => c.type === 'Ready')
      const roles = Object.keys(node.metadata?.labels ?? {})
        .filter((k) => k.startsWith('node-role.kubernetes.io/'))
        .map((k) => k.replace('node-role.kubernetes.io/', ''))
      const ip = (node.status?.addresses ?? []).find((a: any) => a.type === 'InternalIP')?.address
      return {
        name: node.metadata?.name ?? 'unknown',
        ip,
        ready: readyCondition?.status === 'True',
        roles,
      }
    })
  } catch {
    return []
  }
}

function k8sMemToMiB(s: string | undefined): number | undefined {
  if (!s) return undefined
  const n = parseFloat(s)
  if (isNaN(n)) return undefined
  if (s.endsWith('Gi')) return n * 1024
  if (s.endsWith('Mi')) return n
  if (s.endsWith('Ki')) return n / 1024
  if (s.endsWith('k') || s.endsWith('K')) return n / 1024
  return n / (1024 * 1024) // bare bytes
}

export function parsePods(podsJson: string): PodStatus[] {
  try {
    const data = JSON.parse(podsJson)
    return (data.items ?? []).map((pod: any) => {
      const containers = pod.spec?.containers?.length ?? 0
      const readyContainers = pod.status?.containerStatuses?.filter((c: any) => c.ready).length ?? 0
      const waitingState = pod.status?.containerStatuses?.find(
        (c: any) => c.state?.waiting
      )?.state?.waiting
      const status = waitingState?.reason ?? pod.status?.phase ?? 'Unknown'
      const restarts = pod.status?.containerStatuses?.reduce(
        (sum: number, c: any) => sum + (c.restartCount ?? 0),
        0
      ) ?? 0
      const lastOOMKilled = pod.status?.containerStatuses?.some(
        (c: any) => c.lastState?.terminated?.reason === 'OOMKilled'
      ) ?? false
      const startTime = pod.metadata?.creationTimestamp
        ? Math.floor((Date.now() - new Date(pod.metadata.creationTimestamp).getTime()) / 60000)
        : 0
      const age = startTime < 60 ? `${startTime}m` : `${Math.floor(startTime / 60)}h`

      // Sum memory limits across all containers
      const memLimits: number[] = (pod.spec?.containers ?? [])
        .map((c: any) => k8sMemToMiB(c.resources?.limits?.memory))
        .filter((v: number | undefined): v is number => v !== undefined)
      const memoryLimitMiB = memLimits.length > 0 ? memLimits.reduce((a, b) => a + b, 0) : undefined

      return {
        name: pod.metadata?.name ?? 'unknown',
        namespace: pod.metadata?.namespace ?? 'unknown',
        ready: `${readyContainers}/${containers}`,
        status,
        restarts,
        age,
        ageMinutes: startTime,
        memoryLimitMiB,
        lastOOMKilled: lastOOMKilled || undefined,
      }
    })
  } catch {
    return []
  }
}

// Parse memory string like "256Mi", "1Gi", "512Ki" to MiB
function parseMemMiB(s: string): number {
  const n = parseFloat(s)
  if (s.endsWith('Gi')) return n * 1024
  if (s.endsWith('Mi')) return n
  if (s.endsWith('Ki')) return n / 1024
  if (s.endsWith('k') || s.endsWith('K')) return n / 1024
  return n / (1024 * 1024) // bare bytes
}

// Returns Map<"namespace/name", memMiB>
export function parseTopPods(output: string): Map<string, number> {
  const result = new Map<string, number>()
  if (!output.trim() || output.includes('POD_METRICS_UNAVAILABLE')) return result
  for (const line of output.trim().split('\n')) {
    const parts = line.trim().split(/\s+/)
    // Format (--no-headers -A): NAMESPACE  NAME  CPU(cores)  MEMORY(bytes)
    if (parts.length >= 4) {
      const namespace = parts[0]
      const name = parts[1]
      const memStr = parts[3]
      const memMiB = parseMemMiB(memStr)
      if (!isNaN(memMiB)) result.set(`${namespace}/${name}`, memMiB)
    }
  }
  return result
}

type TopNodeMetrics = { cpuPct: number; memoryPct: number }

export function parseTopNodes(topOutput: string): Map<string, TopNodeMetrics> {
  const metricsMap = new Map<string, TopNodeMetrics>()
  if (topOutput === 'METRICS_UNAVAILABLE' || !topOutput.trim()) return metricsMap
  for (const line of topOutput.trim().split('\n')) {
    const parts = line.trim().split(/\s+/)
    // Format: NAME  CPU(cores)  CPU%  MEMORY(bytes)  MEMORY%
    if (parts.length >= 5) {
      const nodeName = parts[0]
      const cpuPct = parseInt(parts[2].replace('%', ''), 10)
      const memoryPct = parseInt(parts[4].replace('%', ''), 10)
      if (!isNaN(cpuPct) && !isNaN(memoryPct)) {
        metricsMap.set(nodeName, { cpuPct, memoryPct })
      }
    }
  }
  return metricsMap
}
