import { NextRequest } from 'next/server'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { runSingleCommand } from '@/lib/ssh'
import type { KubeEvent } from '@/types'

function getAppSecret(): string {
  const secret = process.env.APP_SECRET
  if (!secret) throw new Error('APP_SECRET environment variable is required')
  return secret
}

// Validates a k8s resource name: alphanumeric, hyphens, dots — no shell metacharacters
const K8S_NAME_RE = /^[a-z0-9][a-z0-9\-\.]{0,252}$/i

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string; node_ips: string }
type KeyRow = { encrypted_key: string }

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params
  const pod = req.nextUrl.searchParams.get('pod') ?? ''
  const namespace = req.nextUrl.searchParams.get('namespace') ?? ''

  if (!K8S_NAME_RE.test(pod) || !K8S_NAME_RE.test(namespace)) {
    return Response.json({ error: 'Invalid pod or namespace name' }, { status: 400 })
  }

  const cluster = db.prepare('SELECT * FROM clusters WHERE id = ?').get(clusterId) as ClusterRow | undefined
  if (!cluster) return Response.json({ error: 'Cluster not found' }, { status: 404 })

  const keyRow = db.prepare('SELECT encrypted_key FROM ssh_keys WHERE id = ?').get(cluster.ssh_key_id) as KeyRow | undefined
  if (!keyRow) return Response.json({ error: 'SSH key not found' }, { status: 404 })

  const privateKey = decrypt(keyRow.encrypted_key, getAppSecret())

  const nodeIps: string[] = (() => {
    try {
      const parsed: string[] = JSON.parse(cluster.node_ips || '[]')
      if (!parsed.includes(cluster.ip)) parsed.unshift(cluster.ip)
      return parsed.length ? parsed : [cluster.ip]
    } catch { return [cluster.ip] }
  })()

  const command = `sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml get events -n ${namespace} --field-selector=involvedObject.name=${pod} --sort-by=.lastTimestamp -o json 2>&1`

  let output = ''
  for (const ip of nodeIps) {
    try {
      const result = await runSingleCommand(ip, cluster.ssh_user, privateKey, command)
      output = result.stdout || result.stderr || ''
      break
    } catch { /* try next */ }
  }

  if (!output) {
    return Response.json({ error: 'Could not connect to any cluster node' }, { status: 503 })
  }

  try {
    const data = JSON.parse(output)
    const events: KubeEvent[] = (data.items ?? []).map((ev: any) => ({
      type: ev.type ?? 'Unknown',
      reason: ev.reason ?? '',
      message: ev.message ?? '',
      count: ev.count ?? 1,
      lastTimestamp: ev.lastTimestamp ?? ev.eventTime ?? '',
    }))
    return Response.json({ events })
  } catch {
    // kubectl returned non-JSON (error message)
    return Response.json({ error: output.slice(0, 200) }, { status: 500 })
  }
}
