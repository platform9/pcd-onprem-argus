import { randomUUID } from 'crypto'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { buildSnapshot } from '@/lib/health'
import { collectDiskPercents } from '@/lib/ssh'
import { deriveEntity } from '@/lib/alerts'
import { dispatchAlertNotifications } from '@/lib/notifications'
import type { ClusterSnapshot, AlertIncident, AlertType } from '@/types'

const POLL_INTERVAL_MS = 30_000
const METRIC_INTERVAL_MS = 2 * 60 * 1000
const METRIC_RETENTION_MS = 24 * 60 * 60 * 1000

function getAppSecret(): string {
  const s = process.env.APP_SECRET
  if (!s) throw new Error('APP_SECRET environment variable is required')
  return s
}

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string; node_ips: string }
type KeyRow = { encrypted_key: string }
type OpenIncidentRow = { id: string; type: string; entity: string; fired_at: number }
type ResolvedIncidentRow = { id: string; type: string; entity: string; fired_at: number; resolved_at: number }

// Per-cluster mutable state tracked across poll cycles
const clusterState = new Map<string, { nodeIps: string[]; discoveryDone: boolean; polling: boolean }>()

function reconcileIncidents(clusterId: string, snapshot: ClusterSnapshot): ClusterSnapshot['alerts'] {
  const now = Date.now()
  const getOpen = db.prepare(
    `SELECT id, type, entity, fired_at FROM alert_incidents WHERE cluster_id = ? AND resolved_at IS NULL`
  )
  const insertIncident = db.prepare(
    `INSERT INTO alert_incidents (id, cluster_id, type, entity, fired_at, resolved_at) VALUES (?, ?, ?, ?, ?, NULL)`
  )
  const resolveIncident = db.prepare(
    `UPDATE alert_incidents SET resolved_at = ? WHERE id = ?`
  )
  const pruneOld = db.prepare(
    `DELETE FROM alert_incidents WHERE cluster_id = ? AND fired_at < ?`
  )

  const open = getOpen.all(clusterId) as OpenIncidentRow[]

  const newlyFired: ClusterSnapshot['alerts'] = []
  for (const alert of snapshot.alerts) {
    const entity = deriveEntity(alert)
    if (!open.some((r) => r.type === alert.type && r.entity === entity)) {
      insertIncident.run(randomUUID(), clusterId, alert.type, entity, now)
      newlyFired.push(alert)
    }
  }

  for (const row of open) {
    const stillActive = snapshot.alerts.some(
      (a) => a.type === row.type && deriveEntity(a) === row.entity
    )
    if (!stillActive) resolveIncident.run(now, row.id)
  }

  if (Math.random() < 0.1) pruneOld.run(clusterId, now - METRIC_RETENTION_MS)

  return newlyFired
}

function writeMetrics(clusterId: string, snapshot: ClusterSnapshot, diskMap?: Map<string, number>) {
  if (snapshot.connectionError || snapshot.nodes.length === 0) return

  const now = Date.now()
  // Check DB for last write time so we don't double-write when SSE is also active
  const lastWriteStmt = db.prepare(
    `SELECT MAX(timestamp) as ts FROM node_metrics WHERE cluster_id = ? AND node_name = ?`
  )
  const insertMetric = db.prepare(
    `INSERT INTO node_metrics (cluster_id, node_name, timestamp, memory_pct, cpu_pct, disk_pct) VALUES (?, ?, ?, ?, ?, ?)`
  )
  const deleteOld = db.prepare(
    `DELETE FROM node_metrics WHERE cluster_id = ? AND timestamp < ?`
  )

  for (const node of snapshot.nodes) {
    const row = lastWriteStmt.get(clusterId, node.name) as { ts: number | null }
    if (now - (row?.ts ?? 0) >= METRIC_INTERVAL_MS) {
      const diskPct = diskMap?.get(node.ip ?? '') ?? null
      insertMetric.run(
        clusterId, node.name, now,
        node.memoryUsagePercent ?? null,
        node.cpuUsagePercent ?? null,
        diskPct
      )
    }
  }
  if (Math.random() < 0.1) deleteOld.run(clusterId, now - METRIC_RETENTION_MS)
}

function injectDiskAlerts(clusterId: string, snapshot: ClusterSnapshot) {
  const rows = db.prepare(
    `SELECT node_name, disk_pct FROM node_metrics
     WHERE cluster_id = ? AND disk_pct IS NOT NULL
     ORDER BY timestamp DESC`
  ).all(clusterId) as Array<{ node_name: string; disk_pct: number }>

  const seen = new Set<string>()
  for (const row of rows) {
    if (seen.has(row.node_name)) continue
    seen.add(row.node_name)
    if (row.disk_pct > 80) {
      snapshot.alerts.push({
        id: randomUUID(),
        type: 'HIGH_DISK',
        severity: row.disk_pct > 90 ? 'red' : 'orange',
        message: `Node ${row.node_name} disk usage is ${row.disk_pct}% (threshold: 80%)`,
        detectedAt: Date.now(),
      })
    }
  }
}

function injectTrendAlerts(clusterId: string, snapshot: ClusterSnapshot) {
  const windowMs = 12 * 60 * 1000
  const rows = db.prepare(
    `SELECT node_name, memory_pct, cpu_pct, timestamp FROM node_metrics
     WHERE cluster_id = ? AND timestamp >= ?
     ORDER BY node_name ASC, timestamp ASC`
  ).all(clusterId, Date.now() - windowMs) as Array<{
    node_name: string; memory_pct: number | null; cpu_pct: number | null; timestamp: number
  }>

  const byNode = new Map<string, typeof rows>()
  for (const r of rows) {
    if (!byNode.has(r.node_name)) byNode.set(r.node_name, [])
    byNode.get(r.node_name)!.push(r)
  }

  const now = Date.now()
  for (const [nodeName, samples] of byNode) {
    const memSamples = samples.filter((s) => s.memory_pct !== null).map((s) => s.memory_pct as number)
    if (memSamples.length >= 4) {
      const last4 = memSamples.slice(-4)
      const isRising = last4.every((v, i) => i === 0 || v > last4[i - 1])
      const totalRise = last4[last4.length - 1] - last4[0]
      const current = last4[last4.length - 1]
      if (isRising && totalRise >= 5 && current > 60) {
        const alreadyHigh = snapshot.alerts.some(
          (a) => a.type === 'HIGH_MEMORY' && a.message.startsWith(`Node ${nodeName}`)
        )
        if (!alreadyHigh) {
          snapshot.alerts.push({
            id: randomUUID(),
            type: 'MEMORY_TREND',
            severity: 'orange',
            message: `Node ${nodeName} memory rising fast: ${last4[0]}% → ${current}% over ${Math.round((samples.at(-1)!.timestamp - samples[samples.length - 4].timestamp) / 60000)}m`,
            detectedAt: now,
          })
        }
      }
    }

    const cpuSamples = samples.filter((s) => s.cpu_pct !== null).map((s) => s.cpu_pct as number)
    if (cpuSamples.length >= 3) {
      const last3 = cpuSamples.slice(-3)
      if (last3.every((v) => v > 70)) {
        const alreadyHigh = snapshot.alerts.some(
          (a) => a.type === 'HIGH_CPU' && a.message.startsWith(`Node ${nodeName}`)
        )
        if (!alreadyHigh) {
          snapshot.alerts.push({
            id: randomUUID(),
            type: 'CPU_TREND',
            severity: 'orange',
            message: `Node ${nodeName} CPU sustained above 70% for last ${last3.length} samples (${last3.join('%, ')}%)`,
            detectedAt: now,
          })
        }
      }
    }
  }
}

async function pollCluster(clusterId: string) {
  const state = clusterState.get(clusterId)!
  if (state.polling) return
  state.polling = true

  try {
    const clusterRow = db.prepare('SELECT * FROM clusters WHERE id = ?').get(clusterId) as ClusterRow | undefined
    if (!clusterRow) { clusterState.delete(clusterId); return }

    const keyRow = db.prepare('SELECT encrypted_key FROM ssh_keys WHERE id = ?').get(clusterRow.ssh_key_id) as KeyRow | undefined
    if (!keyRow) return

    const privateKey = decrypt(keyRow.encrypted_key, getAppSecret())

    const snapshot = await buildSnapshot(clusterId, state.nodeIps, clusterRow.ssh_user, privateKey)

    if (!snapshot.connectionError) {
      try { injectDiskAlerts(clusterId, snapshot) } catch (e) { console.error('[poller] injectDiskAlerts', e) }
      try { injectTrendAlerts(clusterId, snapshot) } catch (e) { console.error('[poller] injectTrendAlerts', e) }
    }

    // Collect disk when a metric write is due
    let diskMap: Map<string, number> | undefined
    if (!snapshot.connectionError && snapshot.nodes.length > 0) {
      const now = Date.now()
      const needsWrite = snapshot.nodes.some((n) => {
        const row = db.prepare(
          `SELECT MAX(timestamp) as ts FROM node_metrics WHERE cluster_id = ? AND node_name = ?`
        ).get(clusterId, n.name) as { ts: number | null }
        return now - (row?.ts ?? 0) >= METRIC_INTERVAL_MS
      })
      if (needsWrite) {
        diskMap = await collectDiskPercents(state.nodeIps, clusterRow.ssh_user, privateKey)
      }
    }

    let newlyFired: ClusterSnapshot['alerts'] = []
    try { newlyFired = reconcileIncidents(clusterId, snapshot) } catch (e) { console.error('[poller] reconcileIncidents', e) }
    try { writeMetrics(clusterId, snapshot, diskMap) } catch (e) { console.error('[poller] writeMetrics', e) }

    if (newlyFired.length > 0) {
      dispatchAlertNotifications(clusterId, newlyFired).catch((e) => console.error('[poller] notifications', e))
    }

    // Persist newly discovered node IPs
    if (!state.discoveryDone && !snapshot.connectionError && snapshot.nodes.length > 0) {
      state.discoveryDone = true
      const discovered = snapshot.nodes
        .map((n) => n.ip)
        .filter((ip): ip is string => !!ip && ip !== clusterRow.ip)
      if (discovered.length > 0) {
        state.nodeIps = [clusterRow.ip, ...discovered]
        try {
          db.prepare('UPDATE clusters SET node_ips = ? WHERE id = ?')
            .run(JSON.stringify(state.nodeIps), clusterId)
        } catch { /* non-fatal */ }
      }
    }
  } catch (e) {
    console.error(`[poller] cluster ${clusterId} poll error`, e)
  } finally {
    state.polling = false
  }
}

function loadClusterStates() {
  const rows = db.prepare('SELECT id, ip, node_ips FROM clusters').all() as Array<{
    id: string; ip: string; node_ips: string
  }>
  for (const row of rows) {
    if (!clusterState.has(row.id)) {
      let nodeIps: string[]
      try {
        const parsed: string[] = JSON.parse(row.node_ips || '[]')
        if (!parsed.includes(row.ip)) parsed.unshift(row.ip)
        nodeIps = parsed.length ? parsed : [row.ip]
      } catch { nodeIps = [row.ip] }
      clusterState.set(row.id, { nodeIps, discoveryDone: true, polling: false })
    }
  }
  // Remove state for deleted clusters
  for (const id of clusterState.keys()) {
    if (!rows.some((r) => r.id === id)) clusterState.delete(id)
  }
}

let started = false

export function startPoller() {
  if (started) return
  started = true

  console.log('[poller] background metric poller starting')

  const tick = async () => {
    try {
      loadClusterStates()
      await Promise.allSettled([...clusterState.keys()].map(pollCluster))
    } catch (e) {
      console.error('[poller] tick error', e)
    }
  }

  // First poll after a short delay to let the server fully boot
  setTimeout(() => {
    tick()
    setInterval(tick, POLL_INTERVAL_MS)
  }, 5000)
}
