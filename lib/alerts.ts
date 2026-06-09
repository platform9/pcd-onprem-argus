import { randomUUID } from 'crypto'
import type { Alert, NodeStatus, PodStatus } from '@/types'

const MEMORY_THRESHOLD = 85
const SKIP_STATUSES = new Set(['Completed', 'Succeeded'])

export function deriveEntity(alert: Alert): string {
  switch (alert.type) {
    case 'NODE_NOT_READY':
    case 'HIGH_MEMORY':
    case 'HIGH_CPU':
    case 'HIGH_DISK':
    case 'MEMORY_TREND':
    case 'CPU_TREND': {
      const m = alert.message.match(/^Node (\S+)/)
      return m ? `node:${m[1]}` : 'node:unknown'
    }
    case 'CLBO':
    case 'POD_NOT_READY':
    case 'POD_DEGRADED':
    case 'HIGH_POD_MEMORY': {
      const m = alert.message.match(/^Pod (\S+)/)
      return m ? `pod:${m[1]}` : 'pod:unknown'
    }
    case 'VAULT_TOKEN_ISSUE': {
      const m = alert.message.match(/^vouch pod (\S+)/)
      return m ? `pod:${m[1]}` : 'pod:vouch'
    }
    case 'REGION_NOT_READY':
      return 'region:default'
    default:
      return 'unknown'
  }
}

const HIGH_POD_MEMORY_PCT = 80    // alert when pod uses >80% of its memory limit
const HIGH_POD_MEMORY_NOLIMT_MIB = 3072  // fallback: alert if no limit set and using >3 GiB
const CPU_THRESHOLD = 80

export function detectAlerts(
  nodes: NodeStatus[],
  pods: PodStatus[],
  airctlStatusRaw: string,
  clusterId: string,
  podTopMap?: Map<string, number>   // namespace/name → memMiB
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
    if (node.cpuUsagePercent !== undefined && node.cpuUsagePercent > CPU_THRESHOLD) {
      alerts.push({
        id: randomUUID(),
        type: 'HIGH_CPU',
        severity: 'orange',
        message: `Node ${node.name} CPU usage is ${node.cpuUsagePercent}% (threshold: ${CPU_THRESHOLD}%)`,
        detectedAt: now,
      })
    }
  }

  // Vault token expiry: vouch pods crash when the Vault admin_token expires (PCD-7454)
  const vouchClbo = pods.filter(
    (p) => p.name.includes('vouch') && p.status === 'CrashLoopBackOff'
  )
  for (const pod of vouchClbo) {
    alerts.push({
      id: randomUUID(),
      type: 'VAULT_TOKEN_ISSUE',
      severity: 'red',
      message: `vouch pod ${pod.name} is CrashLoopBackOff — Vault admin_token may have expired (PCD-7454). Check vault pod logs and renew the token.`,
      detectedAt: now,
    })
  }
  const vouchPodNames = new Set(vouchClbo.map((p) => p.name))

  for (const pod of pods) {
    if (SKIP_STATUSES.has(pod.status)) continue
    if (vouchPodNames.has(pod.name)) continue  // already handled as VAULT_TOKEN_ISSUE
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
    } else if (pod.status === 'Running' && pod.ageMinutes > 5) {
      const [ready, total] = pod.ready.split('/').map(Number)
      if (!isNaN(ready) && !isNaN(total) && total > 0 && ready < total) {
        alerts.push({
          id: randomUUID(),
          type: 'POD_DEGRADED',
          severity: 'orange',
          message: `Pod ${pod.name} in ${pod.namespace} is Running but only ${pod.ready} containers ready`,
          detectedAt: now,
        })
      }
    }
    if (pod.lastOOMKilled) {
      alerts.push({
        id: randomUUID(),
        type: 'OOM_KILLED',
        severity: 'red',
        message: `Pod ${pod.name} in ${pod.namespace} was OOMKilled (restarts: ${pod.restarts}) — memory limit exceeded`,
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

  if (podTopMap) {
    for (const [key, memMiB] of podTopMap) {
      const slash = key.indexOf('/')
      const podName = slash >= 0 ? key.slice(slash + 1) : key
      const ns = slash >= 0 ? key.slice(0, slash) : 'unknown'
      const podStatus = pods.find((p) => p.name === podName && p.namespace === ns)
      const limitMiB = podStatus?.memoryLimitMiB
      const usedMiB = Math.round(memMiB)

      let shouldAlert = false
      let memStr = ''

      if (limitMiB) {
        const pct = (memMiB / limitMiB) * 100
        if (pct > HIGH_POD_MEMORY_PCT) {
          shouldAlert = true
          memStr = `${usedMiB} / ${Math.round(limitMiB)} MiB (${Math.round(pct)}% of limit)`
        }
      } else if (memMiB > HIGH_POD_MEMORY_NOLIMT_MIB) {
        shouldAlert = true
        memStr = `${usedMiB} MiB (no limit set)`
      }

      if (shouldAlert) {
        alerts.push({
          id: randomUUID(),
          type: 'HIGH_POD_MEMORY',
          severity: limitMiB ? 'red' : 'orange',
          message: `Pod ${podName} in ${ns} using ${memStr}`,
          detectedAt: now,
        })
      }
    }
  }

  return alerts
}
