import { NextRequest, NextResponse } from 'next/server'
import { randomUUID } from 'crypto'
import db from '@/lib/db'
import { encrypt } from '@/lib/crypto'

if (!process.env.APP_SECRET) {
  throw new Error('APP_SECRET environment variable is required.')
}
const APP_SECRET = process.env.APP_SECRET

export async function GET() {
  const keys = db.prepare('SELECT id, name, created_at FROM ssh_keys ORDER BY created_at DESC').all()
  return NextResponse.json(keys)
}

export async function POST(req: NextRequest) {
  const { name, privateKey } = await req.json()
  if (!name || !privateKey) {
    return NextResponse.json({ error: 'name and privateKey required' }, { status: 400 })
  }
  const id = randomUUID()
  const encryptedKey = encrypt(privateKey, APP_SECRET)
  db.prepare('INSERT INTO ssh_keys (id, name, encrypted_key, created_at) VALUES (?, ?, ?, ?)').run(
    id, name, encryptedKey, Date.now()
  )
  return NextResponse.json({ id, name }, { status: 201 })
}
