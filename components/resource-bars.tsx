import type { NodeStatus } from '@/types'

export function ResourceBars({ nodes }: { nodes: NodeStatus[] }) {
  const withMetrics = nodes.filter((n) => n.memoryUsagePercent !== undefined)

  if (withMetrics.length === 0) {
    return <p className="text-sm text-muted-foreground">Memory metrics unavailable (metrics-server not running)</p>
  }

  return (
    <div className="space-y-3">
      {withMetrics.map((node) => {
        const pct = node.memoryUsagePercent!
        const color = pct > 85 ? 'bg-red-500' : pct > 70 ? 'bg-orange-400' : 'bg-green-500'
        return (
          <div key={node.name}>
            <div className="flex justify-between text-xs mb-1">
              <span className="font-mono">{node.name}</span>
              <span className={pct > 85 ? 'text-red-600 font-medium' : ''}>{pct}% memory</span>
            </div>
            <div className="h-2 bg-muted rounded-full overflow-hidden">
              <div className={`h-full ${color} transition-all`} style={{ width: `${pct}%` }} />
            </div>
          </div>
        )
      })}
    </div>
  )
}
