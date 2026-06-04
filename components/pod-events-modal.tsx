'use client'
import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { KubeEvent, PodStatus } from '@/types'

type Props = {
  clusterId: string
  pod: PodStatus | null
  onClose: () => void
}

export function PodEventsModal({ clusterId, pod, onClose }: Props) {
  const [events, setEvents] = useState<KubeEvent[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!pod) { setEvents([]); setError(''); return }
    const controller = new AbortController()
    setLoading(true)
    setError('')
    fetch(
      `/api/events/${clusterId}?pod=${encodeURIComponent(pod.name)}&namespace=${encodeURIComponent(pod.namespace)}`,
      { signal: controller.signal }
    )
      .then((r) => r.json())
      .then((data) => {
        if (data.error) { setError(data.error); return }
        setEvents(data.events ?? [])
      })
      .catch((err) => { if (err.name !== 'AbortError') setError('Network error') })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [clusterId, pod?.name, pod?.namespace])

  return (
    <Dialog open={pod !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-sm font-mono break-all">
            Events: {pod?.name}
            <span className="text-muted-foreground font-normal ml-1">({pod?.namespace})</span>
          </DialogTitle>
        </DialogHeader>

        {loading && <p className="text-sm text-muted-foreground py-4">Fetching events...</p>}
        {error && <p className="text-sm text-red-600 py-4">{error}</p>}

        {!loading && !error && events.length === 0 && (
          <p className="text-sm text-muted-foreground py-4">No events found for this pod.</p>
        )}

        {!loading && events.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-muted-foreground border-b">
                  <th className="text-left py-1 pr-3">Type</th>
                  <th className="text-left py-1 pr-3">Reason</th>
                  <th className="text-left py-1 pr-3">Count</th>
                  <th className="text-left py-1 pr-3">Last Seen</th>
                  <th className="text-left py-1">Message</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev, i) => (
                  <tr key={i} className="border-b hover:bg-muted/30">
                    <td className="py-1.5 pr-3">
                      <span className={`px-1.5 py-0.5 rounded text-xs font-medium ${
                        ev.type === 'Warning' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-700'
                      }`}>
                        {ev.type}
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 font-medium">{ev.reason}</td>
                    <td className="py-1.5 pr-3">{ev.count}</td>
                    <td className="py-1.5 pr-3 text-muted-foreground whitespace-nowrap">
                      {ev.lastTimestamp ? new Date(ev.lastTimestamp).toLocaleTimeString() : '—'}
                    </td>
                    <td className="py-1.5 text-muted-foreground max-w-xs">{ev.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
