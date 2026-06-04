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
                      title={`Click to inspect ${pod.name}`}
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
