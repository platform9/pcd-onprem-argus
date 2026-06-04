import { NextRequest } from 'next/server'
import { randomUUID } from 'crypto'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { buildSnapshot } from '@/lib/health'
import { collectDiskPercents } from '@/lib/ssh'
import { deriveEntity } from '@/lib/alerts'
import { dispatchAlertNotifications } from '@/lib/notifications'
import type { ClusterSnapshot, AlertIncident, AlertType } from '@/types'

const POLL_INTERVAL_MS = 30_000
const METRIC_INTERVAL_MS = 2 * 60 * 1000   // 2 minutes
const METRIC_RETENTION_MS = 24 * 60 * 60 * 1000

function getAppSecret(): string {
  const secret = process.env.APP_SECRET
  if (!secret) throw new Error('APP_SECRET environment variable is required')
  return secret
}

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string; node_ips: string }
type KeyRow = { encrypted_key: string }
type OpenIncidentRow = { id: string; type: string; entity: string; fired_at: number }
type ResolvedIncidentRow = { id: string; type: string; entity: string; fired_at: number; resolved_at: number }

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params

  const cluster = db.prepare('SELECT * FROM clusters WHERE id = ?').get(clusterId) as ClusterRow | undefined
  if (!cluster) return new Response('Cluster not found', { status: 404 })

  const keyRow = db.prepare('SELECT encrypted_key FROM ssh_keys WHERE id = ?').get(cluster.ssh_key_id) as KeyRow | undefined
  if (!keyRow) return new Response('SSH key not found', { status: 404 })

  const privateKey = decrypt(keyRow.encrypted_key, getAppSecret())

  let nodeIps: string[] = (() => {
    try {
      const parsed: string[] = JSON.parse(cluster.node_ips || '[]')
      if (!parsed.includes(cluster.ip)) parsed.unshift(cluster.ip)
      return parsed.length ? parsed : [cluster.ip]
    } catch { return [cluster.ip] }
  })()

  const encoder = new TextEncoder()
  let interval: ReturnType<typeof setInterval> | undefined
  let polling = false
  let closed = false
  let discoveryDone = false

  const lastMetricWrite = new Map<string, number>()

  const reconcileIncidents = (() => {
    const insertIncident = db.prepare(
      `INSERT INTO alert_incidents (id, cluster_id, type, entity, fired_at, resolved_at) VALUES (?, ?, ?, ?, ?, NULL)`
    )
    const resolveIncident = db.prepare(
      `UPDATE alert_incidents SET resolved_at = ? WHERE id = ?`
    )
    const getOpen = db.prepare(
      `SELECT id, type, entity, fired_at FROM alert_incidents WHERE cluster_id = ? AND resolved_at IS NULL`
    )
    const getResolved = db.prepare(
      `SELECT id, type, entity, fired_at, resolved_at FROM alert_incidents WHERE cluster_id = ? AND resolved_at IS NOT NULL AND fired_at >= ? ORDER BY resolved_at DESC LIMIT 50`
    )
    const pruneOld = db.prepare(
      `DELETE FROM alert_incidents WHERE cluster_id = ? AND fired_at < ?`
    )

    return (snapshot: ClusterSnapshot): { history: AlertIncident[]; newlyFired: typeof snapshot.alerts } => {
      const now = Date.now()
      const open = getOpen.all(clusterId) as OpenIncidentRow[]

      // New alerts → open new incident
      const newlyFired: typeof snapshot.alerts = []
      for (const alert of snapshot.alerts) {
        const entity = deriveEntity(alert)
        const exists = open.some((r) => r.type === alert.type && r.entity === entity)
        if (!exists) {
          insertIncident.run(randomUUID(), clusterId, alert.type, entity, now)
          newlyFired.push(alert)
        }
      }

      // Cleared alerts → resolve open incidents
      for (const row of open) {
        const stillActive = snapshot.alerts.some(
          (a) => a.type === row.type && deriveEntity(a) === row.entity
        )
        if (!stillActive) resolveIncident.run(now, row.id)
      }

      // Re-query open to get fired_at for newly inserted incidents
      const currentOpen = getOpen.all(clusterId) as OpenIncidentRow[]
      for (const alert of snapshot.alerts) {
        const entity = deriveEntity(alert)
        const incident = currentOpen.find((r) => r.type === alert.type && r.entity === entity)
        if (incident) alert.firstSeenAt = incident.fired_at
      }

      if (Math.random() < 0.1) pruneOld.run(clusterId, now - METRIC_RETENTION_MS)

      const rows = getResolved.all(clusterId, now - METRIC_RETENTION_MS) as ResolvedIncidentRow[]
      return {
        history: rows.map((r) => ({
          id: r.id,
          type: r.type as AlertType,
          entity: r.entity,
          firedAt: r.fired_at,
          resolvedAt: r.resolved_at,
          durationMs: r.resolved_at - r.fired_at,
        })),
        newlyFired,
      }
    }
  })()

  const writeMetrics = (() => {
    const insertMetric = db.prepare(
      `INSERT INTO node_metrics (cluster_id, node_name, timestamp, memory_pct, cpu_pct, disk_pct) VALUES (?, ?, ?, ?, ?, ?)`
    )
    const deleteOld = db.prepare(
      `DELETE FROM node_metrics WHERE cluster_id = ? AND timestamp < ?`
    )
    return (snapshot: ClusterSnapshot, diskMap?: Map<string, number>) => {
      if (snapshot.connectionError || snapshot.nodes.length === 0) return
      const now = Date.now()
      for (const node of snapshot.nodes) {
        const lastWrite = lastMetricWrite.get(node.name) ?? 0
        if (now - lastWrite >= METRIC_INTERVAL_MS) {
          // Match disk by node name first, then by node IP as fallback
          const diskPct = diskMap?.get(node.ip ?? '') ?? null
          insertMetric.run(
            clusterId, node.name, now,
            node.memoryUsagePercent ?? null,
            node.cpuUsagePercent ?? null,
            diskPct
          )
          lastMetricWrite.set(node.name, now)
        }
      }
      if (Math.random() < 0.1) deleteOld.run(clusterId, now - METRIC_RETENTION_MS)
    }
  })()

  // Inject HIGH_DISK alerts from the most recent disk metric per node
  const injectDiskAlerts = (() => {
    const latestDisk = db.prepare(
      `SELECT node_name, disk_pct FROM node_metrics
       WHERE cluster_id = ? AND disk_pct IS NOT NULL
       ORDER BY timestamp DESC`
    )
    return (snapshot: ClusterSnapshot) => {
      const rows = latestDisk.all(clusterId) as Array<{ node_name: string; disk_pct: number }>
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
  })()

  // Inject MEMORY_TREND and CPU_TREND alerts from recent metric history
  const injectTrendAlerts = (() => {
    const recentMetrics = db.prepare(
      `SELECT node_name, memory_pct, cpu_pct, timestamp FROM node_metrics
       WHERE cluster_id = ? AND timestamp >= ?
       ORDER BY node_name ASC, timestamp ASC`
    )
    return (snapshot: ClusterSnapshot) => {
      const windowMs = 12 * 60 * 1000  // look at last 12 min (up to 6 samples at 2-min cadence)
      const rows = recentMetrics.all(clusterId, Date.now() - windowMs) as Array<{
        node_name: string; memory_pct: number | null; cpu_pct: number | null; timestamp: number
      }>

      // Group by node
      const byNode = new Map<string, typeof rows>()
      for (const r of rows) {
        if (!byNode.has(r.node_name)) byNode.set(r.node_name, [])
        byNode.get(r.node_name)!.push(r)
      }

      const now = Date.now()
      for (const [nodeName, samples] of byNode) {
        // Memory trend: need ≥4 samples, all increasing, current >60%, total rise >5%
        const memSamples = samples.filter((s) => s.memory_pct !== null).map((s) => s.memory_pct as number)
        if (memSamples.length >= 4) {
          const last4 = memSamples.slice(-4)
          const isRising = last4.every((v, i) => i === 0 || v > last4[i - 1])
          const totalRise = last4[last4.length - 1] - last4[0]
          const current = last4[last4.length - 1]
          if (isRising && totalRise >= 5 && current > 60) {
            const alreadyHigh = snapshot.alerts.some(
              (a) => (a.type === 'HIGH_MEMORY') && a.message.startsWith(`Node ${nodeName}`)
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

        // CPU trend: ≥3 samples all >70% (sustained high CPU)
        const cpuSamples = samples.filter((s) => s.cpu_pct !== null).map((s) => s.cpu_pct as number)
        if (cpuSamples.length >= 3) {
          const last3 = cpuSamples.slice(-3)
          const allHigh = last3.every((v) => v > 70)
          if (allHigh) {
            const alreadyHigh = snapshot.alerts.some(
              (a) => (a.type === 'HIGH_CPU') && a.message.startsWith(`Node ${nodeName}`)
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
  })()

  const stream = new ReadableStream({
    async start(controller) {
      const send = (snapshot: ClusterSnapshot) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(snapshot)}\n\n`))
        } catch { /* controller closed */ }
      }

      const poll = async () => {
        if (polling || closed) return
        polling = true
        try {
          const snapshot = await buildSnapshot(clusterId, nodeIps, cluster.ssh_user, privateKey)

          // Collect disk only when a metric write is due (avoid SSH on every 30s poll).
          // Skip disk on first successful poll — seed lastMetricWrite so the first
          // metric write (with disk) happens after METRIC_INTERVAL_MS, not immediately.
          let diskMap: Map<string, number> | undefined
          if (!snapshot.connectionError && snapshot.nodes.length > 0) {
            const now = Date.now()
            let anyUnseen = false
            for (const n of snapshot.nodes) {
              if (!lastMetricWrite.has(n.name)) {
                lastMetricWrite.set(n.name, now)
                anyUnseen = true
              }
            }
            if (!anyUnseen) {
              const needsWrite = snapshot.nodes.some(
                (n) => (now - (lastMetricWrite.get(n.name) ?? 0)) >= METRIC_INTERVAL_MS
              )
              if (needsWrite) {
                diskMap = await collectDiskPercents(nodeIps, cluster.ssh_user, privateKey)
              }
            }
          }

          // Inject DB-derived alerts before reconcileIncidents so they are tracked as incidents
          if (!snapshot.connectionError) {
            try { injectDiskAlerts(snapshot) } catch (e) { console.error('[stream] injectDiskAlerts failed', e) }
            try { injectTrendAlerts(snapshot) } catch (e) { console.error('[stream] injectTrendAlerts failed', e) }
          }

          let newlyFired: ClusterSnapshot['alerts'] = []
          try {
            const result = reconcileIncidents(snapshot)
            snapshot.alertHistory = result.history
            newlyFired = result.newlyFired
          } catch (e) {
            console.error('[stream] reconcileIncidents failed', e)
            snapshot.alertHistory = []
          }
          send(snapshot)
          if (newlyFired.length > 0) {
            dispatchAlertNotifications(cluster.id, newlyFired).catch((e) =>
              console.error('[stream] notification dispatch failed', e)
            )
          }
          try { writeMetrics(snapshot, diskMap) } catch (e) {
            console.error('[stream] writeMetrics failed', e)
          }

          if (!discoveryDone && !snapshot.connectionError && snapshot.nodes.length > 0) {
            discoveryDone = true
            const discovered = snapshot.nodes
              .map((n) => n.ip)
              .filter((ip): ip is string => !!ip && ip !== cluster.ip)
            if (discovered.length > 0) {
              const allIps = [cluster.ip, ...discovered]
              nodeIps = allIps
              try {
                db.prepare('UPDATE clusters SET node_ips = ? WHERE id = ?')
                  .run(JSON.stringify(allIps), clusterId)
              } catch { /* non-fatal */ }
            }
          }
        } finally {
          polling = false
        }
      }

      await poll()
      if (!closed) interval = setInterval(poll, POLL_INTERVAL_MS)
    },
    cancel() {
      closed = true
      clearInterval(interval)
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}
