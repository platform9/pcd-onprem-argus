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
  HIGH_CPU: 'High CPU Usage',
  HIGH_DISK: 'High Disk Usage',
  MEMORY_TREND: 'Memory Rising',
  CPU_TREND: 'CPU Sustained High',
  HIGH_POD_MEMORY: 'High Pod Memory',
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
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`
  const minutes = Math.floor(ms / 60000)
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
  const [expandedHistory, setExpandedHistory] = useState<Set<string>>(new Set())
  const [showAllHistory, setShowAllHistory] = useState(false)
  const toggleHistory = (id: string) =>
    setExpandedHistory((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n })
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
          <ul className="space-y-1">
            {alertHistory.slice(0, showAllHistory ? undefined : 4).map((incident) => {
              const isOpen = expandedHistory.has(incident.id)
              return (
                <li key={incident.id}>
                  <button
                    onClick={() => toggleHistory(incident.id)}
                    className="w-full flex items-start gap-2 rounded px-1 py-1 hover:bg-muted/50 transition-colors text-left"
                  >
                    <span className="text-green-500 text-xs mt-0.5 shrink-0">✓</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-foreground">
                        {TYPE_LABELS[incident.type] ?? incident.type}
                        <span className="text-muted-foreground ml-1">· {incident.entity.replace(/^(pod|node|region):/, '')}</span>
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        lasted {formatDuration(incident.durationMs)} · resolved {formatTime(incident.resolvedAt)}
                      </p>
                    </div>
                    <span className="text-[10px] text-muted-foreground shrink-0 mt-0.5">{isOpen ? '▲' : '▼'}</span>
                  </button>
                  {isOpen && (
                    <div className="ml-5 mb-1 px-2 py-1.5 rounded bg-muted/40 text-[10px] text-muted-foreground space-y-0.5">
                      <p>Fired: {formatTime(incident.firedAt)}</p>
                      <p>Resolved: {formatTime(incident.resolvedAt)}</p>
                      <p>Duration: {formatDuration(incident.durationMs)}</p>
                      <p className="font-mono break-all">{incident.entity}</p>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          {alertHistory.length > 4 && (
            <button
              onClick={() => setShowAllHistory((v) => !v)}
              className="text-[10px] text-muted-foreground hover:text-foreground underline underline-offset-2 mt-1.5"
            >
              {showAllHistory ? 'Show less' : `+ ${alertHistory.length - 4} older resolved`}
            </button>
          )}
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
