import { NextRequest } from 'next/server'
import db from '@/lib/db'
import type { NodeMetricRow } from '@/types'

type MetricDbRow = {
  node_name: string
  timestamp: number
  memory_pct: number | null
  cpu_pct: number | null
  disk_pct: number | null
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params
  const MAX_WINDOW_MS = 24 * 60 * 60 * 1000
  const sinceParam = req.nextUrl.searchParams.get('since')
  const sinceMs = sinceParam ? parseInt(sinceParam, 10) : Date.now() - MAX_WINDOW_MS
  const since = Math.max(sinceMs, Date.now() - MAX_WINDOW_MS)

  const rows = db.prepare(
    `SELECT node_name, timestamp, memory_pct, cpu_pct, disk_pct
     FROM node_metrics
     WHERE cluster_id = ? AND timestamp >= ?
     ORDER BY node_name, timestamp ASC`
  ).all(clusterId, since) as MetricDbRow[]

  const byNode = new Map<string, NodeMetricRow[]>()
  for (const row of rows) {
    if (!byNode.has(row.node_name)) byNode.set(row.node_name, [])
    byNode.get(row.node_name)!.push({
      nodeName: row.node_name,
      timestamp: row.timestamp,
      memoryPct: row.memory_pct,
      cpuPct: row.cpu_pct,
      diskPct: row.disk_pct,
    })
  }

  const nodes = [...byNode.entries()].map(([name, points]) => ({ name, points }))
  return Response.json({ nodes })
}
