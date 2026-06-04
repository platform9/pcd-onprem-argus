import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import db from '@/lib/db'
import { encrypt } from '@/lib/crypto'

function getAppSecret(): string {
  const secret = process.env.APP_SECRET
  if (!secret) throw new Error('APP_SECRET environment variable is required')
  return secret
}

export async function GET() {
  const keys = db.prepare('SELECT id, name, created_at FROM ssh_keys ORDER BY created_at DESC').all()
  return NextResponse.json(keys)
}

export async function POST(req: NextRequest) {
  let body: { name?: unknown; privateKey?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }
  const { name, privateKey } = body
  if (typeof name !== 'string' || !name || typeof privateKey !== 'string' || !privateKey) {
    return NextResponse.json({ error: 'name and privateKey required' }, { status: 400 })
  }
  const id = randomUUID()
  const encryptedKey = encrypt(privateKey, getAppSecret())
  db.prepare('INSERT INTO ssh_keys (id, name, encrypted_key, created_at) VALUES (?, ?, ?, ?)').run(
    id, name, encryptedKey, Date.now()
  )
  return NextResponse.json({ id, name }, { status: 201 })
}
