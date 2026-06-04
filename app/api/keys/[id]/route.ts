import { NextRequest, NextResponse } from 'next/server'
import db from '@/lib/db'

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const dep = db.prepare('SELECT COUNT(*) AS n FROM clusters WHERE ssh_key_id = ?').get(id) as { n: number }
  if (dep.n > 0) {
    return NextResponse.json({ error: 'Key is in use by one or more clusters' }, { status: 409 })
  }
  const result = db.prepare('DELETE FROM ssh_keys WHERE id = ?').run(id)
  if (result.changes === 0) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 })
  }
  return NextResponse.json({ ok: true })
}
