import { NextRequest } from 'next/server'
import { loadNotifConfig, sendSlackNotification, sendEmailNotification } from '@/lib/notifications'

export async function POST(req: NextRequest) {
  let body: { type: string }
  try { body = await req.json() } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const { slack, email } = loadNotifConfig()

  if (body.type === 'slack') {
    if (!slack?.webhookUrl) return Response.json({ error: 'Slack not configured' }, { status: 400 })
    try {
      await sendSlackNotification(slack.webhookUrl, 'PCD Onprem Argus — test notification ✓')
      return Response.json({ ok: true })
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 })
    }
  }

  if (body.type === 'email') {
    if (!email?.smtpHost) return Response.json({ error: 'Email not configured' }, { status: 400 })
    try {
      await sendEmailNotification(email, '[Sherlock] Test notification', 'PCD Onprem Argus — test notification ✓')
      return Response.json({ ok: true })
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 })
    }
  }

  return Response.json({ error: 'type must be "slack" or "email"' }, { status: 400 })
}
