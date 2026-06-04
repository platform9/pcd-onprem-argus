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
