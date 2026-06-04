import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { AlertPanel } from './alert-panel'
import { PodTable } from './pod-table'
import { ResourceBars } from './resource-bars'
import { AirctlStatusPanel } from './airctl-status-panel'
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
      <div className="flex items-center gap-3">
        <Badge variant={BADGE_VARIANTS[badge]} className="text-sm px-3 py-1">{badge}</Badge>
        <span className="text-xs text-muted-foreground">
          {connected ? `Updated ${new Date(snapshot.timestamp).toLocaleTimeString()}` : 'Reconnecting...'}
        </span>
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
        <CardHeader className="pb-2"><CardTitle className="text-sm">Resource Usage</CardTitle></CardHeader>
        <CardContent><ResourceBars nodes={snapshot.nodes} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Pod Health</CardTitle></CardHeader>
        <CardContent><PodTable pods={snapshot.pods} /></CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">PCD Status</CardTitle></CardHeader>
        <CardContent><AirctlStatusPanel status={snapshot.airctlStatus} hostStatus={snapshot.hostStatus} /></CardContent>
      </Card>
    </div>
  )
}
