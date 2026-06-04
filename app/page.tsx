'use client'
import { useState, useEffect } from 'react'
import Link from 'next/link'
import { Server, Settings, Plus, Activity } from 'lucide-react'
import { ClusterCard } from '@/components/cluster-card'
import { AddClusterModal } from '@/components/add-cluster-modal'
import { Button } from '@/components/ui/button'
import type { ClusterWithHealth } from '@/types'

type ClusterRow = {
  id: string
  name: string
  ip: string
  ssh_user: string
  ssh_key_id: string
  created_at: number
}

function rowToClusterWithHealth(row: ClusterRow): ClusterWithHealth {
  return {
    id: row.id,
    name: row.name,
    ip: row.ip,
    sshUser: row.ssh_user,
    sshKeyId: row.ssh_key_id,
    createdAt: row.created_at,
    badge: 'Unknown',
  }
}

export default function DashboardPage() {
  const [clusters, setClusters] = useState<ClusterWithHealth[]>([])
  const [sshKeys, setSshKeys] = useState<{ id: string; name: string }[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    Promise.all([
      fetch('/api/clusters').then((r) => r.json()).then((data: ClusterRow[]) => setClusters(data.map(rowToClusterWithHealth))).catch(() => {}),
      fetch('/api/keys').then((r) => r.json()).then(setSshKeys).catch(() => {}),
    ]).finally(() => setLoading(false))
  }, [])

  const handleAdd = async (data: { name: string; ip: string; sshUser: string; sshKeyId: string }) => {
    const res = await fetch('/api/clusters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    })
    if (!res.ok) throw new Error(`Failed to add cluster (${res.status})`)
    const newCluster: { id: string; name: string; ip: string } = await res.json()
    setClusters((prev) => [
      ...prev,
      {
        id: newCluster.id,
        name: newCluster.name,
        ip: newCluster.ip,
        sshUser: data.sshUser,
        sshKeyId: data.sshKeyId,
        createdAt: Date.now(),
        badge: 'Unknown' as const,
      },
    ])
  }

  const handleDelete = async (id: string) => {
    const res = await fetch(`/api/clusters/${id}`, { method: 'DELETE' })
    if (res.ok) {
      setClusters((prev) => prev.filter((c) => c.id !== id))
    }
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Top nav */}
      <header className="border-b bg-card">
        <div className="max-w-6xl mx-auto px-6 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-5 w-5 text-primary" />
            <div>
              <span className="font-semibold text-base tracking-tight">PCD Onprem Argus</span>
              <p className="text-[10px] text-muted-foreground leading-none mt-0.5 tracking-wide italic">Always watching, always thinking</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/settings">
              <Button variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
                <Settings className="h-4 w-4" />
                Settings
              </Button>
            </Link>
            <AddClusterModal sshKeys={sshKeys} onAdd={handleAdd} />
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-8">
        {loading ? (
          <div className="flex items-center justify-center h-64 text-muted-foreground text-sm">
            Loading clusters...
          </div>
        ) : clusters.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-[60vh] gap-6 text-center">
            <div className="rounded-full bg-muted p-5">
              <Server className="h-10 w-10 text-muted-foreground" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-xl font-semibold">No clusters connected</h2>
              <p className="text-sm text-muted-foreground max-w-xs">
                Add a PCD cluster to start monitoring health and get AI-powered diagnostics.
              </p>
            </div>
            <div className="flex flex-col items-center gap-2">
              <AddClusterModal sshKeys={sshKeys} onAdd={handleAdd} />
              {sshKeys.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  No SSH keys yet —{' '}
                  <Link href="/settings" className="underline underline-offset-2 hover:text-foreground">
                    add one in Settings
                  </Link>{' '}
                  first.
                </p>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-sm font-medium text-muted-foreground uppercase tracking-wide">
                {clusters.length} cluster{clusters.length !== 1 ? 's' : ''}
              </h2>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {clusters.map((c) => (
                <ClusterCard key={c.id} cluster={c} onDelete={handleDelete} />
              ))}
            </div>
          </>
        )}
      </main>
    </div>
  )
}
