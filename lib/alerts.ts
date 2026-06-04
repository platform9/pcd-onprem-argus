import { randomUUID } from 'crypto'
import type { Alert, NodeStatus, PodStatus } from '@/types'

const MEMORY_THRESHOLD = 85
const SKIP_STATUSES = new Set(['Completed', 'Succeeded'])

export function detectAlerts(
  nodes: NodeStatus[],
  pods: PodStatus[],
  airctlStatusRaw: string,
  clusterId: string
): Alert[] {
  const alerts: Alert[] = []
  const now = Date.now()

  for (const node of nodes) {
    if (!node.ready) {
      alerts.push({
        id: randomUUID(),
        type: 'NODE_NOT_READY',
        severity: 'red',
        message: `Node ${node.name} is Not Ready`,
        detectedAt: now,
      })
    }
    if (node.memoryUsagePercent !== undefined && node.memoryUsagePercent > MEMORY_THRESHOLD) {
      alerts.push({
        id: randomUUID(),
        type: 'HIGH_MEMORY',
        severity: 'orange',
        message: `Node ${node.name} memory usage is ${node.memoryUsagePercent}% (threshold: ${MEMORY_THRESHOLD}%)`,
        detectedAt: now,
      })
    }
  }

  for (const pod of pods) {
    if (SKIP_STATUSES.has(pod.status)) continue
    if (pod.status === 'CrashLoopBackOff') {
      alerts.push({
        id: randomUUID(),
        type: 'CLBO',
        severity: 'red',
        message: `Pod ${pod.name} in ${pod.namespace} is CrashLoopBackOff (restarts: ${pod.restarts})`,
        detectedAt: now,
      })
    } else if (pod.status === 'Pending' || pod.status === 'Error') {
      alerts.push({
        id: randomUUID(),
        type: 'POD_NOT_READY',
        severity: 'orange',
        message: `Pod ${pod.name} in ${pod.namespace} is ${pod.status}`,
        detectedAt: now,
      })
    }
  }

  const isRegionReady =
    airctlStatusRaw.includes('Ready') &&
    !airctlStatusRaw.includes('Not Ready') &&
    airctlStatusRaw !== 'AIRCTL_ERROR'
  if (!isRegionReady && airctlStatusRaw !== 'AIRCTL_ERROR' && airctlStatusRaw !== '') {
    alerts.push({
      id: randomUUID(),
      type: 'REGION_NOT_READY',
      severity: 'red',
      message: 'PCD region is not fully ready — check airctl status',
      detectedAt: now,
    })
  }

  return alerts
}
