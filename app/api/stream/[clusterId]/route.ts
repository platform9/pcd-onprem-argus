import { NextRequest } from 'next/server'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { buildSnapshot } from '@/lib/health'

const POLL_INTERVAL_MS = 30_000
const APP_SECRET = process.env.APP_SECRET ?? 'dev-secret-change-in-production'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ clusterId: string }> }
) {
  const { clusterId } = await params

  const cluster = db.prepare('SELECT * FROM clusters WHERE id = ?').get(clusterId) as any
  if (!cluster) {
    return new Response('Cluster not found', { status: 404 })
  }

  const keyRow = db.prepare('SELECT encrypted_key FROM ssh_keys WHERE id = ?').get(cluster.ssh_key_id) as any
  if (!keyRow) {
    return new Response('SSH key not found', { status: 404 })
  }

  const privateKey = decrypt(keyRow.encrypted_key, APP_SECRET)

  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      const send = (snapshot: object) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(snapshot)}\n\n`))
      }

      const poll = async () => {
        const snapshot = await buildSnapshot(clusterId, cluster.ip, cluster.ssh_user, privateKey)
        send(snapshot)
      }

      await poll()
      const interval = setInterval(poll, POLL_INTERVAL_MS)

      // Clean up when client disconnects
      const cleanup = () => clearInterval(interval)
      ;(controller as any).close = cleanup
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
