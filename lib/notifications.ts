import nodemailer from 'nodemailer'
import db from '@/lib/db'
import { encrypt, decrypt } from '@/lib/crypto'
import type { Alert } from '@/types'

function getAppSecret(): string {
  const s = process.env.APP_SECRET
  if (!s) throw new Error('APP_SECRET required')
  return s
}

export type SlackConfig = {
  webhookUrl: string
  enabled: boolean
}

export type EmailConfig = {
  smtpHost: string
  smtpPort: number
  smtpUser: string
  smtpPassEncrypted: string
  from: string
  to: string
  enabled: boolean
}

type ConfigRow = { config_value: string }

export function loadNotifConfig(): { slack?: SlackConfig; email?: EmailConfig } {
  try {
    const s = db.prepare('SELECT config_value FROM notification_config WHERE config_key = ?').get('slack') as ConfigRow | undefined
    const e = db.prepare('SELECT config_value FROM notification_config WHERE config_key = ?').get('email') as ConfigRow | undefined
    return {
      slack: s ? (JSON.parse(s.config_value) as SlackConfig) : undefined,
      email: e ? (JSON.parse(e.config_value) as EmailConfig) : undefined,
    }
  } catch { return {} }
}

export function saveSlackConfig(cfg: SlackConfig): void {
  db.prepare('INSERT OR REPLACE INTO notification_config (config_key, config_value) VALUES (?, ?)')
    .run('slack', JSON.stringify(cfg))
}

export function saveEmailConfig(cfg: Omit<EmailConfig, 'smtpPassEncrypted'> & { smtpPass: string }): void {
  const existing = loadNotifConfig().email
  const smtpPassEncrypted = cfg.smtpPass
    ? encrypt(cfg.smtpPass, getAppSecret())
    : (existing?.smtpPassEncrypted ?? '')
  const stored: EmailConfig = { ...cfg, smtpPassEncrypted, smtpPass: undefined } as unknown as EmailConfig
  db.prepare('INSERT OR REPLACE INTO notification_config (config_key, config_value) VALUES (?, ?)')
    .run('email', JSON.stringify(stored))
}

export async function sendSlackNotification(webhookUrl: string, text: string): Promise<void> {
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  })
  if (!res.ok) throw new Error(`Slack webhook returned ${res.status}`)
}

export async function sendEmailNotification(cfg: EmailConfig, subject: string, text: string): Promise<void> {
  const password = decrypt(cfg.smtpPassEncrypted, getAppSecret())
  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpPort === 465,
    auth: { user: cfg.smtpUser, pass: password },
  })
  await transporter.sendMail({ from: cfg.from, to: cfg.to, subject, text })
}

export async function dispatchAlertNotifications(clusterName: string, newAlerts: Alert[]): Promise<void> {
  if (newAlerts.length === 0) return
  const { slack, email } = loadNotifConfig()

  const lines = newAlerts.map((a) => `[${a.severity.toUpperCase()}] ${a.message}`)
  const body = `PCD Onprem Argus — ${clusterName}\n\n${lines.join('\n')}\n\nTime: ${new Date().toISOString()}`
  const subject = `[Sherlock] ${newAlerts.length} new alert${newAlerts.length > 1 ? 's' : ''} on ${clusterName}`

  const tasks: Promise<void>[] = []
  if (slack?.enabled && slack.webhookUrl) {
    tasks.push(sendSlackNotification(slack.webhookUrl, body).catch((e) => console.error('[notif] Slack:', e)))
  }
  if (email?.enabled && email.smtpHost && email.smtpPassEncrypted) {
    tasks.push(sendEmailNotification(email, subject, body).catch((e) => console.error('[notif] Email:', e)))
  }
  await Promise.allSettled(tasks)
}
