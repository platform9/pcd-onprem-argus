# PCD Copilot Enhancements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add alert history with duration tracking, CPU + disk metrics, an improved AI chat tool-call indicator with in-panel tool-rounds control, and mobile tab-switching layout to the PCD Cluster Copilot app.

**Architecture:** Four independent features share a common execution order: types first, then DB/lib changes, then API routes, then UI components. The stream handler is the integration point for alert incidents and metrics — it reconciles alert state against the DB and collects disk data on a 2-min cadence while keeping health data at 30s.

**Tech Stack:** Next.js 16 App Router, TypeScript, better-sqlite3, node-ssh, Tailwind CSS, shadcn/ui, Vitest

---

## File Map

| File | Change |
|------|--------|
| `types/index.ts` | Add `AlertIncident`, `firstSeenAt` on `Alert`, `alertHistory` on `ClusterSnapshot`, `cpuUsagePercent` on `NodeStatus`, `cpuPct`/`diskPct` on `NodeMetricRow` |
| `lib/db.ts` | Add `alert_incidents` table; add `cpu_pct`/`disk_pct` columns to `node_metrics` |
| `lib/kubectl.ts` | Update `parseTopNodes` to return `{ cpuPct, memoryPct }` per node |
| `lib/health.ts` | Consume updated `parseTopNodes`; populate `cpuUsagePercent` on nodes |
| `lib/ssh.ts` | Add `collectDiskPercents()` helper |
| `lib/alerts.ts` | Add and export `deriveEntity()` helper |
| `app/api/stream/[clusterId]/route.ts` | Add `reconcileIncidents` IIFE; expand `writeMetrics` for CPU+disk; change interval to 2 min |
| `app/api/chat/route.ts` | Add `round` field to `tool_call` SSE events |
| `app/api/metrics/[clusterId]/route.ts` | Return `cpuPct` and `diskPct` in metric points |
| `components/alert-panel.tsx` | Add duration display; add History section; new `alertHistory` prop |
| `components/health-dashboard.tsx` | Pass `alertHistory` prop to `AlertPanel` |
| `components/resource-bars.tsx` | Add CPU% bar per node |
| `components/resource-history-chart.tsx` | Draw 3 lines (memory/CPU/disk); add per-node legend values |
| `components/chat-panel.tsx` | Dark status bar; tool rounds input in header; `runningRound` state |
| `app/clusters/[id]/page.tsx` | Mobile tab switching |
| `lib/__tests__/kubectl.test.ts` | New: tests for updated `parseTopNodes` |
| `lib/__tests__/alerts.test.ts` | Add: tests for `deriveEntity` |

---

## Task 1: Type Definitions

**Files:**
- Modify: `types/index.ts`

- [ ] **Step 1: Replace the full contents of `types/index.ts`**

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
  cpuUsagePercent?: number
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
  firstSeenAt?: number
}

export type AlertIncident = {
  id: string
  type: AlertType
  entity: string      // "pod:<name>" | "node:<ip>" | "region:default"
  firedAt: number
  resolvedAt: number
  durationMs: number  // resolvedAt - firedAt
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
  alertHistory: AlertIncident[]
}

export type HealthBadge = 'Healthy' | 'Degraded' | 'Critical' | 'Unknown'

export type ClusterWithHealth = Cluster & {
  badge: HealthBadge
  lastChecked?: number
}

export type KubeEvent = {
  type: string        // "Normal" | "Warning"
  reason: string
  message: string
  count: number
  lastTimestamp: string  // ISO-8601
}

export type NodeMetricRow = {
  nodeName: string
  timestamp: number
  memoryPct: number | null
  cpuPct: number | null
  diskPct: number | null
}
```

- [ ] **Step 2: Verify TypeScript sees the changes compile (no `tsc` errors)**

Run: `cd /Users/dsahu/pcd-copilot && npx tsc --noEmit 2>&1 | head -30`

Expected: errors about `alertHistory` missing on snapshot literals in `lib/health.ts` and `lib/__tests__/alerts.test.ts` — these are fixed in later tasks. Any other errors are unexpected and must be fixed before continuing.

---

## Task 2: DB Migrations

**Files:**
- Modify: `lib/db.ts`

- [ ] **Step 1: Add `alert_incidents` table and `node_metrics` column migrations**

Replace the contents of `lib/db.ts` with:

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
  try { _db.exec(`ALTER TABLE node_metrics ADD COLUMN cpu_pct INTEGER`) } catch { /* already exists */ }
  try { _db.exec(`ALTER TABLE node_metrics ADD COLUMN disk_pct INTEGER`) } catch { /* already exists */ }
  _db.exec(`
    CREATE TABLE IF NOT EXISTS alert_incidents (
      id TEXT PRIMARY KEY,
      cluster_id TEXT NOT NULL,
      type TEXT NOT NULL,
      entity TEXT NOT NULL,
      fired_at INTEGER NOT NULL,
      resolved_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_alert_incidents_cluster
      ON alert_incidents(cluster_id, resolved_at);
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

- [ ] **Step 2: Verify DB migration runs without error**

Run: `cd /Users/dsahu/pcd-copilot && node -e "require('./lib/db.ts')" 2>&1 || npx tsx -e "import db from './lib/db.ts'; console.log('DB OK')" 2>&1`

If that fails (tsx not available), start the dev server briefly and check for errors:
`APP_SECRET=test npx next dev --port 3001 2>&1 | head -20` then Ctrl+C.

Expected: no "table already exists" or "column already exists" errors visible.

---

## Task 3: kubectl Parser + health.ts Update

**Files:**
- Modify: `lib/kubectl.ts`
- Modify: `lib/health.ts`
- Create: `lib/__tests__/kubectl.test.ts`

- [ ] **Step 1: Write the failing test in `lib/__tests__/kubectl.test.ts`**

```typescript
import { describe, it, expect } from 'vitest'
import { parseTopNodes } from '../kubectl'

describe('parseTopNodes', () => {
  it('parses both CPU% and memory% from kubectl top nodes output', () => {
    const output = `node1   250m   12%   4000Mi   62%
node2   100m   5%    2000Mi   30%`
    const map = parseTopNodes(output)
    expect(map.get('node1')).toEqual({ cpuPct: 12, memoryPct: 62 })
    expect(map.get('node2')).toEqual({ cpuPct: 5, memoryPct: 30 })
  })

  it('returns empty map for METRICS_UNAVAILABLE', () => {
    expect(parseTopNodes('METRICS_UNAVAILABLE').size).toBe(0)
  })

  it('returns empty map for empty string', () => {
    expect(parseTopNodes('').size).toBe(0)
  })

  it('skips lines with fewer than 5 columns', () => {
    const output = `node1   250m   12%   4000Mi   62%
badline withonly threeparts`
    const map = parseTopNodes(output)
    expect(map.size).toBe(1)
    expect(map.has('node1')).toBe(true)
  })

  it('skips lines where percentages are not numbers', () => {
    const output = `node1   250m   N/A%   4000Mi   N/A%`
    expect(parseTopNodes(output).size).toBe(0)
  })
})
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd /Users/dsahu/pcd-copilot && npx vitest run lib/__tests__/kubectl.test.ts 2>&1`

Expected: FAIL — `map.get('node1')` returns `62` (a number) not `{ cpuPct: 12, memoryPct: 62 }` because the current implementation only returns memory.

- [ ] **Step 3: Update `lib/kubectl.ts` — change `parseTopNodes` return type**

Replace the full file:

```typescript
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd /Users/dsahu/pcd-copilot && npx vitest run lib/__tests__/kubectl.test.ts 2>&1`

Expected: PASS — 5/5 tests passing.

- [ ] **Step 5: Update `lib/health.ts` to consume the new return type**

Replace the full file:

```typescript
import { runCommands, HEALTH_COMMANDS } from './ssh'
import { parseNodes, parsePods, parseTopNodes } from './kubectl'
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
  const [nodesResult, podsResult, topResult, statusResult] = results

  const nodes = parseNodes(nodesResult.stdout)
  const pods = parsePods(podsResult.stdout)
  const metricsMap = parseTopNodes(topResult.stdout)

  for (const node of nodes) {
    const m = metricsMap.get(node.name)
    if (m) {
      node.memoryUsagePercent = m.memoryPct
      node.cpuUsagePercent = m.cpuPct
    }
  }

  const { raw: airctlStatus } = parseAirctlStatus(statusResult.stdout)
  const alerts = detectAlerts(nodes, pods, airctlStatus, clusterId)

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
```

- [ ] **Step 6: Run full test suite to confirm no regressions**

Run: `cd /Users/dsahu/pcd-copilot && npx vitest run 2>&1`

Expected: all tests pass (the existing `alerts.test.ts` may fail due to missing `alertHistory` on snapshot if it constructs snapshots — check and add `alertHistory: []` to any snapshot literals in that file).

---

## Task 4: SSH Disk Helper

**Files:**
- Modify: `lib/ssh.ts`

- [ ] **Step 1: Add `collectDiskPercents` to `lib/ssh.ts`**

Add this function at the end of the file (after `normalizeCommand`):

```typescript
export async function collectDiskPercents(
  nodeIps: string[],
  sshUser: string,
  privateKey: string
): Promise<Map<string, number>> {
  const result = new Map<string, number>()
  // Strips the % sign and prints just the number from the "Use%" column of df
  const DISK_CMD = `df / | awk 'NR==2{gsub(/%/,"",$5); print $5}'`
  await Promise.allSettled(
    nodeIps.map(async (ip) => {
      const ssh = new NodeSSH()
      try {
        await ssh.connect({ host: ip, username: sshUser, privateKey, readyTimeout: 10_000 })
        const r = await ssh.execCommand(DISK_CMD)
        const pct = parseInt(r.stdout.trim(), 10)
        if (!isNaN(pct)) result.set(ip, pct)
      } catch { /* node unreachable — silently skip */ } finally {
        ssh.dispose()
      }
    })
  )
  return result
}
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `cd /Users/dsahu/pcd-copilot && npx tsc --noEmit 2>&1 | grep ssh`

Expected: no errors mentioning `ssh.ts`.

---

## Task 5: Alert Entity Helper

**Files:**
- Modify: `lib/alerts.ts`
- Modify: `lib/__tests__/alerts.test.ts`

- [ ] **Step 1: Add failing tests for `deriveEntity` to `lib/__tests__/alerts.test.ts`**

Add these imports and describe block to the existing test file (after the existing `detectAlerts` describe block):

```typescript
import { detectAlerts, deriveEntity } from '../alerts'
import type { Alert } from '@/types'
```

(Update the existing import line to also import `deriveEntity`.)

Add at the bottom of the file:

```typescript
describe('deriveEntity', () => {
  it('extracts node entity from NODE_NOT_READY alert', () => {
    const alert: Alert = {
      id: '1', type: 'NODE_NOT_READY', severity: 'red',
      message: 'Node 10.0.0.1 is Not Ready', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('node:10.0.0.1')
  })

  it('extracts node entity from HIGH_MEMORY alert', () => {
    const alert: Alert = {
      id: '1', type: 'HIGH_MEMORY', severity: 'orange',
      message: 'Node 10.0.0.3 memory usage is 90% (threshold: 85%)', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('node:10.0.0.3')
  })

  it('extracts pod entity from CLBO alert', () => {
    const alert: Alert = {
      id: '1', type: 'CLBO', severity: 'red',
      message: 'Pod resmgr-xyz in pnq is CrashLoopBackOff (restarts: 12)', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('pod:resmgr-xyz')
  })

  it('extracts pod entity from POD_NOT_READY alert', () => {
    const alert: Alert = {
      id: '1', type: 'POD_NOT_READY', severity: 'orange',
      message: 'Pod glance-abc in pnq is Pending', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('pod:glance-abc')
  })

  it('extracts pod entity from VAULT_TOKEN_ISSUE alert', () => {
    const alert: Alert = {
      id: '1', type: 'VAULT_TOKEN_ISSUE', severity: 'red',
      message: 'vouch pod vouch-xxx-yyy is CrashLoopBackOff — Vault admin_token may have expired (PCD-7454). Check vault pod logs and renew the token.', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('pod:vouch-xxx-yyy')
  })

  it('returns region:default for REGION_NOT_READY alert', () => {
    const alert: Alert = {
      id: '1', type: 'REGION_NOT_READY', severity: 'red',
      message: 'PCD region is not fully ready — check airctl status', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('region:default')
  })
})
```

- [ ] **Step 2: Run tests to confirm they fail**

Run: `cd /Users/dsahu/pcd-copilot && npx vitest run lib/__tests__/alerts.test.ts 2>&1`

Expected: FAIL — `deriveEntity` is not exported from `../alerts`.

- [ ] **Step 3: Add `deriveEntity` to `lib/alerts.ts`**

Add this export after the `SKIP_STATUSES` constant (before `detectAlerts`):

```typescript
export function deriveEntity(alert: Alert): string {
  switch (alert.type) {
    case 'NODE_NOT_READY':
    case 'HIGH_MEMORY': {
      const m = alert.message.match(/^Node (\S+)/)
      return m ? `node:${m[1]}` : 'node:unknown'
    }
    case 'CLBO':
    case 'POD_NOT_READY': {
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
```

- [ ] **Step 4: Run tests to confirm they pass**

Run: `cd /Users/dsahu/pcd-copilot && npx vitest run lib/__tests__/alerts.test.ts 2>&1`

Expected: PASS — all tests passing including both `detectAlerts` and `deriveEntity` suites.

---

## Task 6: Stream Handler — Incidents + Expanded Metrics

**Files:**
- Modify: `app/api/stream/[clusterId]/route.ts`

This is the largest task. Replace the full file contents:

- [ ] **Step 1: Replace `app/api/stream/[clusterId]/route.ts`**

```typescript
import { NextRequest } from 'next/server'
import { randomUUID } from 'crypto'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { buildSnapshot } from '@/lib/health'
import { collectDiskPercents } from '@/lib/ssh'
import { deriveEntity } from '@/lib/alerts'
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

    return (snapshot: ClusterSnapshot): AlertIncident[] => {
      const now = Date.now()
      const open = getOpen.all(clusterId) as OpenIncidentRow[]

      // New alerts → open new incident
      for (const alert of snapshot.alerts) {
        const entity = deriveEntity(alert)
        const exists = open.some((r) => r.type === alert.type && r.entity === entity)
        if (!exists) insertIncident.run(randomUUID(), clusterId, alert.type, entity, now)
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
      return rows.map((r) => ({
        id: r.id,
        type: r.type as AlertType,
        entity: r.entity,
        firedAt: r.fired_at,
        resolvedAt: r.resolved_at,
        durationMs: r.resolved_at - r.fired_at,
      }))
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
          const diskPct = diskMap?.get(node.name) ?? diskMap?.get(node.ip ?? '') ?? null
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

          // Collect disk only when a metric write is due (avoid SSH on every 30s poll)
          let diskMap: Map<string, number> | undefined
          if (!snapshot.connectionError && snapshot.nodes.length > 0) {
            const now = Date.now()
            const needsWrite = snapshot.nodes.some(
              (n) => (now - (lastMetricWrite.get(n.name) ?? 0)) >= METRIC_INTERVAL_MS
            )
            if (needsWrite) {
              diskMap = await collectDiskPercents(nodeIps, cluster.ssh_user, privateKey)
            }
          }

          snapshot.alertHistory = reconcileIncidents(snapshot)
          send(snapshot)
          writeMetrics(snapshot, diskMap)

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

- [ ] **Step 2: Verify TypeScript compiles**

Run: `cd /Users/dsahu/pcd-copilot && npx tsc --noEmit 2>&1 | grep stream`

Expected: no errors.

---

## Task 7: Metrics API — Return CPU + Disk

**Files:**
- Modify: `app/api/metrics/[clusterId]/route.ts`

- [ ] **Step 1: Replace `app/api/metrics/[clusterId]/route.ts`**

```typescript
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
  _req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params
  const since = Date.now() - 24 * 60 * 60 * 1000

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
```

---

## Task 8: Chat Route — Add Round to Tool-Call Events

**Files:**
- Modify: `app/api/chat/route.ts`

- [ ] **Step 1: Add `round` to `tool_call` SSE events in `app/api/chat/route.ts`**

Find this line (line 174):
```typescript
send({ type: 'tool_call', command })
```

Replace it with:
```typescript
send({ type: 'tool_call', command, round: rounds })
```

That is the only change needed in this file. `rounds` is already the loop counter variable in scope at that point.

- [ ] **Step 2: Verify the change**

Run: `cd /Users/dsahu/pcd-copilot && grep -n "tool_call" app/api/chat/route.ts`

Expected output includes:
```
174:              send({ type: 'tool_call', command, round: rounds })
```

---

## Task 9: Alert Panel — Duration + History

**Files:**
- Modify: `components/alert-panel.tsx`
- Modify: `components/health-dashboard.tsx`

- [ ] **Step 1: Replace `components/alert-panel.tsx`**

```typescript
'use client'
import { useState } from 'react'
import type { Alert, AlertIncident } from '@/types'

const TYPE_LABELS: Record<string, string> = {
  CLBO: 'CrashLoopBackOff',
  NODE_NOT_READY: 'Node Not Ready',
  HIGH_MEMORY: 'High Memory Usage',
  REGION_NOT_READY: 'Region Not Ready',
  POD_NOT_READY: 'Pod Not Ready',
  VAULT_TOKEN_ISSUE: 'Vault Token Issue',
}

type AlertGroup = {
  type: string
  label: string
  severity: 'red' | 'orange'
  alerts: Alert[]
}

function groupAlerts(alerts: Alert[]): AlertGroup[] {
  const map = new Map<string, AlertGroup>()
  for (const alert of alerts) {
    if (!map.has(alert.type)) {
      map.set(alert.type, {
        type: alert.type,
        label: TYPE_LABELS[alert.type] ?? alert.type,
        severity: alert.severity === 'red' ? 'red' : 'orange',
        alerts: [],
      })
    }
    map.get(alert.type)!.alerts.push(alert)
  }
  return [...map.values()].sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'red' ? -1 : 1
    return b.alerts.length - a.alerts.length
  })
}

function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60000)
  if (minutes < 1) return '< 1m'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  const rem = minutes % 60
  return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function AlertPanel({
  alerts,
  alertHistory = [],
}: {
  alerts: Alert[]
  alertHistory?: AlertIncident[]
}) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const now = Date.now()

  if (alerts.length === 0 && alertHistory.length === 0) {
    return (
      <div className="rounded-lg border p-4 bg-green-50">
        <p className="text-sm text-green-700 font-medium">All systems healthy</p>
      </div>
    )
  }

  const groups = groupAlerts(alerts)

  const toggle = (type: string) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(type)) next.delete(type)
      else next.add(type)
      return next
    })
  }

  return (
    <div className="space-y-1.5">
      {groups.map((group) => {
        const isExpanded = expanded.has(group.type)
        const isRed = group.severity === 'red'
        const oldestSeen = Math.min(
          ...group.alerts.map((a) => a.firstSeenAt ?? now)
        )
        const durationMs = now - oldestSeen
        const showDuration = oldestSeen < now - 60000 // only show if > 1 min old

        return (
          <div
            key={group.type}
            className={`rounded-md border-l-4 ${isRed ? 'border-l-red-500 bg-red-50' : 'border-l-orange-400 bg-orange-50'}`}
          >
            <button
              onClick={() => toggle(group.type)}
              className="w-full flex items-center justify-between px-3 py-2 text-left"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span className={`text-sm font-medium ${isRed ? 'text-red-800' : 'text-orange-800'}`}>
                  {group.label}
                </span>
                <span className={`text-xs px-1.5 py-0.5 rounded-full font-medium ${isRed ? 'bg-red-200 text-red-800' : 'bg-orange-200 text-orange-800'}`}>
                  {group.alerts.length}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {showDuration && (
                  <span className={`text-xs ${isRed ? 'text-red-500' : 'text-orange-500'}`}>
                    {formatDuration(durationMs)}
                  </span>
                )}
                <span className={`text-xs ${isRed ? 'text-red-500' : 'text-orange-500'}`}>
                  {isExpanded ? '▲' : '▼'}
                </span>
              </div>
            </button>
            {isExpanded && (
              <ul className={`px-3 pb-2 space-y-0.5 border-t ${isRed ? 'border-red-200' : 'border-orange-200'}`}>
                {group.alerts.map((alert) => (
                  <li key={alert.id} className={`text-xs pt-1 ${isRed ? 'text-red-700' : 'text-orange-700'}`}>
                    · {alert.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )
      })}

      {alertHistory.length > 0 && (
        <div className="mt-3 pt-3 border-t border-border">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
            History · last 24h
          </p>
          <ul className="space-y-1.5">
            {alertHistory.map((incident) => (
              <li key={incident.id} className="flex items-start gap-2">
                <span className="text-green-500 text-xs mt-0.5 shrink-0">✓</span>
                <div className="min-w-0">
                  <p className="text-xs text-foreground truncate">
                    {TYPE_LABELS[incident.type] ?? incident.type}
                    <span className="text-muted-foreground ml-1">· {incident.entity.replace(/^(pod|node|region):/, '')}</span>
                  </p>
                  <p className="text-[10px] text-muted-foreground">
                    lasted {formatDuration(incident.durationMs)} · resolved {formatTime(incident.resolvedAt)}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {alerts.length === 0 && alertHistory.length > 0 && (
        <div className="rounded-lg border p-3 bg-green-50">
          <p className="text-sm text-green-700 font-medium">All systems healthy</p>
        </div>
      )}
    </div>
  )
}
```

- [ ] **Step 2: Update `components/health-dashboard.tsx` — pass `alertHistory` to `AlertPanel`**

Find this line:
```tsx
<CardContent className="px-4 pt-3 pb-3"><AlertPanel alerts={snapshot.alerts} /></CardContent>
```

Replace with:
```tsx
<CardContent className="px-4 pt-3 pb-3"><AlertPanel alerts={snapshot.alerts} alertHistory={snapshot.alertHistory} /></CardContent>
```

---

## Task 10: Resource Bars — Add CPU

**Files:**
- Modify: `components/resource-bars.tsx`

- [ ] **Step 1: Replace `components/resource-bars.tsx`**

```typescript
import type { NodeStatus } from '@/types'

export function ResourceBars({ nodes }: { nodes: NodeStatus[] }) {
  const withMetrics = nodes.filter(
    (n) => n.memoryUsagePercent !== undefined || n.cpuUsagePercent !== undefined
  )

  if (withMetrics.length === 0) {
    return <p className="text-sm text-muted-foreground">Metrics unavailable (metrics-server not running)</p>
  }

  return (
    <div className="space-y-4">
      {withMetrics.map((node) => (
        <div key={node.name}>
          <p className="text-xs font-mono text-muted-foreground mb-1.5">{node.name}</p>

          {node.memoryUsagePercent !== undefined && (() => {
            const pct = node.memoryUsagePercent!
            const color = pct > 85 ? 'bg-red-500' : pct > 70 ? 'bg-orange-400' : 'bg-blue-500'
            return (
              <div className="mb-1.5">
                <div className="flex justify-between text-xs mb-0.5">
                  <span className="text-muted-foreground">Memory</span>
                  <span className={pct > 85 ? 'text-red-600 font-medium' : ''}>{pct}%</span>
                </div>
                <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                  <div className={`h-full ${color} transition-all`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            )
          })()}

          {node.cpuUsagePercent !== undefined && (() => {
            const pct = node.cpuUsagePercent!
            const color = pct > 85 ? 'bg-red-500' : pct > 70 ? 'bg-orange-400' : 'bg-green-500'
            return (
              <div>
                <div className="flex justify-between text-xs mb-0.5">
                  <span className="text-muted-foreground">CPU</span>
                  <span className={pct > 85 ? 'text-red-600 font-medium' : ''}>{pct}%</span>
                </div>
                <div className="h-1.5 bg-muted rounded-full overflow-hidden">
                  <div className={`h-full ${color} transition-all`} style={{ width: `${pct}%` }} />
                </div>
              </div>
            )
          })()}
        </div>
      ))}
    </div>
  )
}
```

---

## Task 11: Resource History Chart — 3 Lines

**Files:**
- Modify: `components/resource-history-chart.tsx`

- [ ] **Step 1: Replace `components/resource-history-chart.tsx`**

```typescript
'use client'
import { useEffect, useState } from 'react'
import type { NodeMetricRow } from '@/types'

type NodeSeries = { name: string; points: NodeMetricRow[] }

const NODE_STROKE_DASHARRAY = ['', '4,2', '2,2', '6,2', '3,3', '5,1']

function MultiSparkline({
  points,
  width = 200,
  height = 48,
}: {
  points: NodeMetricRow[]
  width?: number
  height?: number
}) {
  const validMem  = points.filter((p) => p.memoryPct !== null)
  const validCpu  = points.filter((p) => p.cpuPct !== null)
  const validDisk = points.filter((p) => p.diskPct !== null)

  if (validMem.length < 2 && validCpu.length < 2) {
    return <span className="text-xs text-muted-foreground">Insufficient data</span>
  }

  const allTs = points.map((p) => p.timestamp)
  const minTs = Math.min(...allTs)
  const maxTs = Math.max(...allTs)
  const tsRange = maxTs - minTs || 1

  const toX = (ts: number) => ((ts - minTs) / tsRange) * width
  const toY = (pct: number) => height - (pct / 100) * height

  const makePath = (pts: Array<NodeMetricRow & { [k: string]: number | null }>, key: string) =>
    pts
      .filter((p) => p[key] !== null)
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(p.timestamp).toFixed(1)},${toY(p[key] as number).toFixed(1)}`)
      .join(' ')

  const memPath  = makePath(points as any, 'memoryPct')
  const cpuPath  = makePath(points as any, 'cpuPct')
  const diskPath = makePath(points as any, 'diskPct')

  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
      <line x1="0" y1={toY(80)} x2={width} y2={toY(80)} stroke="#fca5a5" strokeWidth="0.5" strokeDasharray="2,2" />
      <line x1="0" y1={toY(60)} x2={width} y2={toY(60)} stroke="#fde68a" strokeWidth="0.5" strokeDasharray="2,2" />
      {memPath  && <path d={memPath}  fill="none" stroke="#3b82f6" strokeWidth="1.5" strokeLinejoin="round" />}
      {cpuPath  && <path d={cpuPath}  fill="none" stroke="#22c55e" strokeWidth="1.5" strokeLinejoin="round" />}
      {diskPath && <path d={diskPath} fill="none" stroke="#f59e0b" strokeWidth="1.5" strokeLinejoin="round" />}
      {validMem.length  > 0 && <circle cx={toX(validMem.at(-1)!.timestamp)}  cy={toY(validMem.at(-1)!.memoryPct!)}  r="2" fill="#3b82f6" />}
      {validCpu.length  > 0 && <circle cx={toX(validCpu.at(-1)!.timestamp)}  cy={toY(validCpu.at(-1)!.cpuPct!)}    r="2" fill="#22c55e" />}
      {validDisk.length > 0 && <circle cx={toX(validDisk.at(-1)!.timestamp)} cy={toY(validDisk.at(-1)!.diskPct!)}  r="2" fill="#f59e0b" />}
    </svg>
  )
}

export function ResourceHistoryChart({ clusterId }: { clusterId: string }) {
  const [series, setSeries] = useState<NodeSeries[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    fetch(`/api/metrics/${clusterId}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((data: { nodes: NodeSeries[] }) => {
        setSeries(data.nodes)
        setLoading(false)
      })
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setError('Failed to load metrics')
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [clusterId])

  if (loading) return <p className="text-xs text-muted-foreground">Loading history...</p>
  if (error)   return <p className="text-xs text-red-500">{error}</p>
  if (series.length === 0) {
    return <p className="text-xs text-muted-foreground">No history yet — data accumulates every 2 min.</p>
  }

  return (
    <div className="space-y-4">
      {series.map((s, i) => {
        const dash = NODE_STROKE_DASHARRAY[i % NODE_STROKE_DASHARRAY.length]
        const lastMem  = s.points.filter((p) => p.memoryPct !== null).at(-1)?.memoryPct ?? null
        const lastCpu  = s.points.filter((p) => p.cpuPct    !== null).at(-1)?.cpuPct    ?? null
        const lastDisk = s.points.filter((p) => p.diskPct   !== null).at(-1)?.diskPct   ?? null
        return (
          <div key={s.name}>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-mono truncate max-w-[140px]">{s.name}</span>
              <div className="flex gap-2 text-xs">
                {lastMem  !== null && <span style={{ color: '#3b82f6' }}>{lastMem}%</span>}
                {lastCpu  !== null && <span style={{ color: '#22c55e' }}>{lastCpu}%</span>}
                {lastDisk !== null && <span style={{ color: '#f59e0b' }}>{lastDisk}%</span>}
              </div>
            </div>
            <MultiSparkline points={s.points} />
            <div className="flex justify-between text-[10px] text-muted-foreground mt-0.5">
              <span>24h ago</span>
              <span>now</span>
            </div>
          </div>
        )
      })}

      {/* Legend */}
      <div className="flex gap-4 text-[10px] text-muted-foreground pt-1 border-t border-border/50">
        <span className="flex items-center gap-1">
          <span style={{ display: 'inline-block', width: 12, height: 2, background: '#3b82f6' }} />
          Mem
        </span>
        <span className="flex items-center gap-1">
          <span style={{ display: 'inline-block', width: 12, height: 2, background: '#22c55e' }} />
          CPU
        </span>
        <span className="flex items-center gap-1">
          <span style={{ display: 'inline-block', width: 12, height: 2, background: '#f59e0b' }} />
          Disk
        </span>
        <span className="flex items-center gap-1">
          <span style={{ display: 'inline-block', width: 16, borderTop: '0.5px dashed #fca5a5' }} />
          80% critical
        </span>
        <span className="flex items-center gap-1">
          <span style={{ display: 'inline-block', width: 16, borderTop: '0.5px dashed #fde68a' }} />
          60% warn
        </span>
      </div>
    </div>
  )
}
```

---

## Task 12: Chat Panel — Status Bar + Tool Rounds in Header

**Files:**
- Modify: `components/chat-panel.tsx`

- [ ] **Step 1: Add `runningRound` state — find the existing state declarations block**

Find:
```typescript
  const [loading, setLoading] = useState(false)
  const [runningCommand, setRunningCommand] = useState<string | null>(null)
```

Replace with:
```typescript
  const [loading, setLoading] = useState(false)
  const [runningCommand, setRunningCommand] = useState<string | null>(null)
  const [runningRound, setRunningRound] = useState<number | null>(null)
```

- [ ] **Step 2: Parse `round` from tool_call SSE events — find the event handler**

Find:
```typescript
            if (event.type === 'text' && event.text) { setRunningCommand(null); appendText(event.text) }
            else if (event.type === 'tool_call' && event.command) setRunningCommand(event.command)
```

Replace with:
```typescript
            if (event.type === 'text' && event.text) { setRunningCommand(null); setRunningRound(null); appendText(event.text) }
            else if (event.type === 'tool_call' && event.command) { setRunningCommand(event.command); setRunningRound(event.round ?? null) }
```

- [ ] **Step 3: Clear `runningRound` in the finally block — find**

Find:
```typescript
      setLoading(false)
      setRunningCommand(null)
```

Replace with:
```typescript
      setLoading(false)
      setRunningCommand(null)
      setRunningRound(null)
```

- [ ] **Step 4: Add tool rounds input to the chat header — find the header block**

Find:
```tsx
        <div className="flex items-center gap-2">
          {pastSessions.length > 0 && (
```

Replace with:
```tsx
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 mr-1">
            <span className="text-xs text-muted-foreground">Rounds</span>
            <input
              type="number"
              min={1}
              max={30}
              value={toolRounds}
              onChange={(e) => setToolRounds(Math.max(1, Math.min(30, parseInt(e.target.value, 10) || 1)))}
              className="w-10 text-xs text-center border rounded px-1 py-0.5 bg-background focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
          {pastSessions.length > 0 && (
```

- [ ] **Step 5: Replace the tool-call indicator with the dark status bar — find**

Find:
```tsx
        {runningCommand && !isViewingHistory && (
          <div className="mb-2 text-left">
            <span className="text-xs text-muted-foreground bg-muted px-2 py-1 rounded font-mono">⟳ {runningCommand}</span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>
```

Replace with:
```tsx
        <div ref={bottomRef} />
      </div>

      {runningCommand && !isViewingHistory && (
        <div className="px-3 py-2 bg-zinc-900 flex items-center gap-2 shrink-0">
          <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse shrink-0" />
          <span className="text-xs font-mono text-zinc-300 flex-1 truncate">{runningCommand}</span>
          {runningRound !== null && (
            <span className="text-xs text-zinc-500 shrink-0">round {runningRound} / {toolRounds}</span>
          )}
        </div>
      )}
```

---

## Task 13: Mobile Layout — Tab Switching

**Files:**
- Modify: `app/clusters/[id]/page.tsx`

- [ ] **Step 1: Add `activeTab` state — find the existing state declarations**

Find:
```typescript
  const [splitPct, setSplitPct] = useState<number>(() => {
```

Add this line immediately before it:
```typescript
  const [activeTab, setActiveTab] = useState<'dashboard' | 'chat'>('dashboard')
```

- [ ] **Step 2: Add mobile tab bar and conditional panel rendering — find the snapshot content block**

Find:
```tsx
        <div ref={containerRef} className="flex-1 flex overflow-hidden">
          {/* Health panel */}
          <div className="overflow-y-auto p-4" style={{ width: `${splitPct}%` }}>
            <HealthDashboard snapshot={snapshot} badge={badge} connected={connected} />
          </div>

          {/* Drag handle */}
          <div
            onMouseDown={onMouseDown}
            className="w-1 shrink-0 bg-border hover:bg-primary/40 cursor-col-resize transition-colors active:bg-primary/60"
          />

          {/* Chat panel */}
          <div className="flex flex-col overflow-hidden" style={{ width: `${100 - splitPct}%` }}>
            <ChatPanel clusterId={id} snapshot={snapshot} />
          </div>
        </div>
```

Replace with:
```tsx
        <>
          {/* Mobile tab bar — hidden on md+ */}
          <div className="flex md:hidden border-b shrink-0">
            {(['dashboard', 'chat'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`flex-1 py-2.5 text-sm font-medium capitalize transition-colors ${
                  activeTab === tab
                    ? 'border-b-2 border-primary text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab === 'dashboard' ? 'Dashboard' : 'AI Chat'}
              </button>
            ))}
          </div>

          {/* Desktop: draggable split. Mobile: single active panel. */}
          <div ref={containerRef} className="flex-1 flex overflow-hidden">
            <div
              className={`overflow-y-auto p-4 ${activeTab === 'dashboard' ? 'flex-1 md:flex-none' : 'hidden md:block'}`}
              style={{ width: typeof window !== 'undefined' && window.innerWidth >= 768 ? `${splitPct}%` : undefined }}
            >
              <HealthDashboard snapshot={snapshot} badge={badge} connected={connected} />
            </div>

            {/* Drag handle — desktop only */}
            <div
              onMouseDown={onMouseDown}
              className="hidden md:block w-1 shrink-0 bg-border hover:bg-primary/40 cursor-col-resize transition-colors active:bg-primary/60"
            />

            <div
              className={`flex flex-col overflow-hidden ${activeTab === 'chat' ? 'flex-1 md:flex-none' : 'hidden md:flex'}`}
              style={{ width: typeof window !== 'undefined' && window.innerWidth >= 768 ? `${100 - splitPct}%` : undefined }}
            >
              <ChatPanel clusterId={id} snapshot={snapshot} />
            </div>
          </div>
        </>
```

- [ ] **Step 3: Run the full test suite one final time**

Run: `cd /Users/dsahu/pcd-copilot && npx vitest run 2>&1`

Expected: all tests pass.

- [ ] **Step 4: Build and run Docker to verify end-to-end**

Run: `APP_SECRET=315f3ef9c61f40e9daca50ff46ee63d4e7d391c0dad819a5a381c4a78d52785b docker compose up --build 2>&1 | tail -10`

Expected: build succeeds, container starts, accessible at http://localhost:3000.

Verify manually:
- Open cluster detail page — alert groups now show duration (e.g. "3h 14m") on the right side
- History section appears below alerts after any alert resolves
- Resource Usage section shows both Memory and CPU bars per node
- Memory History chart shows 3 colored lines per node (may need to wait 2 min for first data point)
- Chat panel header shows "Rounds" number input
- Start a chat that triggers tool use — dark status bar appears at the bottom with command + round counter
- On narrow browser window (< 768px): tab bar appears at top, Dashboard and AI Chat tabs work
