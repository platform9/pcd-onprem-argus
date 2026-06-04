# PCD Copilot — Enhancement Design

**Date:** 2026-06-04
**Status:** Approved

---

## Goal

Four targeted improvements to the PCD Cluster Copilot: alert history with duration tracking, CPU + disk metrics alongside memory, a more visible AI chat tool-call indicator with in-panel tool-rounds control, and a mobile-friendly tab-switching layout.

## Architecture

All improvements extend the existing patterns: better-sqlite3 DB migrations for new tables/columns, dual-cadence SSE stream handler for metrics vs. health data, SSE event additions for round tracking, and a Tailwind breakpoint switch for mobile layout. No new dependencies required.

---

## Feature 1 — Alert History

### Backend

**New DB table: `alert_incidents`**
```sql
CREATE TABLE IF NOT EXISTS alert_incidents (
  id         TEXT PRIMARY KEY,
  cluster_id TEXT NOT NULL,
  type       TEXT NOT NULL,
  entity     TEXT NOT NULL,   -- "pod:vouch-xxx-yyy" | "node:10.10.14.4"
  fired_at   INTEGER NOT NULL,
  resolved_at INTEGER          -- NULL while active
);
CREATE INDEX IF NOT EXISTS idx_alert_incidents_cluster
  ON alert_incidents(cluster_id, resolved_at);
```

Added in `lib/db.ts` alongside existing migrations.

**Incident reconciliation** runs inside the stream handler (`app/api/stream/[clusterId]/route.ts`) after every health poll, using an IIFE closure (same pattern as `writeMetrics`):

```typescript
const reconcileIncidents = (() => {
  const insertIncident = db.prepare(`INSERT INTO alert_incidents ...`)
  const resolveIncident = db.prepare(`UPDATE alert_incidents SET resolved_at = ? WHERE id = ?`)
  const openIncidents   = db.prepare(`SELECT * FROM alert_incidents WHERE cluster_id = ? AND resolved_at IS NULL`)
  const pruneOld        = db.prepare(`DELETE FROM alert_incidents WHERE cluster_id = ? AND fired_at < ?`)
  const recentHistory   = db.prepare(`SELECT * FROM alert_incidents WHERE cluster_id = ? AND resolved_at IS NOT NULL AND fired_at >= ? ORDER BY resolved_at DESC LIMIT 50`)

  return (snapshot: ClusterSnapshot): AlertIncident[] => {
    const now = Date.now()
    const activeAlerts = snapshot.alerts
    const open = openIncidents.all(clusterId) as IncidentRow[]

    // New alerts → open incident
    for (const alert of activeAlerts) {
      const entity = deriveEntity(alert)
      const exists = open.find(r => r.type === alert.type && r.entity === entity)
      if (!exists) insertIncident.run(randomUUID(), clusterId, alert.type, entity, now)
    }

    // Cleared alerts → resolve
    for (const row of open) {
      const stillActive = activeAlerts.find(a => a.type === row.type && deriveEntity(a) === row.entity)
      if (!stillActive) resolveIncident.run(now, row.id)
    }

    // 10% chance prune
    if (Math.random() < 0.1) pruneOld.run(clusterId, now - 24 * 60 * 60 * 1000)

    return recentHistory.all(clusterId, now - 24 * 60 * 60 * 1000) as AlertIncident[]
  }
})()
```

`deriveEntity(alert)` extracts the entity string from the alert message using the existing alert type patterns (e.g. pod name from `POD_NOT_READY`, node IP from `NODE_NOT_READY`).

**Type changes** in `types/index.ts`:

```typescript
export type AlertIncident = {
  id: string
  type: AlertType
  entity: string
  firedAt: number
  resolvedAt: number
  durationMs: number  // resolvedAt - firedAt
}

// Alert gains:
export type Alert = {
  // ... existing fields ...
  firstSeenAt?: number  // populated from open incident fired_at
}

// ClusterSnapshot gains:
export type ClusterSnapshot = {
  // ... existing fields ...
  alertHistory: AlertIncident[]
}
```

After reconciliation, the stream handler joins open incidents back onto active alerts to populate `firstSeenAt`.

### Frontend

**`components/alert-panel.tsx`** — two additions:

1. Each alert group shows `🕐 active for 3h 14m` below the label. Duration derived from `Math.min(...group.alerts.map(a => a.firstSeenAt ?? Date.now()))`. Helper: `formatDuration(ms: number): string` → `"3h 14m"` / `"22m"` / `"< 1m"`.

2. Below active groups, a **"History · last 24h"** section renders `snapshot.alertHistory` as a compact log list. Each row: resolved icon (✓) or fired icon (↑), type label, entity, duration it lasted, time it resolved (`toLocaleTimeString`). Empty state: `"No resolved incidents in the last 24h"`.

---

## Feature 2 — CPU + Disk Metrics

### Backend

**DB migration** in `lib/db.ts`:
```sql
ALTER TABLE node_metrics ADD COLUMN cpu_pct  INTEGER;
ALTER TABLE node_metrics ADD COLUMN disk_pct INTEGER;
```
Uses `IF NOT EXISTS` equivalent — wrapped in try/catch since SQLite has no `ADD COLUMN IF NOT EXISTS`.

**`types/index.ts`** changes:
```typescript
export type NodeStatus = {
  // ... existing fields ...
  cpuUsagePercent?: number   // replaces cpuUsageCores (keep both during transition)
}

export type NodeMetricRow = {
  nodeName: string
  timestamp: number
  memoryPct: number | null
  cpuPct:    number | null
  diskPct:   number | null
}
```

**`lib/health.ts`** — update `kubectl top nodes` parser to capture CPU%:

`kubectl top nodes --no-headers` output: `node1   250m   12%   4000Mi   62%`

Parse columns: `[name, cpuCores, cpuPct, memBytes, memPct]`. Populate both `cpuUsageCores` and `cpuUsagePercent` on `NodeStatus`.

**`lib/ssh.ts`** — new exported helper:
```typescript
export async function collectDiskPercents(
  nodeIps: string[], sshUser: string, privateKey: string
): Promise<Map<string, number>> {
  // SSH to each node IP, run: df / | awk 'NR==2{print $5}'
  // Parse "45%" → 45. Returns Map<ip, diskPct>.
  // Individual node failures are silently ignored (partial results OK).
}
```

**Stream handler** (`app/api/stream/[clusterId]/route.ts`) — expand `writeMetrics` IIFE:

- Stores `cpu_pct` and `memory_pct` every 2 min per node (same `METRIC_INTERVAL_MS` gate)
- Stores `disk_pct` every 2 min, gated by a separate `lastDiskWrite` map — calls `collectDiskPercents` for all node IPs in the cluster. Disk collection is skipped if any node IPs are unavailable (non-fatal).
- Poll interval constant renamed `METRIC_INTERVAL_MS = 2 * 60 * 1000` (changed from 5 min to 2 min to match the user requirement). Health data poll remains 30s.

**`/api/metrics/[clusterId]/route.ts`** — returns `cpuPct` and `diskPct` in each point.

### Frontend

**`components/resource-bars.tsx`** — adds a CPU% bar row below each node's memory bar. Disk omitted from current-state bars (only available at 2-min granularity, not per-poll).

**`components/resource-history-chart.tsx`** — draws 3 lines per node:
- Memory: blue (`#3b82f6`)
- CPU: green (`#22c55e`)
- Disk: amber (`#f59e0b`)

Legend added below the SVG. Each node gets a colour from `NODE_COLORS` array; lines are differentiated by dash pattern when there are multiple nodes. Reference lines at 60% and 80% remain.

`NodeMetricRow` type update flows through the chart fetch and rendering automatically.

---

## Feature 3 — Chat Improvements

### A: Tool-call status bar

**`app/api/chat/route.ts`** — add `round` to tool-call SSE events:
```typescript
send({ type: 'tool_call', command: toolName, round: currentRound })
```
`currentRound` is a local counter incremented each time the tool loop iterates.

**`components/chat-panel.tsx`** — changes:

1. Add `runningRound: number | null` state alongside `runningCommand`.

2. Parse `round` from `tool_call` SSE events: `setRunningRound(event.round)`.

3. Replace the existing subtle indicator:
```tsx
// Remove:
<span className="text-xs text-muted-foreground bg-muted px-2 py-1 rounded font-mono">⟳ {runningCommand}</span>

// Replace with — pinned between message list and input, outside the scroll area:
{runningCommand && !isViewingHistory && (
  <div className="px-3 py-2 bg-zinc-900 flex items-center gap-2 shrink-0">
    <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse shrink-0" />
    <span className="text-xs font-mono text-zinc-300 flex-1 truncate">{runningCommand}</span>
    <span className="text-xs text-zinc-500 shrink-0">round {runningRound} / {toolRounds}</span>
  </div>
)}
```

### B: Tool rounds in chat header

`useToolRounds` already persists correctly to localStorage. The value just isn't visible in the chat panel.

**`components/chat-panel.tsx`** header — add inline number input:
```tsx
<div className="flex items-center gap-1">
  <span className="text-xs text-muted-foreground">Rounds</span>
  <input
    type="number" min={1} max={30} value={toolRounds}
    onChange={(e) => setToolRounds(Number(e.target.value))}
    className="w-10 text-xs text-center border rounded px-1 py-0.5 bg-background"
  />
</div>
```

Remove tool rounds control from Settings page (or leave it as a secondary location — no functional conflict since both write the same localStorage key).

---

## Feature 4 — Mobile Layout

**`app/clusters/[id]/page.tsx`** — changes only in this file:

```typescript
const [activeTab, setActiveTab] = useState<'dashboard' | 'chat'>('dashboard')
```

Layout structure:
```tsx
<div className="flex flex-col h-screen">
  {/* Tab bar — mobile only */}
  <div className="flex md:hidden border-b shrink-0">
    {(['dashboard', 'chat'] as const).map((tab) => (
      <button
        key={tab}
        onClick={() => setActiveTab(tab)}
        className={`flex-1 py-2.5 text-sm font-medium capitalize ${
          activeTab === tab
            ? 'border-b-2 border-primary text-primary'
            : 'text-muted-foreground'
        }`}
      >
        {tab === 'dashboard' ? 'Dashboard' : 'AI Chat'}
      </button>
    ))}
  </div>

  {/* Desktop: side-by-side. Mobile: single active panel */}
  <div className="flex-1 min-h-0 md:grid md:grid-cols-[1fr_400px]">
    <div className={activeTab === 'dashboard' ? 'flex flex-col' : 'hidden md:flex md:flex-col'}>
      {/* HealthDashboard */}
    </div>
    <div className={activeTab === 'chat' ? 'flex flex-col' : 'hidden md:flex md:flex-col'}>
      {/* ChatPanel */}
    </div>
  </div>
</div>
```

No changes to `health-dashboard.tsx` or `chat-panel.tsx`.

---

## File Change Summary

| File | Change |
|------|--------|
| `types/index.ts` | Add `AlertIncident`, `firstSeenAt` on `Alert`, `alertHistory` on `ClusterSnapshot`, `cpuUsagePercent` on `NodeStatus`, `cpuPct`/`diskPct` on `NodeMetricRow` |
| `lib/db.ts` | Add `alert_incidents` table migration; add `cpu_pct`/`disk_pct` columns to `node_metrics` |
| `lib/health.ts` | Parse `cpuUsagePercent` from `kubectl top nodes` output |
| `lib/ssh.ts` | Add `collectDiskPercents()` helper |
| `app/api/stream/[clusterId]/route.ts` | Add `reconcileIncidents` IIFE; expand `writeMetrics` for CPU + disk; populate `firstSeenAt` and `alertHistory` on snapshot |
| `app/api/chat/route.ts` | Add `round` field to `tool_call` SSE events |
| `app/api/metrics/[clusterId]/route.ts` | Return `cpuPct` and `diskPct` in metric points |
| `components/alert-panel.tsx` | Add duration display; add History section |
| `components/resource-bars.tsx` | Add CPU% bar per node |
| `components/resource-history-chart.tsx` | Draw 3 lines (memory/CPU/disk); add legend |
| `components/chat-panel.tsx` | Dark status bar indicator; tool rounds input in header; `runningRound` state |
| `app/clusters/[id]/page.tsx` | Mobile tab switching |
