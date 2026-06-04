'use client'
import { useState, useEffect, useRef } from 'react'
import type { ClusterSnapshot, HealthBadge } from '@/types'

export function getBadgeFromSnapshot(snapshot: ClusterSnapshot): HealthBadge {
  if (snapshot.connectionError) return 'Unknown'
  const hasRed = snapshot.alerts.some((a) => a.severity === 'red')
  const hasOrange = snapshot.alerts.some((a) => a.severity === 'orange')
  if (hasRed) return 'Critical'
  if (hasOrange) return 'Degraded'
  return 'Healthy'
}

export function useClusterStream(clusterId: string) {
  const [snapshot, setSnapshot] = useState<ClusterSnapshot | null>(null)
  const [badge, setBadge] = useState<HealthBadge>('Unknown')
  const [connected, setConnected] = useState(false)
  const esRef = useRef<EventSource | null>(null)

  useEffect(() => {
    const es = new EventSource(`/api/stream/${clusterId}`)
    esRef.current = es

    es.onopen = () => setConnected(true)
    es.onmessage = (e) => {
      const snap: ClusterSnapshot = JSON.parse(e.data)
      setSnapshot(snap)
      setBadge(getBadgeFromSnapshot(snap))
    }
    es.onerror = () => {
      setConnected(false)
      es.close()
      // Reconnect after 5s
      setTimeout(() => {
        esRef.current = new EventSource(`/api/stream/${clusterId}`)
      }, 5000)
    }

    return () => es.close()
  }, [clusterId])

  return { snapshot, badge, connected }
}
