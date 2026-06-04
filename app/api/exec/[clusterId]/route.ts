import { NextRequest, NextResponse } from 'next/server'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { runSingleCommand, isCommandAllowed, normalizeCommand } from '@/lib/ssh'

function getAppSecret(): string {
  const secret = process.env.APP_SECRET
  if (!secret) throw new Error('APP_SECRET environment variable is required')
  return secret
}

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string }
type KeyRow = { encrypted_key: string }

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params

  let body: { command?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { command } = body

  if (typeof command !== 'string' || !isCommandAllowed(command)) {
    return NextResponse.json({ error: 'Command not allowed' }, { status: 403 })
  }

  const cluster = db.prepare('SELECT * FROM clusters WHERE id = ?').get(clusterId) as ClusterRow | undefined
  if (!cluster) {
    return NextResponse.json({ error: 'Cluster not found' }, { status: 404 })
  }

  const keyRow = db.prepare('SELECT encrypted_key FROM ssh_keys WHERE id = ?').get(cluster.ssh_key_id) as KeyRow | undefined
  if (!keyRow) {
    return NextResponse.json({ error: 'SSH key not found' }, { status: 404 })
  }

  const privateKey = decrypt(keyRow.encrypted_key, getAppSecret())

  try {
    const result = await runSingleCommand(cluster.ip, cluster.ssh_user, privateKey, normalizeCommand(command))
    return NextResponse.json({ stdout: result.stdout, stderr: result.stderr })
  } catch (err) {
    return NextResponse.json(
      { error: 'SSH command failed', detail: err instanceof Error ? err.message : String(err) },
      { status: 502 }
    )
  }
}
