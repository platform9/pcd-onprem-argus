import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import db from '@/lib/db'

export async function GET() {
  const clusters = db.prepare('SELECT * FROM clusters ORDER BY created_at DESC').all()
  return NextResponse.json(clusters)
}

export async function POST(req: NextRequest) {
  let body: { name?: unknown; ip?: unknown; sshUser?: unknown; sshKeyId?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { name, ip, sshUser, sshKeyId } = body
  if (!name || !ip || !sshKeyId) {
    return NextResponse.json({ error: 'name, ip, and sshKeyId required' }, { status: 400 })
  }
  const id = randomUUID()
  db.prepare(
    'INSERT INTO clusters (id, name, ip, ssh_user, ssh_key_id, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(id, name, ip, sshUser ?? 'ubuntu', sshKeyId, Date.now())
  return NextResponse.json({ id, name, ip }, { status: 201 })
}
