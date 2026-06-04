import { NextRequest } from 'next/server'
import { NodeSSH } from 'node-ssh'
import { tmpdir } from 'os'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { promises as fs } from 'fs'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'

const BUNDLE_REMOTE_PATH = '/tmp/supportbundle.tgz'

function getAppSecret(): string {
  const secret = process.env.APP_SECRET
  if (!secret) throw new Error('APP_SECRET environment variable is required')
  return secret
}

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string; node_ips: string }
type KeyRow = { encrypted_key: string }

export async function GET(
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

  const localPath = join(tmpdir(), `supportbundle-${randomUUID()}.tgz`)

  for (const ip of nodeIps) {
    const ssh = new NodeSSH()
    try {
      await ssh.connect({ host: ip, username: cluster.ssh_user, privateKey, readyTimeout: 15_000 })
      await ssh.getFile(localPath, BUNDLE_REMOTE_PATH)
      ssh.dispose()

      const data = await fs.readFile(localPath)
      await fs.unlink(localPath).catch(() => {})

      return new Response(data, {
        headers: {
          'Content-Type': 'application/gzip',
          'Content-Disposition': `attachment; filename="supportbundle-${clusterId}.tgz"`,
          'Content-Length': String(data.byteLength),
        },
      })
    } catch {
      ssh.dispose()
      await fs.unlink(localPath).catch(() => {})
    }
  }

  return Response.json(
    { error: 'Support bundle not found on any cluster node. Generate one first.' },
    { status: 404 }
  )
}
