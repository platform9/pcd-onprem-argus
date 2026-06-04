import { NextRequest } from 'next/server'
import { loadNotifConfig, saveSlackConfig, saveEmailConfig } from '@/lib/notifications'

export async function GET() {
  const { slack, email } = loadNotifConfig()
  return Response.json({
    slack: slack ?? null,
    email: email
      ? { ...email, smtpPassEncrypted: undefined, smtpPassConfigured: !!email.smtpPassEncrypted }
      : null,
  })
}

export async function POST(req: NextRequest) {
  let body: Record<string, unknown>
  try { body = await req.json() } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const { type } = body
  if (type === 'slack') {
    const { webhookUrl, enabled } = body as { webhookUrl: string; enabled: boolean }
    if (typeof webhookUrl !== 'string' || !webhookUrl.startsWith('https://')) {
      return Response.json({ error: 'Invalid webhook URL' }, { status: 400 })
    }
    saveSlackConfig({ webhookUrl, enabled: !!enabled })
    return Response.json({ ok: true })
  }

  if (type === 'email') {
    const { smtpHost, smtpPort, smtpUser, smtpPass, from, to, enabled } = body as {
      smtpHost: string; smtpPort: number; smtpUser: string; smtpPass?: string
      from: string; to: string; enabled: boolean
    }
    if (!smtpHost || !from || !to) {
      return Response.json({ error: 'smtpHost, from, and to are required' }, { status: 400 })
    }
    saveEmailConfig({
      smtpHost,
      smtpPort: Number(smtpPort) || 587,
      smtpUser: smtpUser ?? '',
      smtpPass: smtpPass ?? '',
      from,
      to,
      enabled: !!enabled,
    })
    return Response.json({ ok: true })
  }

  return Response.json({ error: 'type must be "slack" or "email"' }, { status: 400 })
}
