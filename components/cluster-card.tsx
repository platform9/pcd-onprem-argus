import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { ClusterWithHealth, HealthBadge } from '@/types'

const BADGE_COLORS: Record<HealthBadge, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  Healthy: 'default',
  Degraded: 'secondary',
  Critical: 'destructive',
  Unknown: 'outline',
}

type Props = {
  cluster: ClusterWithHealth
  onDelete: (id: string) => void
}

export function ClusterCard({ cluster, onDelete }: Props) {
  return (
    <Card className="hover:shadow-md transition-shadow">
      <CardHeader className="flex flex-row items-start justify-between pb-2">
        <CardTitle className="text-lg">{cluster.name}</CardTitle>
        {cluster.badge !== 'Unknown' && (
          <Badge variant={BADGE_COLORS[cluster.badge]}>{cluster.badge}</Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{cluster.ip}</p>
        {cluster.lastChecked && (
          <p className="text-xs text-muted-foreground">
            Last checked: {new Date(cluster.lastChecked).toLocaleTimeString()}
          </p>
        )}
        <div className="flex gap-2">
          <Link href={`/clusters/${cluster.id}`} className="flex-1">
            <Button className="w-full" size="sm">View Details</Button>
          </Link>
          <Button variant="outline" size="sm" onClick={() => onDelete(cluster.id)}>Remove</Button>
        </div>
      </CardContent>
    </Card>
  )
}
