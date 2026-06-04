# PCD Copilot Feature Enhancements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add five features to the PCD Cluster Copilot: Vault token expiry alerting, support bundle trigger, pod-specific Kubernetes events panel, historical resource graphs (1 day / 5-min granularity), and namespace quick-filter on the pod table.

**Architecture:** All five features follow the existing Next.js App Router pattern — server-side API routes in `app/api/`, React client components in `components/`, shared types in `types/index.ts`. Historical metrics are stored in the existing SQLite database (`lib/db.ts`) and written from the SSE stream route after each poll. There is no git repo in this project — skip commit steps.

**Tech Stack:** Next.js App Router, TypeScript, better-sqlite3, node-ssh, Tailwind CSS, shadcn/ui (Badge, Dialog, Card already installed)

---

## File Map

**Modified files:**
- `types/index.ts` — Add `VAULT_TOKEN_ISSUE` to AlertType; add `KubeEvent` and `NodeMetricRow` types
- `lib/alerts.ts` — Add vault/vouch CLBO detection rule
- `lib/db.ts` — Add `node_metrics` table migration
- `app/api/stream/[clusterId]/route.ts` — Write node metrics to DB every 5 min after each successful poll
- `components/pod-table.tsx` — Add namespace filter row; make pod name clickable to open events modal
- `components/health-dashboard.tsx` — Add SupportBundleButton and ResourceHistoryChart cards

**New files:**
- `app/api/metrics/[clusterId]/route.ts` — Returns last 24h node metrics from SQLite
- `app/api/events/[clusterId]/route.ts` — Runs kubectl get events for a specific pod
- `app/api/support-bundle/[clusterId]/route.ts` — SSHes into cluster, runs gen-support-bundle with KUBECONFIG set
- `components/resource-history-chart.tsx` — SVG sparkline chart for node memory over time
- `components/pod-events-modal.tsx` — Dialog showing kubectl events for a clicked pod
- `components/support-bundle-button.tsx` — Button that triggers support bundle generation

---

## Task 1: Extend types

**Files:**
- Modify: `types/index.ts`

- [ ] **Step 1: Add new types to `types/index.ts`**

Replace the `AlertType` line and add two new types at the bottom of the file:

```typescript
export type AlertType = 'CLBO' | 'NODE_NOT_READY' | 'HIGH_MEMORY' | 'REGION_NOT_READY' | 'POD_NOT_READY' | 'VAULT_TOKEN_ISSUE'

export type KubeEvent = {
  type: string        // "Normal" | "Warning"
  reason: string
  message: string
  count: number
  lastTimestamp: string
}

export type NodeMetricRow = {
  nodeName: string
  timestamp: number
  memoryPct: number | null
}
```

The full updated file:

```typescript
export type SSHKey = {
  id: string
  name: string
  createdAt: number
}

export type Cluster = {
  id: string
  name: string
  ip: string
  sshUser: string
  sshKeyId: string
  createdAt: number
}

export type NodeStatus = {
  name: string
  ip?: string
  ready: boolean
  roles: string[]
  memoryUsagePercent?: number
  cpuUsageCores?: number
}

export type PodStatus = {
  name: string
  namespace: string
  ready: string   // "2/3" format
  status: string  // Running | CrashLoopBackOff | Error | Pending | etc.
  restarts: number
  age: string
}

export type AlertType = 'CLBO' | 'NODE_NOT_READY' | 'HIGH_MEMORY' | 'REGION_NOT_READY' | 'POD_NOT_READY' | 'VAULT_TOKEN_ISSUE'

export type Alert = {
  id: string
  type: AlertType
  severity: 'red' | 'orange'
  message: string
  detectedAt: number
}

export type ClusterSnapshot = {
  clusterId: string
  timestamp: number
  nodes: NodeStatus[]
  pods: PodStatus[]
  alerts: Alert[]
  airctlStatus: string
  activeNode?: string
  usingFallback?: boolean
  connectionError?: string
}

export type HealthBadge = 'Healthy' | 'Degraded' | 'Critical' | 'Unknown'

export type ClusterWithHealth = Cluster & {
  badge: HealthBadge
  lastChecked?: number
}

export type KubeEvent = {
  type: string
  reason: string
  message: string
  count: number
  lastTimestamp: string
}

export type NodeMetricRow = {
  nodeName: string
  timestamp: number
  memoryPct: number | null
}
```

- [ ] **Step 2: Verify the app still builds**

Run: `cd /Users/dsahu/pcd-copilot && npx tsc --noEmit 2>&1 | head -20`
Expected: No errors referencing `types/index.ts`

---

## Task 2: Vault token expiry alert

**Files:**
- Modify: `lib/alerts.ts`

Context: PCD-7454 documents that the Vault admin_token expires and crashes vouch pods. We detect this by checking if any pod with "vouch" in the name is in CrashLoopBackOff — this is a more specific signal than the generic CLBO alert, and includes a remediation hint.

The existing CLBO rule already emits an alert for vouch CLBO, but with a generic message. We add a dedicated rule BEFORE the generic CLBO loop that matches vouch pods specifically and emits a `VAULT_TOKEN_ISSUE` alert with a more actionable message. Then we skip vouch pods in the generic loop.

- [ ] **Step 1: Update `lib/alerts.ts`**

Full replacement:

```typescript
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
    if (vouchPodNames.has(pod.name)) continue  // already handled above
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
```

- [ ] **Step 2: Run existing tests to confirm nothing broke**

Run: `cd /Users/dsahu/pcd-copilot && npx vitest run lib/__tests__/alerts.test.ts 2>&1`
Expected: All tests pass (or no test file for alerts — check first with `ls lib/__tests__/`)

---

## Task 3: Namespace quick-filter on PodTable (C5)

**Files:**
- Modify: `components/pod-table.tsx`

Add a namespace selector above the existing status-filter tabs. Both filters compose (namespace AND status). Resetting either filter also resets expanded state.

- [ ] **Step 1: Replace `components/pod-table.tsx`**

```typescript
'use client'
import { useState } from 'react'
import type { PodStatus } from '@/types'

const STATUS_COLORS: Record<string, string> = {
  Running: 'bg-green-100 text-green-800',
  CrashLoopBackOff: 'bg-red-100 text-red-800',
  Error: 'bg-red-100 text-red-800',
  OOMKilled: 'bg-red-100 text-red-800',
  Pending: 'bg-yellow-100 text-yellow-800',
  Completed: 'bg-gray-100 text-gray-600',
  Succeeded: 'bg-gray-100 text-gray-600',
}

const HEALTHY = new Set(['Running', 'Completed', 'Succeeded'])
const DEFAULT_VISIBLE = 5

function getStates(pods: PodStatus[]): string[] {
  const counts = new Map<string, number>()
  for (const p of pods) counts.set(p.status, (counts.get(p.status) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([s]) => s)
}

function getNamespaces(pods: PodStatus[]): string[] {
  return [...new Set(pods.map((p) => p.namespace))].sort()
}

type PodTableProps = {
  pods: PodStatus[]
  onPodClick?: (pod: PodStatus) => void
}

export function PodTable({ pods, onPodClick }: PodTableProps) {
  const [nsFilter, setNsFilter] = useState<string>('all')
  const [filter, setFilter] = useState<string>('all')
  const [expanded, setExpanded] = useState(false)

  const namespaces = getNamespaces(pods)
  const nsFiltered = nsFilter === 'all' ? pods : pods.filter((p) => p.namespace === nsFilter)

  const states = getStates(nsFiltered)
  const unhealthyCount = nsFiltered.filter((p) => !HEALTHY.has(p.status)).length

  const filtered = filter === 'all' ? nsFiltered : nsFiltered.filter((p) => p.status === filter)
  const visible = expanded ? filtered : filtered.slice(0, DEFAULT_VISIBLE)
  const hiddenCount = filtered.length - DEFAULT_VISIBLE

  const changeNs = (ns: string) => { setNsFilter(ns); setFilter('all'); setExpanded(false) }
  const changeStatus = (s: string) => { setFilter(s); setExpanded(false) }

  return (
    <div className="space-y-2">
      {/* Namespace filter */}
      {namespaces.length > 1 && (
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground shrink-0">NS:</span>
          <select
            value={nsFilter}
            onChange={(e) => changeNs(e.target.value)}
            className="text-xs border rounded px-1.5 py-0.5 bg-background text-foreground max-w-[180px] truncate"
          >
            <option value="all">All namespaces ({pods.length})</option>
            {namespaces.map((ns) => (
              <option key={ns} value={ns}>
                {ns} ({pods.filter((p) => p.namespace === ns).length})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Status filter tabs */}
      <div className="flex flex-wrap gap-1">
        <button
          onClick={() => changeStatus('all')}
          className={`px-2 py-0.5 rounded text-xs font-medium border transition-colors ${
            filter === 'all' ? 'bg-foreground text-background border-foreground' : 'border-border text-muted-foreground hover:text-foreground'
          }`}
        >
          All ({nsFiltered.length})
        </button>
        {states.map((s) => {
          const count = nsFiltered.filter((p) => p.status === s).length
          const isUnhealthy = !HEALTHY.has(s)
          return (
            <button
              key={s}
              onClick={() => changeStatus(s)}
              className={`px-2 py-0.5 rounded text-xs font-medium border transition-colors ${
                filter === s
                  ? 'bg-foreground text-background border-foreground'
                  : isUnhealthy
                  ? 'border-red-300 text-red-700 hover:bg-red-50'
                  : 'border-border text-muted-foreground hover:text-foreground'
              }`}
            >
              {s} ({count})
            </button>
          )
        })}
      </div>

      {unhealthyCount > 0 && filter === 'all' && (
        <p className="text-xs text-red-600 font-medium">{unhealthyCount} unhealthy pod{unhealthyCount !== 1 ? 's' : ''}</p>
      )}

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-muted-foreground border-b">
              <th className="text-left py-1 pr-2">Pod</th>
              <th className="text-left py-1 pr-2">Namespace</th>
              <th className="text-left py-1 pr-2">Status</th>
              <th className="text-left py-1 pr-2">Ready</th>
              <th className="text-left py-1">Restarts</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((pod) => (
              <tr key={`${pod.namespace}/${pod.name}`} className="border-b hover:bg-muted/50">
                <td className="py-1 pr-2 font-mono max-w-xs truncate">
                  {onPodClick ? (
                    <button
                      onClick={() => onPodClick(pod)}
                      className="hover:underline text-left truncate max-w-[200px] block text-primary"
                      title={`Click to view events for ${pod.name}`}
                    >
                      {pod.name}
                    </button>
                  ) : (
                    pod.name
                  )}
                </td>
                <td className="py-1 pr-2 text-muted-foreground">{pod.namespace}</td>
                <td className="py-1 pr-2">
                  <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${STATUS_COLORS[pod.status] ?? 'bg-gray-100 text-gray-700'}`}>
                    {pod.status}
                  </span>
                </td>
                <td className="py-1 pr-2">{pod.ready}</td>
                <td className="py-1">{pod.restarts > 0 ? <span className="text-red-600 font-medium">{pod.restarts}</span> : pod.restarts}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Expand/collapse */}
      {filtered.length > DEFAULT_VISIBLE && (
        <button
          onClick={() => setExpanded((v) => !v)}
          className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
        >
          {expanded ? 'Show less' : `Show ${hiddenCount} more`}
        </button>
      )}

      {filtered.length === 0 && (
        <p className="text-xs text-muted-foreground py-2">No pods match this filter.</p>
      )}
    </div>
  )
}
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `cd /Users/dsahu/pcd-copilot && npx tsc --noEmit 2>&1 | grep pod-table`
Expected: No errors

---

## Task 4: Historical metrics — DB table and stream-side writes (C4 backend)

**Files:**
- Modify: `lib/db.ts`
- Modify: `app/api/stream/[clusterId]/route.ts`

Add a `node_metrics` table. After each successful health poll, write one row per node every 5 minutes. Clean up rows older than 24 hours.

- [ ] **Step 1: Add migration to `lib/db.ts`**

Add two lines after the existing `ALTER TABLE clusters` migration:

```typescript
  try { _db.exec(`ALTER TABLE clusters ADD COLUMN node_ips TEXT DEFAULT '[]'`) } catch { /* already exists */ }
  _db.exec(`
    CREATE TABLE IF NOT EXISTS node_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cluster_id TEXT NOT NULL,
      node_name TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      memory_pct INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_node_metrics_cluster_ts
      ON node_metrics(cluster_id, timestamp);
  `)
```

Full updated `lib/db.ts`:

```typescript
import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'

let _db: Database.Database | null = null

function getDb(): Database.Database {
  if (_db) return _db
  const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data')
  fs.mkdirSync(DATA_DIR, { recursive: true })
  _db = new Database(path.join(DATA_DIR, 'copilot.db'))
  _db.pragma('journal_mode = WAL')
  _db.pragma('foreign_keys = ON')
  _db.exec(`
    CREATE TABLE IF NOT EXISTS ssh_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      encrypted_key TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS clusters (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      ip TEXT NOT NULL,
      ssh_user TEXT NOT NULL DEFAULT 'ubuntu',
      ssh_key_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `)
  try { _db.exec(`ALTER TABLE clusters ADD COLUMN node_ips TEXT DEFAULT '[]'`) } catch { /* already exists */ }
  _db.exec(`
    CREATE TABLE IF NOT EXISTS node_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cluster_id TEXT NOT NULL,
      node_name TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      memory_pct INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_node_metrics_cluster_ts
      ON node_metrics(cluster_id, timestamp);
  `)
  return _db
}

const db = new Proxy({} as Database.Database, {
  get(_, prop) {
    return Reflect.get(getDb(), prop as string)
  },
})

export default db
```

- [ ] **Step 2: Update `app/api/stream/[clusterId]/route.ts` to write metrics**

Add metric writing logic inside the `poll` function, after `send(snapshot)`. The key constraint: only write once per 5 minutes per node, tracked via an in-memory Map (resets on server restart — acceptable).

Full updated `app/api/stream/[clusterId]/route.ts`:

```typescript
import { NextRequest } from 'next/server'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { buildSnapshot } from '@/lib/health'
import type { ClusterSnapshot } from '@/types'

const POLL_INTERVAL_MS = 30_000
const METRIC_INTERVAL_MS = 5 * 60 * 1000  // 5 minutes
const METRIC_RETENTION_MS = 24 * 60 * 60 * 1000  // 24 hours

function getAppSecret(): string {
  const secret = process.env.APP_SECRET
  if (!secret) throw new Error('APP_SECRET environment variable is required')
  return secret
}

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string; node_ips: string }
type KeyRow = { encrypted_key: string }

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

  // Track last metric write timestamp per node name (in-memory, resets on restart)
  const lastMetricWrite = new Map<string, number>()

  const stream = new ReadableStream({
    async start(controller) {
      const send = (snapshot: ClusterSnapshot) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(snapshot)}\n\n`))
        } catch { /* controller closed */ }
      }

      const writeMetrics = (snapshot: ClusterSnapshot) => {
        if (snapshot.connectionError || snapshot.nodes.length === 0) return
        const now = Date.now()
        const insertMetric = db.prepare(
          `INSERT INTO node_metrics (cluster_id, node_name, timestamp, memory_pct) VALUES (?, ?, ?, ?)`
        )
        for (const node of snapshot.nodes) {
          const lastWrite = lastMetricWrite.get(node.name) ?? 0
          if (now - lastWrite >= METRIC_INTERVAL_MS) {
            insertMetric.run(clusterId, node.name, now, node.memoryUsagePercent ?? null)
            lastMetricWrite.set(node.name, now)
          }
        }
        // Prune old data (10% chance per poll to avoid running every 30s)
        if (Math.random() < 0.1) {
          db.prepare(`DELETE FROM node_metrics WHERE cluster_id = ? AND timestamp < ?`)
            .run(clusterId, now - METRIC_RETENTION_MS)
        }
      }

      const poll = async () => {
        if (polling || closed) return
        polling = true
        try {
          const snapshot = await buildSnapshot(clusterId, nodeIps, cluster.ssh_user, privateKey)
          send(snapshot)
          writeMetrics(snapshot)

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
```

- [ ] **Step 3: Verify TypeScript compiles**

Run: `cd /Users/dsahu/pcd-copilot && npx tsc --noEmit 2>&1 | grep stream`
Expected: No errors

---

## Task 5: Metrics API route + ResourceHistoryChart component (C4 frontend)

**Files:**
- Create: `app/api/metrics/[clusterId]/route.ts`
- Create: `components/resource-history-chart.tsx`
- Modify: `components/health-dashboard.tsx`

The API returns the last 24h of metrics grouped by node. The chart draws one SVG sparkline per node using the memory_pct values. No external chart library is added — pure SVG.

- [ ] **Step 1: Create `app/api/metrics/[clusterId]/route.ts`**

```typescript
import { NextRequest } from 'next/server'
import db from '@/lib/db'
import type { NodeMetricRow } from '@/types'

type MetricDbRow = { node_name: string; timestamp: number; memory_pct: number | null }

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params
  const since = Date.now() - 24 * 60 * 60 * 1000

  const rows = db.prepare(
    `SELECT node_name, timestamp, memory_pct
     FROM node_metrics
     WHERE cluster_id = ? AND timestamp >= ?
     ORDER BY node_name, timestamp ASC`
  ).all(clusterId, since) as MetricDbRow[]

  // Group by node
  const byNode = new Map<string, NodeMetricRow[]>()
  for (const row of rows) {
    if (!byNode.has(row.node_name)) byNode.set(row.node_name, [])
    byNode.get(row.node_name)!.push({
      nodeName: row.node_name,
      timestamp: row.timestamp,
      memoryPct: row.memory_pct,
    })
  }

  const nodes = [...byNode.entries()].map(([name, points]) => ({ name, points }))
  return Response.json({ nodes })
}
```

- [ ] **Step 2: Create `components/resource-history-chart.tsx`**

```typescript
'use client'
import { useEffect, useState } from 'react'
import type { NodeMetricRow } from '@/types'

type NodeSeries = { name: string; points: NodeMetricRow[] }

const NODE_COLORS = ['#3b82f6', '#22c55e', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4']

function Sparkline({
  points,
  color,
  width = 200,
  height = 32,
}: {
  points: NodeMetricRow[]
  color: string
  width?: number
  height?: number
}) {
  const valid = points.filter((p) => p.memoryPct !== null)
  if (valid.length < 2) {
    return <span className="text-xs text-muted-foreground">Insufficient data</span>
  }

  const minTs = valid[0].timestamp
  const maxTs = valid[valid.length - 1].timestamp
  const tsRange = maxTs - minTs || 1

  const toX = (ts: number) => ((ts - minTs) / tsRange) * width
  const toY = (pct: number) => height - (pct / 100) * height

  const pts = valid
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(p.timestamp).toFixed(1)},${toY(p.memoryPct!).toFixed(1)}`)
    .join(' ')

  const lastPct = valid[valid.length - 1].memoryPct!
  const dotColor = lastPct > 80 ? '#ef4444' : lastPct > 60 ? '#f59e0b' : color

  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
      {/* Reference lines at 60% and 80% */}
      <line x1="0" y1={toY(80)} x2={width} y2={toY(80)} stroke="#fca5a5" strokeWidth="0.5" strokeDasharray="2,2" />
      <line x1="0" y1={toY(60)} x2={width} y2={toY(60)} stroke="#fde68a" strokeWidth="0.5" strokeDasharray="2,2" />
      <path d={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" />
      {/* Dot at latest value */}
      <circle cx={toX(valid[valid.length - 1].timestamp)} cy={toY(lastPct)} r="2.5" fill={dotColor} />
    </svg>
  )
}

export function ResourceHistoryChart({ clusterId }: { clusterId: string }) {
  const [series, setSeries] = useState<NodeSeries[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    setLoading(true)
    fetch(`/api/metrics/${clusterId}`)
      .then((r) => r.json())
      .then((data: { nodes: NodeSeries[] }) => {
        setSeries(data.nodes)
        setLoading(false)
      })
      .catch(() => {
        setError('Failed to load metrics')
        setLoading(false)
      })
  }, [clusterId])

  if (loading) return <p className="text-xs text-muted-foreground">Loading history...</p>
  if (error) return <p className="text-xs text-red-500">{error}</p>
  if (series.length === 0) {
    return <p className="text-xs text-muted-foreground">No history yet — data accumulates every 5 min.</p>
  }

  return (
    <div className="space-y-3">
      {series.map((s, i) => {
        const color = NODE_COLORS[i % NODE_COLORS.length]
        const valid = s.points.filter((p) => p.memoryPct !== null)
        const lastPct = valid.length > 0 ? valid[valid.length - 1].memoryPct! : null
        return (
          <div key={s.name}>
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-1.5">
                <span className="inline-block w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                <span className="text-xs font-mono truncate max-w-[160px]">{s.name}</span>
              </div>
              {lastPct !== null && (
                <span
                  className={`text-xs font-medium ${
                    lastPct > 80 ? 'text-red-600' : lastPct > 60 ? 'text-yellow-600' : 'text-green-600'
                  }`}
                >
                  {lastPct}%
                </span>
              )}
            </div>
            <Sparkline points={s.points} color={color} />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
              <span>24h ago</span>
              <span>now</span>
            </div>
          </div>
        )
      })}
      <div className="flex gap-3 text-[10px] text-muted-foreground">
        <span className="flex items-center gap-1"><span className="inline-block w-4 border-t border-dashed border-yellow-300" />60% warn</span>
        <span className="flex items-center gap-1"><span className="inline-block w-4 border-t border-dashed border-red-300" />80% critical</span>
      </div>
    </div>
  )
}
```

- [ ] **Step 3: Add ResourceHistoryChart to `components/health-dashboard.tsx`**

Import the new component and add a new Card after the existing Resource Usage card. The chart takes `clusterId` from the snapshot.

Full updated `components/health-dashboard.tsx`:

```typescript
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { AlertPanel } from './alert-panel'
import { PodTable } from './pod-table'
import { ResourceBars } from './resource-bars'
import { AirctlStatusPanel } from './airctl-status-panel'
import { ResourceHistoryChart } from './resource-history-chart'
import type { ClusterSnapshot, HealthBadge } from '@/types'

const BADGE_VARIANTS: Record<HealthBadge, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  Healthy: 'default',
  Degraded: 'secondary',
  Critical: 'destructive',
  Unknown: 'outline',
}

type Props = { snapshot: ClusterSnapshot; badge: HealthBadge; connected: boolean }

export function HealthDashboard({ snapshot, badge, connected }: Props) {
  const readyNodes = snapshot.nodes.filter((n) => n.ready).length

  return (
    <div className="space-y-4 overflow-y-auto h-full pr-1">
      <div className="flex items-center gap-3 flex-wrap">
        <Badge variant={BADGE_VARIANTS[badge]} className="text-sm px-3 py-1">{badge}</Badge>
        <span className="text-xs text-muted-foreground">
          {connected ? `Updated ${new Date(snapshot.timestamp).toLocaleTimeString()}` : 'Reconnecting...'}
        </span>
        {snapshot.usingFallback && snapshot.activeNode && (
          <span className="text-xs bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded-full font-medium">
            Primary node down — via {snapshot.activeNode}
          </span>
        )}
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Nodes ({readyNodes}/{snapshot.nodes.length} Ready)</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-1">
            {snapshot.nodes.map((n) => (
              <div key={n.name} className="flex justify-between text-xs">
                <span className="font-mono">{n.name}</span>
                <Badge variant={n.ready ? 'default' : 'destructive'} className="text-xs">
                  {n.ready ? 'Ready' : 'Not Ready'}
                </Badge>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Active Alerts ({snapshot.alerts.length})</CardTitle></CardHeader>
        <CardContent><AlertPanel alerts={snapshot.alerts} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Resource Usage (current)</CardTitle></CardHeader>
        <CardContent><ResourceBars nodes={snapshot.nodes} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Memory History (24h)</CardTitle></CardHeader>
        <CardContent><ResourceHistoryChart clusterId={snapshot.clusterId} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Pod Health</CardTitle></CardHeader>
        <CardContent><PodTable pods={snapshot.pods} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">PCD Status</CardTitle></CardHeader>
        <CardContent><AirctlStatusPanel status={snapshot.airctlStatus} usingFallback={snapshot.usingFallback} /></CardContent>
      </Card>
    </div>
  )
}
```

- [ ] **Step 4: Verify TypeScript compiles**

Run: `cd /Users/dsahu/pcd-copilot && npx tsc --noEmit 2>&1 | grep -E "metrics|history|resource"`
Expected: No errors

---

## Task 6: Pod events API + modal + wire into PodTable (C2)

**Files:**
- Create: `app/api/events/[clusterId]/route.ts`
- Create: `components/pod-events-modal.tsx`
- Modify: `components/health-dashboard.tsx` (pass `onPodClick` prop to PodTable)

Clicking a pod name in PodTable opens a Dialog. The Dialog fetches events from the API and renders them in a table. Pod name and namespace are validated with a regex before being used in the kubectl command.

- [ ] **Step 1: Create `app/api/events/[clusterId]/route.ts`**

```typescript
import { NextRequest } from 'next/server'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { runSingleCommand } from '@/lib/ssh'
import type { KubeEvent } from '@/types'

function getAppSecret(): string {
  const secret = process.env.APP_SECRET
  if (!secret) throw new Error('APP_SECRET environment variable is required')
  return secret
}

// Validates a k8s resource name: alphanumeric, hyphens, dots — no shell metacharacters
const K8S_NAME_RE = /^[a-z0-9][a-z0-9\-\.]{0,252}$/i

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string; node_ips: string }
type KeyRow = { encrypted_key: string }

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params
  const pod = req.nextUrl.searchParams.get('pod') ?? ''
  const namespace = req.nextUrl.searchParams.get('namespace') ?? ''

  if (!K8S_NAME_RE.test(pod) || !K8S_NAME_RE.test(namespace)) {
    return Response.json({ error: 'Invalid pod or namespace name' }, { status: 400 })
  }

  const cluster = db.prepare('SELECT * FROM clusters WHERE id = ?').get(clusterId) as ClusterRow | undefined
  if (!cluster) return Response.json({ error: 'Cluster not found' }, { status: 404 })

  const keyRow = db.prepare('SELECT encrypted_key FROM ssh_keys WHERE id = ?').get(cluster.ssh_key_id) as KeyRow | undefined
  if (!keyRow) return Response.json({ error: 'SSH key not found' }, { status: 404 })

  const privateKey = decrypt(keyRow.encrypted_key, getAppSecret())

  const nodeIps: string[] = (() => {
    try {
      const parsed: string[] = JSON.parse(cluster.node_ips || '[]')
      if (!parsed.includes(cluster.ip)) parsed.unshift(cluster.ip)
      return parsed.length ? parsed : [cluster.ip]
    } catch { return [cluster.ip] }
  })()

  const command = `sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml get events -n ${namespace} --field-selector=involvedObject.name=${pod} --sort-by=.lastTimestamp -o json 2>&1`

  let output = ''
  for (const ip of nodeIps) {
    try {
      const result = await runSingleCommand(ip, cluster.ssh_user, privateKey, command)
      output = result.stdout || result.stderr || ''
      break
    } catch { /* try next */ }
  }

  if (!output) {
    return Response.json({ error: 'Could not connect to any cluster node' }, { status: 503 })
  }

  try {
    const data = JSON.parse(output)
    const events: KubeEvent[] = (data.items ?? []).map((ev: any) => ({
      type: ev.type ?? 'Unknown',
      reason: ev.reason ?? '',
      message: ev.message ?? '',
      count: ev.count ?? 1,
      lastTimestamp: ev.lastTimestamp ?? ev.eventTime ?? '',
    }))
    return Response.json({ events })
  } catch {
    // kubectl returned non-JSON (error message)
    return Response.json({ error: output.slice(0, 200) }, { status: 500 })
  }
}
```

- [ ] **Step 2: Create `components/pod-events-modal.tsx`**

```typescript
'use client'
import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { KubeEvent, PodStatus } from '@/types'

type Props = {
  clusterId: string
  pod: PodStatus | null
  onClose: () => void
}

export function PodEventsModal({ clusterId, pod, onClose }: Props) {
  const [events, setEvents] = useState<KubeEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!pod) { setEvents([]); setError(''); return }
    setLoading(true)
    setError('')
    fetch(`/api/events/${clusterId}?pod=${encodeURIComponent(pod.name)}&namespace=${encodeURIComponent(pod.namespace)}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) { setError(data.error); return }
        setEvents(data.events ?? [])
      })
      .catch(() => setError('Network error'))
      .finally(() => setLoading(false))
  }, [clusterId, pod])

  return (
    <Dialog open={pod !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-sm font-mono break-all">
            Events: {pod?.name}
            <span className="text-muted-foreground font-normal ml-1">({pod?.namespace})</span>
          </DialogTitle>
        </DialogHeader>

        {loading && <p className="text-sm text-muted-foreground py-4">Fetching events...</p>}
        {error && <p className="text-sm text-red-600 py-4">{error}</p>}

        {!loading && !error && events.length === 0 && (
          <p className="text-sm text-muted-foreground py-4">No events found for this pod.</p>
        )}

        {!loading && events.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-muted-foreground border-b">
                  <th className="text-left py-1 pr-3">Type</th>
                  <th className="text-left py-1 pr-3">Reason</th>
                  <th className="text-left py-1 pr-3">Count</th>
                  <th className="text-left py-1 pr-3">Last Seen</th>
                  <th className="text-left py-1">Message</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev, i) => (
                  <tr key={i} className="border-b hover:bg-muted/30">
                    <td className="py-1.5 pr-3">
                      <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${
                        ev.type === 'Warning' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-700'
                      }`}>
                        {ev.type}
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 font-medium">{ev.reason}</td>
                    <td className="py-1.5 pr-3">{ev.count}</td>
                    <td className="py-1.5 pr-3 text-muted-foreground whitespace-nowrap">
                      {ev.lastTimestamp ? new Date(ev.lastTimestamp).toLocaleTimeString() : '—'}
                    </td>
                    <td className="py-1.5 text-muted-foreground max-w-xs">{ev.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
```

- [ ] **Step 3: Wire modal into `components/health-dashboard.tsx`**

Add `useState` for the selected pod, import `PodEventsModal`, pass `onPodClick` to `PodTable`, and render the modal. Replace the existing `health-dashboard.tsx` with this (building on the Task 5 version):

```typescript
'use client'
import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { AlertPanel } from './alert-panel'
import { PodTable } from './pod-table'
import { ResourceBars } from './resource-bars'
import { AirctlStatusPanel } from './airctl-status-panel'
import { ResourceHistoryChart } from './resource-history-chart'
import { PodEventsModal } from './pod-events-modal'
import type { ClusterSnapshot, HealthBadge, PodStatus } from '@/types'

const BADGE_VARIANTS: Record<HealthBadge, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  Healthy: 'default',
  Degraded: 'secondary',
  Critical: 'destructive',
  Unknown: 'outline',
}

type Props = { snapshot: ClusterSnapshot; badge: HealthBadge; connected: boolean }

export function HealthDashboard({ snapshot, badge, connected }: Props) {
  const readyNodes = snapshot.nodes.filter((n) => n.ready).length
  const [selectedPod, setSelectedPod] = useState<PodStatus | null>(null)

  return (
    <div className="space-y-4 overflow-y-auto h-full pr-1">
      <div className="flex items-center gap-3 flex-wrap">
        <Badge variant={BADGE_VARIANTS[badge]} className="text-sm px-3 py-1">{badge}</Badge>
        <span className="text-xs text-muted-foreground">
          {connected ? `Updated ${new Date(snapshot.timestamp).toLocaleTimeString()}` : 'Reconnecting...'}
        </span>
        {snapshot.usingFallback && snapshot.activeNode && (
          <span className="text-xs bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded-full font-medium">
            Primary node down — via {snapshot.activeNode}
          </span>
        )}
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Nodes ({readyNodes}/{snapshot.nodes.length} Ready)</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-1">
            {snapshot.nodes.map((n) => (
              <div key={n.name} className="flex justify-between text-xs">
                <span className="font-mono">{n.name}</span>
                <Badge variant={n.ready ? 'default' : 'destructive'} className="text-xs">
                  {n.ready ? 'Ready' : 'Not Ready'}
                </Badge>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Active Alerts ({snapshot.alerts.length})</CardTitle></CardHeader>
        <CardContent><AlertPanel alerts={snapshot.alerts} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Resource Usage (current)</CardTitle></CardHeader>
        <CardContent><ResourceBars nodes={snapshot.nodes} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Memory History (24h)</CardTitle></CardHeader>
        <CardContent><ResourceHistoryChart clusterId={snapshot.clusterId} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Pod Health <span className="font-normal text-muted-foreground text-xs ml-1">(click pod name for events)</span></CardTitle>
        </CardHeader>
        <CardContent>
          <PodTable pods={snapshot.pods} onPodClick={setSelectedPod} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">PCD Status</CardTitle></CardHeader>
        <CardContent><AirctlStatusPanel status={snapshot.airctlStatus} usingFallback={snapshot.usingFallback} /></CardContent>
      </Card>

      <PodEventsModal
        clusterId={snapshot.clusterId}
        pod={selectedPod}
        onClose={() => setSelectedPod(null)}
      />
    </div>
  )
}
```

- [ ] **Step 4: Verify TypeScript compiles**

Run: `cd /Users/dsahu/pcd-copilot && npx tsc --noEmit 2>&1 | grep -E "events|modal"`
Expected: No errors

---

## Task 7: Support bundle trigger (B4)

**Files:**
- Create: `app/api/support-bundle/[clusterId]/route.ts`
- Create: `components/support-bundle-button.tsx`
- Modify: `components/health-dashboard.tsx`

The API SSHes into the cluster, sets KUBECONFIG, runs `airctl gen-support-bundle`, and returns the raw output. The UI button shows a spinner while running (can take several minutes) and displays the output (which contains the bundle path) when complete.

- [ ] **Step 1: Create `app/api/support-bundle/[clusterId]/route.ts`**

```typescript
import { NextRequest } from 'next/server'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { runSingleCommand } from '@/lib/ssh'

function getAppSecret(): string {
  const secret = process.env.APP_SECRET
  if (!secret) throw new Error('APP_SECRET environment variable is required')
  return secret
}

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string; node_ips: string }
type KeyRow = { encrypted_key: string }

const SUPPORT_BUNDLE_CMD =
  'export KUBECONFIG=/etc/rancher/k3s/k3s.yaml && /opt/pf9/airctl/airctl --config /opt/pf9/airctl/conf/airctl-config.yaml gen-support-bundle 2>&1'

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params

  const cluster = db.prepare('SELECT * FROM clusters WHERE id = ?').get(clusterId) as ClusterRow | undefined
  if (!cluster) return Response.json({ error: 'Cluster not found' }, { status: 404 })

  const keyRow = db.prepare('SELECT encrypted_key FROM ssh_keys WHERE id = ?').get(cluster.ssh_key_id) as KeyRow | undefined
  if (!keyRow) return Response.json({ error: 'SSH key not found' }, { status: 404 })

  const privateKey = decrypt(keyRow.encrypted_key, getAppSecret())

  const nodeIps: string[] = (() => {
    try {
      const parsed: string[] = JSON.parse(cluster.node_ips || '[]')
      if (!parsed.includes(cluster.ip)) parsed.unshift(cluster.ip)
      return parsed.length ? parsed : [cluster.ip]
    } catch { return [cluster.ip] }
  })()

  for (const ip of nodeIps) {
    try {
      const result = await runSingleCommand(ip, cluster.ssh_user, privateKey, SUPPORT_BUNDLE_CMD)
      const output = (result.stdout + result.stderr).trim()
      return Response.json({ output, node: ip })
    } catch { /* try next node */ }
  }

  return Response.json({ error: 'Could not connect to any cluster node' }, { status: 503 })
}
```

- [ ] **Step 2: Create `components/support-bundle-button.tsx`**

```typescript
'use client'
import { useState } from 'react'
import { Button } from '@/components/ui/button'

type Props = { clusterId: string }

type State = 'idle' | 'running' | 'done' | 'error'

export function SupportBundleButton({ clusterId }: Props) {
  const [state, setState] = useState<State>('idle')
  const [output, setOutput] = useState('')
  const [showOutput, setShowOutput] = useState(false)

  const trigger = async () => {
    setState('running')
    setOutput('')
    try {
      const res = await fetch(`/api/support-bundle/${clusterId}`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok || data.error) {
        setOutput(data.error ?? `HTTP ${res.status}`)
        setState('error')
      } else {
        setOutput(data.output ?? '')
        setState('done')
        setShowOutput(true)
      }
    } catch (err) {
      setOutput(err instanceof Error ? err.message : 'Network error')
      setState('error')
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <Button
          variant="outline"
          size="sm"
          onClick={trigger}
          disabled={state === 'running'}
          className="text-xs"
        >
          {state === 'running' ? (
            <span className="flex items-center gap-1.5">
              <span className="animate-spin inline-block w-3 h-3 border border-current border-t-transparent rounded-full" />
              Generating... (may take minutes)
            </span>
          ) : state === 'done' ? (
            '✓ Bundle generated'
          ) : state === 'error' ? (
            '✗ Failed — retry?'
          ) : (
            'Generate Support Bundle'
          )}
        </Button>

        {(state === 'done' || state === 'error') && output && (
          <button
            onClick={() => setShowOutput((v) => !v)}
            className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
          >
            {showOutput ? 'Hide output' : 'Show output'}
          </button>
        )}

        {state === 'idle' && (
          <span className="text-xs text-muted-foreground">Runs airctl gen-support-bundle on the cluster</span>
        )}
      </div>

      {showOutput && output && (
        <pre className="text-xs bg-muted rounded p-2 overflow-x-auto whitespace-pre-wrap max-h-48 overflow-y-auto font-mono">
          {output}
        </pre>
      )}
    </div>
  )
}
```

- [ ] **Step 3: Add SupportBundleButton to `components/health-dashboard.tsx`**

Import `SupportBundleButton` and add a new Card at the bottom (before PCD Status). Replace the import block and add the card in the existing health-dashboard.tsx (Task 6 version):

Add this import at the top:
```typescript
import { SupportBundleButton } from './support-bundle-button'
```

Add this Card just before the PCD Status card:

```typescript
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Support</CardTitle></CardHeader>
        <CardContent>
          <SupportBundleButton clusterId={snapshot.clusterId} />
        </CardContent>
      </Card>
```

The final `components/health-dashboard.tsx` with all features:

```typescript
'use client'
import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { AlertPanel } from './alert-panel'
import { PodTable } from './pod-table'
import { ResourceBars } from './resource-bars'
import { AirctlStatusPanel } from './airctl-status-panel'
import { ResourceHistoryChart } from './resource-history-chart'
import { PodEventsModal } from './pod-events-modal'
import { SupportBundleButton } from './support-bundle-button'
import type { ClusterSnapshot, HealthBadge, PodStatus } from '@/types'

const BADGE_VARIANTS: Record<HealthBadge, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  Healthy: 'default',
  Degraded: 'secondary',
  Critical: 'destructive',
  Unknown: 'outline',
}

type Props = { snapshot: ClusterSnapshot; badge: HealthBadge; connected: boolean }

export function HealthDashboard({ snapshot, badge, connected }: Props) {
  const readyNodes = snapshot.nodes.filter((n) => n.ready).length
  const [selectedPod, setSelectedPod] = useState<PodStatus | null>(null)

  return (
    <div className="space-y-4 overflow-y-auto h-full pr-1">
      <div className="flex items-center gap-3 flex-wrap">
        <Badge variant={BADGE_VARIANTS[badge]} className="text-sm px-3 py-1">{badge}</Badge>
        <span className="text-xs text-muted-foreground">
          {connected ? `Updated ${new Date(snapshot.timestamp).toLocaleTimeString()}` : 'Reconnecting...'}
        </span>
        {snapshot.usingFallback && snapshot.activeNode && (
          <span className="text-xs bg-yellow-100 text-yellow-800 px-2 py-0.5 rounded-full font-medium">
            Primary node down — via {snapshot.activeNode}
          </span>
        )}
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Nodes ({readyNodes}/{snapshot.nodes.length} Ready)</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-1">
            {snapshot.nodes.map((n) => (
              <div key={n.name} className="flex justify-between text-xs">
                <span className="font-mono">{n.name}</span>
                <Badge variant={n.ready ? 'default' : 'destructive'} className="text-xs">
                  {n.ready ? 'Ready' : 'Not Ready'}
                </Badge>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Active Alerts ({snapshot.alerts.length})</CardTitle></CardHeader>
        <CardContent><AlertPanel alerts={snapshot.alerts} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Resource Usage (current)</CardTitle></CardHeader>
        <CardContent><ResourceBars nodes={snapshot.nodes} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Memory History (24h)</CardTitle></CardHeader>
        <CardContent><ResourceHistoryChart clusterId={snapshot.clusterId} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Pod Health <span className="font-normal text-muted-foreground text-xs ml-1">(click pod name for events)</span></CardTitle>
        </CardHeader>
        <CardContent>
          <PodTable pods={snapshot.pods} onPodClick={setSelectedPod} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Support</CardTitle></CardHeader>
        <CardContent>
          <SupportBundleButton clusterId={snapshot.clusterId} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">PCD Status</CardTitle></CardHeader>
        <CardContent><AirctlStatusPanel status={snapshot.airctlStatus} usingFallback={snapshot.usingFallback} /></CardContent>
      </Card>

      <PodEventsModal
        clusterId={snapshot.clusterId}
        pod={selectedPod}
        onClose={() => setSelectedPod(null)}
      />
    </div>
  )
}
```

- [ ] **Step 4: Final full TypeScript check**

Run: `cd /Users/dsahu/pcd-copilot && npx tsc --noEmit 2>&1`
Expected: Zero errors

- [ ] **Step 5: Start dev server and verify all features load**

Run: `cd /Users/dsahu/pcd-copilot && npm run dev`

Open `http://localhost:3000` and verify:
1. Navigate to a cluster — health dashboard renders without error
2. Pod Health card has a namespace selector (NS: dropdown) above status tabs
3. Clicking a pod name opens the events modal
4. Memory History (24h) card shows "No history yet — data accumulates every 5 min." (first load)
5. Support card has "Generate Support Bundle" button
6. Trigger support bundle — button shows spinner, output appears when done
7. After 5+ minutes of the app running, Memory History card should show sparklines

---

## Self-Review

**Spec coverage check:**
- A3 Vault token expiry ✅ Task 2 — alert rule in alerts.ts, new VAULT_TOKEN_ISSUE type
- B4 Support bundle ✅ Task 7 — POST API + SupportBundleButton + KUBECONFIG env set
- C2 Pod events ✅ Task 6 — GET /api/events/[clusterId], PodEventsModal, pod name clickable
- C4 Historical graphs ✅ Tasks 4+5 — node_metrics table, 5-min writes, 24h API, SVG sparklines
- C5 Namespace filter ✅ Task 3 — namespace select + compose with status filter in PodTable

**Placeholder scan:** No TBDs, no "add appropriate" placeholders. All code shown in full.

**Type consistency:**
- `NodeMetricRow` defined in Task 1, used in Task 5 ✅
- `KubeEvent` defined in Task 1, used in Task 6 ✅
- `PodTableProps.onPodClick` accepts `PodStatus | undefined` — corrected to accept `PodStatus` directly ✅
- `VAULT_TOKEN_ISSUE` added to `AlertType` union in Task 1, referenced in alerts.ts Task 2 ✅
