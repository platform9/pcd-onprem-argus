'use client'
import { useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { KubeEvent, PodStatus } from '@/types'

type Tab = 'events' | 'describe' | 'logs'

type Props = {
  clusterId: string
  pod: PodStatus | null
  onClose: () => void
}

const KUBECTL = 'sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml'

async function fetchEvents(clusterId: string, pod: PodStatus, signal: AbortSignal): Promise<KubeEvent[]> {
  const res = await fetch(
    `/api/events/${clusterId}?pod=${encodeURIComponent(pod.name)}&namespace=${encodeURIComponent(pod.namespace)}`,
    { signal }
  )
  const data = await res.json()
  if (data.error) throw new Error(data.error)
  return data.events ?? []
}

async function fetchExec(clusterId: string, command: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(`/api/exec/${clusterId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ command }),
    signal,
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`)
  return (data.stdout || data.stderr || '(no output)').trim()
}

function EventsPane({ clusterId, pod }: { clusterId: string; pod: PodStatus }) {
  const [events, setEvents] = useState<KubeEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError('')
    fetchEvents(clusterId, pod, controller.signal)
      .then(setEvents)
      .catch((e) => { if (e.name !== 'AbortError') setError(e.message) })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [clusterId, pod.name, pod.namespace])

  if (loading) return <p className="text-sm text-muted-foreground py-6 text-center">Fetching events...</p>
  if (error) return <p className="text-sm text-red-600 py-4">{error}</p>
  if (events.length === 0) return <p className="text-sm text-muted-foreground py-6 text-center">No events found.</p>

  const eventsText = events
    .map((ev) => `[${ev.type}] ${ev.reason} (×${ev.count}) ${ev.lastTimestamp ? new Date(ev.lastTimestamp).toLocaleString() : ''}\n${ev.message}`)
    .join('\n\n')

  return (
    <div className="space-y-2">
      <div className="flex justify-end"><CopyButton text={eventsText} /></div>
      <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className="text-muted-foreground border-b">
            <th className="text-left py-1 pr-3 font-medium">Type</th>
            <th className="text-left py-1 pr-3 font-medium">Reason</th>
            <th className="text-left py-1 pr-3 font-medium">Count</th>
            <th className="text-left py-1 pr-3 font-medium">Last Seen</th>
            <th className="text-left py-1 font-medium">Message</th>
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
              <td className="py-1.5 text-muted-foreground">{ev.message}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <button
      onClick={copy}
      className="text-[10px] px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground hover:border-foreground/40 transition-colors"
    >
      {copied ? 'Copied!' : 'Copy'}
    </button>
  )
}

function TextPane({ clusterId, command }: { clusterId: string; command: string }) {
  const [text, setText] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setError('')
    fetchExec(clusterId, command, controller.signal)
      .then(setText)
      .catch((e) => { if (e.name !== 'AbortError') setError(e.message) })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [clusterId, command])

  if (loading) return <p className="text-sm text-muted-foreground py-6 text-center">Loading...</p>
  if (error) return <p className="text-sm text-red-600 py-4">{error}</p>
  return (
    <div className="flex flex-col h-full gap-2">
      <div className="flex justify-end"><CopyButton text={text} /></div>
      <pre className="text-xs font-mono whitespace-pre-wrap break-words bg-muted/40 rounded p-3 flex-1 overflow-auto">
        {text}
      </pre>
    </div>
  )
}

export function PodDetailModal({ clusterId, pod, onClose }: Props) {
  const [activeTab, setActiveTab] = useState<Tab | null>(null)
  const prevPodKey = useRef('')

  // Reset when a different pod is opened
  useEffect(() => {
    const key = pod ? `${pod.namespace}/${pod.name}` : ''
    if (key !== prevPodKey.current) {
      prevPodKey.current = key
      setActiveTab(null)
    }
  }, [pod])

  const describeCmd = pod ? `${KUBECTL} describe pod ${pod.name} -n ${pod.namespace}` : ''
  const logsCmd     = pod ? `${KUBECTL} logs ${pod.name} -n ${pod.namespace} --tail=300` : ''

  const tabs: { id: Tab; label: string }[] = [
    { id: 'events',   label: 'Events'   },
    { id: 'describe', label: 'Describe' },
    { id: 'logs',     label: 'Logs'     },
  ]

  return (
    <Dialog open={pod !== null} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="flex flex-col overflow-hidden p-0"
        style={{ width: 'min(92vw, 1100px)', maxWidth: 'none', height: '85vh', maxHeight: '85vh' }}>

        {/* Header */}
        <DialogHeader className="px-5 pt-5 pb-3 border-b shrink-0">
          <DialogTitle className="text-sm font-mono break-all leading-snug">
            {pod?.name}
            <span className="text-muted-foreground font-normal ml-1.5 font-sans text-xs">
              {pod?.namespace}
            </span>
          </DialogTitle>
        </DialogHeader>

        {/* Action buttons */}
        <div className="flex gap-2 px-5 py-3 border-b shrink-0 bg-muted/20">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`px-4 py-1.5 rounded text-xs font-medium border transition-colors ${
                activeTab === t.id
                  ? 'bg-foreground text-background border-foreground'
                  : 'border-border text-muted-foreground hover:text-foreground hover:border-foreground/40'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-auto min-h-0 p-4">
          {activeTab === null && (
            <p className="text-sm text-muted-foreground text-center mt-12">
              Select an action above to inspect this pod.
            </p>
          )}
          {pod && activeTab === 'events'   && <EventsPane clusterId={clusterId} pod={pod} />}
          {pod && activeTab === 'describe' && <TextPane   clusterId={clusterId} command={describeCmd} />}
          {pod && activeTab === 'logs'     && <TextPane   clusterId={clusterId} command={logsCmd} />}
        </div>

      </DialogContent>
    </Dialog>
  )
}
