'use client'
import { useEffect, useState } from 'react'
import type { NodeMetricRow } from '@/types'

type NodeSeries = { name: string; points: NodeMetricRow[] }

const WINDOWS: { label: string; hours: number }[] = [
  { label: '1h', hours: 1 },
  { label: '2h', hours: 2 },
  { label: '4h', hours: 4 },
  { label: '6h', hours: 6 },
  { label: '12h', hours: 12 },
  { label: '24h', hours: 24 },
]

function formatAgo(ms: number): string {
  const h = ms / 3_600_000
  if (h >= 1) return `${h % 1 === 0 ? h : h.toFixed(1)}h ago`
  return `${Math.round(ms / 60_000)}m ago`
}

function tickLabels(windowMs: number): { pct: number; label: string }[] {
  const ticks = 4
  return Array.from({ length: ticks + 1 }, (_, i) => ({
    pct: (i / ticks) * 100,
    label: i === ticks ? 'now' : formatAgo(windowMs - (i / ticks) * windowMs),
  }))
}

function MultiSparkline({
  points,
  windowMs,
  width = 200,
  height = 52,
}: {
  points: NodeMetricRow[]
  windowMs: number
  width?: number
  height?: number
}) {
  const validMem  = points.filter((p) => p.memoryPct !== null)
  const validCpu  = points.filter((p) => p.cpuPct !== null)
  const validDisk = points.filter((p) => p.diskPct !== null)

  if (validMem.length < 2 && validCpu.length < 2) {
    return <span className="text-xs text-muted-foreground">No data for this window</span>
  }

  const now = Date.now()
  const minTs = now - windowMs
  const maxTs = now
  const tsRange = maxTs - minTs

  const toX = (ts: number) => Math.max(0, Math.min(width, ((ts - minTs) / tsRange) * width))
  const toY = (pct: number) => height - (pct / 100) * height

  const makePath = (pts: NodeMetricRow[], key: keyof NodeMetricRow) => {
    const filtered = pts.filter((p) => p[key] !== null)
    if (filtered.length < 2) return ''
    return filtered
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${toX(p.timestamp).toFixed(1)},${toY(p[key] as number).toFixed(1)}`)
      .join(' ')
  }

  const memPath  = makePath(validMem,  'memoryPct')
  const cpuPath  = makePath(validCpu,  'cpuPct')
  const diskPath = makePath(validDisk, 'diskPct')

  const ticks = tickLabels(windowMs)

  return (
    <div>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
        {/* threshold lines */}
        <line x1="0" y1={toY(80)} x2={width} y2={toY(80)} stroke="#fca5a5" strokeWidth="0.5" strokeDasharray="2,2" />
        <line x1="0" y1={toY(60)} x2={width} y2={toY(60)} stroke="#fde68a" strokeWidth="0.5" strokeDasharray="2,2" />
        {/* vertical tick guides */}
        {ticks.slice(1, -1).map((t) => (
          <line key={t.pct} x1={(t.pct / 100) * width} y1="0" x2={(t.pct / 100) * width} y2={height}
            stroke="currentColor" strokeWidth="0.3" strokeOpacity="0.15" />
        ))}
        {memPath  && <path d={memPath}  fill="none" stroke="#3b82f6" strokeWidth="1.5" strokeLinejoin="round" />}
        {cpuPath  && <path d={cpuPath}  fill="none" stroke="#22c55e" strokeWidth="1.5" strokeLinejoin="round" />}
        {diskPath && <path d={diskPath} fill="none" stroke="#f59e0b" strokeWidth="1.5" strokeLinejoin="round" />}
        {validMem.length  > 0 && <circle cx={toX(validMem.at(-1)!.timestamp)}  cy={toY(validMem.at(-1)!.memoryPct!)}  r="2" fill="#3b82f6" />}
        {validCpu.length  > 0 && <circle cx={toX(validCpu.at(-1)!.timestamp)}  cy={toY(validCpu.at(-1)!.cpuPct!)}    r="2" fill="#22c55e" />}
        {validDisk.length > 0 && <circle cx={toX(validDisk.at(-1)!.timestamp)} cy={toY(validDisk.at(-1)!.diskPct!)}  r="2" fill="#f59e0b" />}
      </svg>
      {/* X-axis tick labels */}
      <div className="relative flex justify-between text-[9px] text-muted-foreground mt-0.5">
        {ticks.map((t) => (
          <span key={t.pct} className={t.pct === 0 ? '' : t.pct === 100 ? '' : 'absolute -translate-x-1/2'}
            style={t.pct > 0 && t.pct < 100 ? { left: `${t.pct}%` } : undefined}>
            {t.label}
          </span>
        ))}
      </div>
    </div>
  )
}

export function ResourceHistoryChart({ clusterId }: { clusterId: string }) {
  const [windowHours, setWindowHours] = useState(1)
  const [series, setSeries] = useState<NodeSeries[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)

  // Auto-refresh every 2 minutes so "last 1h" always means last 1h from now
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 2 * 60 * 1000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    // Only show spinner on first load or explicit window change, not on background ticks
    if (series.length === 0) setLoading(true)
    setError('')
    const since = Date.now() - windowHours * 3_600_000
    fetch(`/api/metrics/${clusterId}?since=${since}`, { signal: controller.signal })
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
  }, [clusterId, windowHours, tick])

  const windowMs = windowHours * 3_600_000

  return (
    <div className="space-y-3">
      {/* Time window selector */}
      <div className="flex items-center gap-1.5">
        <span className="text-[10px] text-muted-foreground mr-0.5">Last</span>
        {WINDOWS.map((w) => (
          <button
            key={w.hours}
            onClick={() => setWindowHours(w.hours)}
            className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
              windowHours === w.hours
                ? 'bg-foreground text-background border-foreground'
                : 'border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            {w.label}
          </button>
        ))}
      </div>

      {loading && <p className="text-xs text-muted-foreground">Loading history...</p>}
      {error   && <p className="text-xs text-red-500">{error}</p>}

      {!loading && !error && series.length === 0 && (
        <p className="text-xs text-muted-foreground">No history yet — data accumulates every 2 min.</p>
      )}

      {!loading && !error && series.map((s) => {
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
            <MultiSparkline points={s.points} windowMs={windowMs} />
          </div>
        )
      })}

      {/* Legend */}
      {!loading && !error && series.length > 0 && (
        <div className="flex gap-4 text-[10px] text-muted-foreground pt-1 border-t border-border/50">
          <span className="flex items-center gap-1">
            <span style={{ display: 'inline-block', width: 12, height: 2, background: '#3b82f6' }} />Mem
          </span>
          <span className="flex items-center gap-1">
            <span style={{ display: 'inline-block', width: 12, height: 2, background: '#22c55e' }} />CPU
          </span>
          <span className="flex items-center gap-1">
            <span style={{ display: 'inline-block', width: 12, height: 2, background: '#f59e0b' }} />Disk
          </span>
          <span className="flex items-center gap-1">
            <span style={{ display: 'inline-block', width: 16, borderTop: '0.5px dashed #fca5a5' }} />80%
          </span>
          <span className="flex items-center gap-1">
            <span style={{ display: 'inline-block', width: 16, borderTop: '0.5px dashed #fde68a' }} />60%
          </span>
        </div>
      )}
    </div>
  )
}
