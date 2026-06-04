import { NextRequest } from 'next/server'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { runSingleCommand } from '@/lib/ssh'

function getAppSecret(): string {
  const secret = process.env.APP_SECRET
  if (!secret) throw new Error('APP_SECRET environment variable is required')
  return secret
}

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string; node_ips: string }
type KeyRow = { encrypted_key: string }

const SUPPORT_BUNDLE_CMD =
  'export KUBECONFIG=/etc/rancher/k3s/k3s.yaml && /opt/pf9/airctl/airctl --config /opt/pf9/airctl/conf/airctl-config.yaml gen-support-bundle 2>&1'

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params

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

  for (const ip of nodeIps) {
    try {
      const result = await runSingleCommand(ip, cluster.ssh_user, privateKey, SUPPORT_BUNDLE_CMD)
      const output = (result.stdout + result.stderr).trim()
      return Response.json({ output, node: ip })
    } catch { /* try next node */ }
  }

  return Response.json({ error: 'Could not connect to any cluster node' }, { status: 503 })
}
