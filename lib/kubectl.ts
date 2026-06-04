import type { NodeStatus, PodStatus } from '@/types'

export function parseNodes(nodesJson: string): NodeStatus[] {
  try {
    const data = JSON.parse(nodesJson)
    return (data.items ?? []).map((node: any) => {
      const readyCondition = node.status?.conditions?.find((c: any) => c.type === 'Ready')
      const roles = Object.keys(node.metadata?.labels ?? {})
        .filter((k) => k.startsWith('node-role.kubernetes.io/'))
        .map((k) => k.replace('node-role.kubernetes.io/', ''))
      return {
        name: node.metadata?.name ?? 'unknown',
        ready: readyCondition?.status === 'True',
        roles,
      }
    })
  } catch {
    return []
  }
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
      const startTime = pod.metadata?.creationTimestamp
        ? Math.floor((Date.now() - new Date(pod.metadata.creationTimestamp).getTime()) / 60000)
        : 0
      const age = startTime < 60 ? `${startTime}m` : `${Math.floor(startTime / 60)}h`
      return {
        name: pod.metadata?.name ?? 'unknown',
        namespace: pod.metadata?.namespace ?? 'unknown',
        ready: `${readyContainers}/${containers}`,
        status,
        restarts,
        age,
      }
    })
  } catch {
    return []
  }
}

export function parseTopNodes(topOutput: string): Map<string, number> {
  const memoryMap = new Map<string, number>()
  if (topOutput === 'METRICS_UNAVAILABLE' || !topOutput.trim()) return memoryMap
  for (const line of topOutput.trim().split('\n')) {
    const parts = line.trim().split(/\s+/)
    // Format: NAME  CPU(cores)  CPU%  MEMORY(bytes)  MEMORY%
    if (parts.length >= 5) {
      const nodeName = parts[0]
      const memPercent = parseInt(parts[4].replace('%', ''), 10)
      if (!isNaN(memPercent)) memoryMap.set(nodeName, memPercent)
    }
  }
  return memoryMap
}
