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
            Nodes <span className="ml-1 font-normal normal-case tracking-normal text-foreground">{readyNodes}/{snapshot.nodes.length} Ready</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 pt-3 pb-3">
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
