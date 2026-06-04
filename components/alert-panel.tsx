import { Badge } from '@/components/ui/badge'
import type { Alert } from '@/types'

export function AlertPanel({ alerts }: { alerts: Alert[] }) {
  if (alerts.length === 0) {
    return (
      <div className="rounded-lg border p-4 bg-green-50">
        <p className="text-sm text-green-700 font-medium">All systems healthy</p>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      {alerts.map((alert) => (
        <div
          key={alert.id}
          className={`rounded-lg border p-3 ${alert.severity === 'red' ? 'bg-red-50 border-red-200' : 'bg-orange-50 border-orange-200'}`}
        >
          <div className="flex items-start gap-2">
            <Badge variant={alert.severity === 'red' ? 'destructive' : 'secondary'} className="mt-0.5">
              {alert.type}
            </Badge>
            <p className="text-sm">{alert.message}</p>
          </div>
        </div>
      ))}
    </div>
  )
}
