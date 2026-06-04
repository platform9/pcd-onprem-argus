'use client'
import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { AlertPanel } from './alert-panel'
import { PodTable } from './pod-table'
import { AirctlStatusPanel } from './airctl-status-panel'
import { ResourceHistoryChart } from './resource-history-chart'
import { PodDetailModal } from './pod-detail-modal'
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
  const [selectedPod, setSelectedPod] = useState<PodStatus | null>(null)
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

      <Card className="shadow-sm">
        <CardHeader className="px-4 py-2.5 bg-muted/50 border-b rounded-t-xl">
          <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Active Alerts <span className="ml-1 font-normal normal-case tracking-normal text-foreground">{snapshot.alerts.length}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 pt-3 pb-3"><AlertPanel alerts={snapshot.alerts} alertHistory={snapshot.alertHistory} /></CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader className="px-4 py-2.5 bg-muted/50 border-b rounded-t-xl">
          <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Resource History <span className="ml-1 font-normal normal-case tracking-normal text-foreground">24h</span></CardTitle>
        </CardHeader>
        <CardContent className="px-4 pt-3 pb-3"><ResourceHistoryChart clusterId={snapshot.clusterId} /></CardContent>
      </Card>

      {/* Nodes — moved below Resource History */}
      <Card className="shadow-sm">
        <CardHeader className="px-4 py-2.5 bg-muted/50 border-b rounded-t-xl">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Nodes</CardTitle>
            <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${readyNodes === snapshot.nodes.length ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
              {readyNodes}/{snapshot.nodes.length} Ready
            </span>
          </div>
        </CardHeader>
        <CardContent className="px-4 pt-3 pb-3">
          <div className="space-y-2">
            {snapshot.nodes.map((n) => {
              const isReady = n.ready
              const mem = n.memoryUsagePercent
              const cpu = n.cpuUsagePercent
              const memHigh = mem !== undefined && mem > 80
              const cpuHigh = cpu !== undefined && cpu > 80
              return (
                <div key={n.name} className={`rounded-lg border px-3 py-2.5 ${isReady ? 'border-border bg-card' : 'border-red-200 bg-red-50'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className={`h-2 w-2 rounded-full shrink-0 ${isReady ? 'bg-green-500' : 'bg-red-500'}`} />
                      <span className="text-xs font-mono font-medium truncate">{n.name}</span>
                      {n.ip && <span className="text-[10px] text-muted-foreground hidden sm:inline">{n.ip}</span>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {mem !== undefined && (
                        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${memHigh ? 'bg-orange-100 text-orange-700' : 'bg-muted text-muted-foreground'}`}>
                          MEM {mem}%
                        </span>
                      )}
                      {cpu !== undefined && (
                        <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded ${cpuHigh ? 'bg-orange-100 text-orange-700' : 'bg-muted text-muted-foreground'}`}>
                          CPU {cpu}%
                        </span>
                      )}
                      <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${isReady ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                        {isReady ? 'Ready' : 'Not Ready'}
                      </span>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader className="px-4 py-2.5 bg-muted/50 border-b rounded-t-xl">
          <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Pod Health</CardTitle>
        </CardHeader>
        <CardContent className="px-4 pt-3 pb-3"><PodTable pods={snapshot.pods} onPodClick={setSelectedPod} /></CardContent>
      </Card>

<Card className="shadow-sm">
        <CardHeader className="px-4 py-2.5 bg-muted/50 border-b rounded-t-xl">
          <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Support</CardTitle>
        </CardHeader>
        <CardContent className="px-4 pt-3 pb-3">
          <SupportBundleButton clusterId={snapshot.clusterId} />
        </CardContent>
      </Card>

      <Card className="shadow-sm">
        <CardHeader className="px-4 py-2.5 bg-muted/50 border-b rounded-t-xl">
          <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">PCD Status</CardTitle>
        </CardHeader>
        <CardContent className="px-4 pt-3 pb-3"><AirctlStatusPanel status={snapshot.airctlStatus} usingFallback={snapshot.usingFallback} /></CardContent>
      </Card>

      <PodDetailModal
        clusterId={snapshot.clusterId}
        pod={selectedPod}
        onClose={() => setSelectedPod(null)}
      />
    </div>
  )
}
