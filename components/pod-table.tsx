import type { PodStatus } from '@/types'

const STATUS_COLORS: Record<string, string> = {
  Running: 'bg-green-100 text-green-800',
  CrashLoopBackOff: 'bg-red-100 text-red-800',
  Error: 'bg-red-100 text-red-800',
  Pending: 'bg-yellow-100 text-yellow-800',
  Completed: 'bg-gray-100 text-gray-600',
  Succeeded: 'bg-gray-100 text-gray-600',
}

export function PodTable({ pods }: { pods: PodStatus[] }) {
  const unhealthy = pods.filter((p) => !['Running', 'Completed', 'Succeeded'].includes(p.status))
  const displayed = unhealthy.length > 0 ? unhealthy : pods.slice(0, 20)

  return (
    <div className="overflow-x-auto">
      {unhealthy.length > 0 && (
        <p className="text-xs text-muted-foreground mb-2">Showing {unhealthy.length} unhealthy pods</p>
      )}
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
          {displayed.map((pod) => (
            <tr key={`${pod.namespace}/${pod.name}`} className="border-b hover:bg-muted/50">
              <td className="py-1 pr-2 font-mono max-w-xs truncate">{pod.name}</td>
              <td className="py-1 pr-2 text-muted-foreground">{pod.namespace}</td>
              <td className="py-1 pr-2">
                <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${STATUS_COLORS[pod.status] ?? 'bg-gray-100'}`}>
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
  )
}
