import { NextRequest, NextResponse } from 'next/server'
import db from '@/lib/db'

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  db.prepare('DELETE FROM ssh_keys WHERE id = ?').run(id)
  return NextResponse.json({ ok: true })
}
