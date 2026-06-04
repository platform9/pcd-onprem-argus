'use client'
import { useState, useEffect } from 'react'
import Link from 'next/link'
import { ClusterCard } from '@/components/cluster-card'
import { AddClusterModal } from '@/components/add-cluster-modal'
import type { ClusterWithHealth } from '@/types'

// Raw shape returned by GET /api/clusters (SQLite snake_case columns)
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
    <div className="max-w-5xl mx-auto p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">PCD Cluster Copilot</h1>
        <div className="flex gap-2">
          <Link href="/settings">
            <button className="text-sm text-muted-foreground underline">Settings</button>
          </Link>
          <AddClusterModal sshKeys={sshKeys} onAdd={handleAdd} />
        </div>
      </div>

      {loading ? (
        <div className="text-center py-20 text-muted-foreground">
          <p className="text-sm">Loading clusters...</p>
        </div>
      ) : clusters.length === 0 ? (
        <div className="text-center py-20 text-muted-foreground">
          <p className="text-lg">No clusters yet.</p>
          <p className="text-sm mt-2">Add a cluster to start monitoring.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {clusters.map((c) => (
            <ClusterCard key={c.id} cluster={c} onDelete={handleDelete} />
          ))}
        </div>
      )}
    </div>
  )
}
