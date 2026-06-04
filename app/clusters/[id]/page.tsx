'use client'
import { use, useState, useRef, useCallback, useEffect } from 'react'
import Link from 'next/link'
import { ChevronLeft, Bell, X } from 'lucide-react'
import { useClusterStream } from '@/hooks/use-cluster-stream'
import { useAlertNotifications } from '@/hooks/use-alert-notifications'
import { HealthDashboard } from '@/components/health-dashboard'
import { ChatPanel } from '@/components/chat-panel'

const SPLIT_KEY = 'pcd_copilot_split'
const DEFAULT_SPLIT = 50
const MIN_SPLIT = 20
const MAX_SPLIT = 80

export default function ClusterDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { snapshot, badge, connected } = useClusterStream(id)
  const { unreadAlerts, clearUnread } = useAlertNotifications(snapshot?.alerts)
  const [bellOpen, setBellOpen] = useState(false)

  const [activeTab, setActiveTab] = useState<'dashboard' | 'chat'>('dashboard')
  const [splitPct, setSplitPct] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_SPLIT
    return parseFloat(localStorage.getItem(SPLIT_KEY) ?? String(DEFAULT_SPLIT))
  })
  const dragging = useRef(false)
  const containerRef = useRef<HTMLDivElement>(null)

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    dragging.current = true
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
  }, [])

  const onMouseMove = useCallback((e: MouseEvent) => {
    if (!dragging.current || !containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const pct = Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, ((e.clientX - rect.left) / rect.width) * 100))
    setSplitPct(pct)
  }, [])

  const onMouseUp = useCallback(() => {
    if (!dragging.current) return
    dragging.current = false
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
    setSplitPct((prev) => {
      localStorage.setItem(SPLIT_KEY, String(prev))
      return prev
    })
  }, [])

  useEffect(() => {
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
    }
  }, [onMouseMove, onMouseUp])

  return (
    <div className="h-screen flex flex-col">
      <header className="border-b px-4 py-2 flex items-center gap-3 shrink-0">
        <Link href="/" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors">
          <ChevronLeft className="h-4 w-4" />Clusters
        </Link>
        <h1 className="font-semibold">Cluster Detail</h1>
        {!connected && <span className="text-xs text-muted-foreground">Reconnecting...</span>}
        <div className="ml-auto relative">
          <button
            onClick={() => setBellOpen((v) => !v)}
            className="relative p-1.5 rounded-md hover:bg-muted transition-colors"
            aria-label="Notifications"
          >
            <Bell className="h-4 w-4" />
            {unreadAlerts.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center px-0.5">
                {unreadAlerts.length > 9 ? '9+' : unreadAlerts.length}
              </span>
            )}
          </button>
          {bellOpen && (
            <div className="absolute right-0 top-full mt-1 w-80 bg-popover border rounded-lg shadow-lg z-50">
              <div className="flex items-center justify-between px-3 py-2 border-b">
                <span className="text-xs font-semibold">New Alerts {unreadAlerts.length > 0 && `(${unreadAlerts.length})`}</span>
                <div className="flex items-center gap-2">
                  {unreadAlerts.length > 0 && (
                    <button onClick={clearUnread} className="text-[10px] text-muted-foreground hover:text-foreground underline underline-offset-2">
                      Clear
                    </button>
                  )}
                  <button onClick={() => setBellOpen(false)} className="text-muted-foreground hover:text-foreground">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <div className="max-h-72 overflow-y-auto">
                {unreadAlerts.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-4">No new alerts since page load</p>
                ) : (
                  unreadAlerts.map((a, i) => (
                    <div key={i} className="px-3 py-2 border-b last:border-0 text-xs">
                      <span className={`font-medium ${a.severity === 'red' ? 'text-red-600' : 'text-yellow-600'}`}>
                        [{a.severity}]
                      </span>{' '}
                      {a.message}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      {!snapshot ? (
        <div className="flex-1 flex items-center justify-center text-muted-foreground">
          <div className="text-center">
            <p className="text-lg">Connecting to cluster...</p>
            <p className="text-sm mt-1">Fetching cluster health — this may take a few seconds</p>
          </div>
        </div>
      ) : (
        <>
          {/* Mobile tab bar — hidden on md+ */}
          <div className="flex md:hidden border-b shrink-0">
            {(['dashboard', 'chat'] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`flex-1 py-2.5 text-sm font-medium capitalize transition-colors ${
                  activeTab === tab
                    ? 'border-b-2 border-primary text-primary'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {tab === 'dashboard' ? 'Dashboard' : 'AI Chat'}
              </button>
            ))}
          </div>

          {/* Desktop: draggable split. Mobile: single active panel. */}
          <div ref={containerRef} className="flex-1 flex overflow-hidden">
            <div
              className={`overflow-y-auto p-4 ${activeTab === 'dashboard' ? 'flex-1 md:flex-none' : 'hidden md:block'}`}
              style={{ width: typeof window !== 'undefined' && window.innerWidth >= 768 ? `${splitPct}%` : undefined }}
            >
              <HealthDashboard snapshot={snapshot} badge={badge} connected={connected} />
            </div>

            {/* Drag handle — desktop only */}
            <div
              onMouseDown={onMouseDown}
              className="hidden md:block w-1 shrink-0 bg-border hover:bg-primary/40 cursor-col-resize transition-colors active:bg-primary/60"
            />

            <div
              className={`flex flex-col overflow-hidden ${activeTab === 'chat' ? 'flex-1 md:flex-none' : 'hidden md:flex'}`}
              style={{ width: typeof window !== 'undefined' && window.innerWidth >= 768 ? `${100 - splitPct}%` : undefined }}
            >
              <ChatPanel clusterId={id} snapshot={snapshot} />
            </div>
          </div>
        </>
      )}
    </div>
  )
}
