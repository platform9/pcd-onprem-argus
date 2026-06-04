'use client'
import { useEffect, useRef, useState } from 'react'
import type { Alert } from '@/types'

// Stable identity for an alert across polls (IDs are random UUIDs regenerated each poll)
function alertKey(a: Alert) { return `${a.type}:${a.message}` }

export function useAlertNotifications(alerts: Alert[] | undefined) {
  const prevKeys = useRef<Set<string>>(new Set())
  const initialized = useRef(false)
  const [unreadAlerts, setUnreadAlerts] = useState<Alert[]>([])

  useEffect(() => {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      Notification.requestPermission()
    }
  }, [])

  useEffect(() => {
    if (!alerts) return

    const currentKeys = new Set(alerts.map(alertKey))
    const newAlerts = alerts.filter((a) => !prevKeys.current.has(alertKey(a)))
    prevKeys.current = currentKeys

    if (!initialized.current) { initialized.current = true; return }
    if (newAlerts.length === 0) return

    for (const alert of newAlerts) {
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        new Notification('PCD Onprem Sherlock — New Alert', { body: alert.message, icon: '/favicon.ico' })
      }
    }
    setUnreadAlerts((prev) => [...newAlerts, ...prev].slice(0, 20))
  }, [alerts])

  const clearUnread = () => setUnreadAlerts([])
  return { unreadAlerts, clearUnread }
}
