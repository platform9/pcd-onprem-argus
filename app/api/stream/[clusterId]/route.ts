import { NextRequest } from 'next/server'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { buildSnapshot } from '@/lib/health'
import type { ClusterSnapshot } from '@/types'

const POLL_INTERVAL_MS = 30_000

if (!process.env.APP_SECRET) {
  throw new Error('APP_SECRET environment variable is required. Set it in .env.local for development.')
}
const APP_SECRET = process.env.APP_SECRET

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string }
type KeyRow = { encrypted_key: string }

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params

  const cluster = db.prepare('SELECT * FROM clusters WHERE id = ?').get(clusterId) as ClusterRow | undefined
  if (!cluster) {
    return new Response('Cluster not found', { status: 404 })
  }

  const keyRow = db.prepare('SELECT encrypted_key FROM ssh_keys WHERE id = ?').get(cluster.ssh_key_id) as KeyRow | undefined
  if (!keyRow) {
    return new Response('SSH key not found', { status: 404 })
  }

  const privateKey = decrypt(keyRow.encrypted_key, APP_SECRET)

  const encoder = new TextEncoder()
  let interval: ReturnType<typeof setInterval> | undefined
  let polling = false

  const stream = new ReadableStream({
    async start(controller) {
      const send = (snapshot: ClusterSnapshot) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(snapshot)}\n\n`))
      }

      const poll = async () => {
        if (polling) return
        polling = true
        try {
          const snapshot = await buildSnapshot(clusterId, cluster.ip, cluster.ssh_user, privateKey)
          send(snapshot)
        } finally {
          polling = false
        }
      }

      await poll()
      interval = setInterval(poll, POLL_INTERVAL_MS)
    },
    cancel() {
      clearInterval(interval)
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  })
}
