'use client'
import { use } from 'react'
import Link from 'next/link'
import { useClusterStream } from '@/hooks/use-cluster-stream'
import { HealthDashboard } from '@/components/health-dashboard'
import { ChatPanel } from '@/components/chat-panel'
import { Button } from '@/components/ui/button'

export default function ClusterDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const { snapshot, badge, connected } = useClusterStream(id)

  return (
    <div className="h-screen flex flex-col">
      <header className="border-b px-4 py-2 flex items-center gap-3">
        <Link href="/">
          <Button variant="ghost" size="sm">← Back</Button>
        </Link>
        <h1 className="font-semibold">Cluster Detail</h1>
        {!connected && <span className="text-xs text-muted-foreground">Reconnecting...</span>}
      </header>

      {!snapshot ? (
        <div className="flex-1 flex items-center justify-center text-muted-foreground">
          <div className="text-center">
            <p className="text-lg">Connecting to cluster...</p>
            <p className="text-sm mt-1">Running initial health check via SSH</p>
          </div>
        </div>
      ) : (
        <div className="flex-1 grid grid-cols-2 overflow-hidden">
          <div className="overflow-y-auto p-4">
            <HealthDashboard snapshot={snapshot} badge={badge} connected={connected} />
          </div>
          <div className="flex flex-col overflow-hidden">
            <ChatPanel clusterId={id} snapshot={snapshot} />
          </div>
        </div>
      )}
    </div>
  )
}
