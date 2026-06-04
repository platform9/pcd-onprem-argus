'use client'
import { useState, useEffect, useRef } from 'react'
import { useClaudeKey } from '@/hooks/use-claude-key'
import { useToolRounds } from '@/hooks/use-tool-rounds'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardAction, CardFooter } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import Link from 'next/link'
import { ChevronLeft, KeyRound, Server, Bell, Mail, SlidersHorizontal, Trash2, Upload, CheckCircle2, XCircle, Send } from 'lucide-react'

// ─── Types ───────────────────────────────────────────────────────────────────

type SSHKeyRow = { id: string; name: string; created_at: number }
type SlackFields = { webhookUrl: string; enabled: boolean }
type EmailFields = {
  smtpHost: string; smtpPort: string; smtpUser: string; smtpPass: string
  from: string; to: string; enabled: boolean
}
type StatusState = { msg: string; ok: boolean } | null

// ─── Sub-components ──────────────────────────────────────────────────────────

function SectionLabel({ icon: Icon, children }: { icon: React.ElementType; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 pt-2">
      <Icon className="h-3.5 w-3.5 text-muted-foreground" />
      <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{children}</span>
      <Separator className="flex-1" />
    </div>
  )
}

function StatusBadge({ status }: { status: StatusState }) {
  if (!status) return null
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${status.ok ? 'text-green-600' : 'text-destructive'}`}>
      {status.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
      {status.msg}
    </span>
  )
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${checked ? 'bg-primary' : 'bg-input'}`}
    >
      <span className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-background shadow-md ring-0 transition-transform ${checked ? 'translate-x-4' : 'translate-x-0'}`} />
    </button>
  )
}

function FormRow({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label className="text-sm font-medium">{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function SettingsPage() {
  const { claudeKey, setClaudeKey } = useClaudeKey()
  const { toolRounds, setToolRounds } = useToolRounds()
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [keyInput, setKeyInput] = useState('')
  const [claudeStatus, setClaudeStatus] = useState<StatusState>(null)

  const [sshKeys, setSshKeys] = useState<SSHKeyRow[]>([])
  const [showAddKey, setShowAddKey] = useState(false)
  const [keyName, setKeyName] = useState('')
  const [keyContent, setKeyContent] = useState('')
  const [uploading, setUploading] = useState(false)
  const [sshStatus, setSshStatus] = useState<StatusState>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const [slack, setSlack] = useState<SlackFields>({ webhookUrl: '', enabled: false })
  const [slackStatus, setSlackStatus] = useState<StatusState>(null)
  const [slackTesting, setSlackTesting] = useState(false)

  const [email, setEmail] = useState<EmailFields>({
    smtpHost: '', smtpPort: '587', smtpUser: '', smtpPass: '', from: '', to: '', enabled: false,
  })
  const [emailPassConfigured, setEmailPassConfigured] = useState(false)
  const [emailStatus, setEmailStatus] = useState<StatusState>(null)
  const [emailTesting, setEmailTesting] = useState(false)

  const flash = (set: (s: StatusState) => void, msg: string, ok: boolean) => {
    set({ msg, ok })
    setTimeout(() => set(null), 3000)
  }

  useEffect(() => {
    fetch('/api/keys').then((r) => r.json()).then(setSshKeys).catch(() => {})
    fetch('/api/notifications/config').then((r) => r.json()).then((data) => {
      if (data.slack) setSlack({ webhookUrl: data.slack.webhookUrl ?? '', enabled: data.slack.enabled ?? false })
      if (data.email) {
        setEmail({ smtpHost: data.email.smtpHost ?? '', smtpPort: String(data.email.smtpPort ?? 587), smtpUser: data.email.smtpUser ?? '', smtpPass: '', from: data.email.from ?? '', to: data.email.to ?? '', enabled: data.email.enabled ?? false })
        setEmailPassConfigured(data.email.smtpPassConfigured ?? false)
      }
    }).catch(() => {})
  }, [])

  const saveClaudeKey = () => {
    setClaudeKey(keyInput)
    flash(setClaudeStatus, 'Saved', true)
  }

  const uploadKey = async () => {
    if (!keyName || !keyContent || uploading) return
    setUploading(true)
    try {
      const res = await fetch('/api/keys', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: keyName, privateKey: keyContent }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        flash(setSshStatus, err.error ?? 'Save failed', false)
        return
      }
      const updated = await fetch('/api/keys').then((r) => r.json())
      setSshKeys(updated)
      setKeyName(''); setKeyContent(''); setShowAddKey(false)
      flash(setSshStatus, 'Key saved', true)
    } catch {
      flash(setSshStatus, 'Network error', false)
    } finally {
      setUploading(false)
    }
  }

  const deleteKey = async (id: string) => {
    const res = await fetch(`/api/keys/${id}`, { method: 'DELETE' })
    if (res.status === 409) { flash(setSshStatus, 'Key is in use', false); return }
    if (!res.ok) { flash(setSshStatus, 'Delete failed', false); return }
    setSshKeys((prev) => prev.filter((k) => k.id !== id))
  }

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => setKeyContent(ev.target?.result as string)
    reader.readAsText(file)
    if (!keyName) setKeyName(file.name.replace(/\.(pem|key)$/, ''))
  }

  const saveSlack = async () => {
    const res = await fetch('/api/notifications/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'slack', ...slack }),
    })
    flash(setSlackStatus, res.ok ? 'Saved' : 'Save failed', res.ok)
  }

  const testSlack = async () => {
    setSlackTesting(true)
    const res = await fetch('/api/notifications/test', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'slack' }),
    })
    const data = await res.json().catch(() => ({}))
    flash(setSlackStatus, res.ok ? 'Test message sent' : (data.error ?? 'Test failed'), res.ok)
    setSlackTesting(false)
  }

  const saveEmail = async () => {
    const res = await fetch('/api/notifications/config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'email', ...email, smtpPort: Number(email.smtpPort) }),
    })
    const data = await res.json().catch(() => ({}))
    if (res.ok) {
      if (email.smtpPass) setEmailPassConfigured(true)
      setEmail((p) => ({ ...p, smtpPass: '' }))
      flash(setEmailStatus, 'Saved', true)
    } else {
      flash(setEmailStatus, data.error ?? 'Save failed', false)
    }
  }

  const testEmail = async () => {
    setEmailTesting(true)
    const res = await fetch('/api/notifications/test', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'email' }),
    })
    const data = await res.json().catch(() => ({}))
    flash(setEmailStatus, res.ok ? 'Test message sent' : (data.error ?? 'Test failed'), res.ok)
    setEmailTesting(false)
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-2xl mx-auto px-6 py-8 space-y-8">

        {/* Page header */}
        <div>
          <Link href="/" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors mb-4">
            <ChevronLeft className="h-3.5 w-3.5" />Back to Clusters
          </Link>
          <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
          <p className="text-sm text-muted-foreground mt-1">Manage API keys, SSH credentials, and alert notifications.</p>
        </div>

        {/* ── Authentication ─────────────────────────────────────────── */}
        <div className="space-y-4">
          <SectionLabel icon={KeyRound}>Authentication</SectionLabel>

          {/* Claude API key */}
          <Card>
            <CardHeader>
              <CardTitle>Claude API Key</CardTitle>
              <CardDescription>Powers the AI diagnostics. Stored in your browser only — never sent to the server.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex gap-2">
                <Input
                  type="password"
                  placeholder="sk-ant-api03-..."
                  value={keyInput || claudeKey}
                  onChange={(e) => setKeyInput(e.target.value)}
                  className="flex-1 font-mono text-sm"
                />
              </div>
            </CardContent>
            <CardFooter className="justify-between">
              <div className="flex items-center gap-3">
                <Button size="sm" onClick={saveClaudeKey} disabled={!keyInput}>Save key</Button>
                <StatusBadge status={claudeStatus} />
              </div>
              {claudeKey && (
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3 text-green-500" />Key configured
                </span>
              )}
            </CardFooter>
          </Card>

          {/* SSH Keys */}
          <Card>
            <CardHeader>
              <CardTitle>SSH Keys</CardTitle>
              <CardDescription>Keys are AES-256 encrypted at rest. Used for cluster SSH access.</CardDescription>
              <CardAction>
                <Button size="sm" variant="outline" onClick={() => setShowAddKey((v) => !v)}>
                  {showAddKey ? 'Cancel' : '+ Add key'}
                </Button>
              </CardAction>
            </CardHeader>

            {showAddKey && (
              <>
                <Separator />
                <CardContent className="pt-4 space-y-3">
                  <FormRow label="Key name">
                    <Input placeholder="production-cluster" value={keyName} onChange={(e) => setKeyName(e.target.value)} />
                  </FormRow>
                  <FormRow label="Private key">
                    <textarea
                      className="w-full min-h-[96px] rounded-lg border bg-background px-3 py-2 text-xs font-mono resize-none focus:outline-none focus:ring-2 focus:ring-ring/50"
                      placeholder="Paste PEM key content..."
                      value={keyContent}
                      onChange={(e) => setKeyContent(e.target.value)}
                    />
                  </FormRow>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
                  >
                    <Upload className="h-3.5 w-3.5" />Upload from file
                  </button>
                  <input ref={fileRef} type="file" accept=".pem,.key,*" onChange={handleFileUpload} className="hidden" />
                  {keyContent && <p className="text-xs text-muted-foreground">{keyContent.length} characters loaded</p>}
                </CardContent>
              </>
            )}

            {(sshKeys.length > 0 || showAddKey) && <Separator />}

            {sshKeys.length > 0 && (
              <CardContent className="pt-3">
                <ul className="space-y-1.5">
                  {sshKeys.map((k) => (
                    <li key={k.id} className="flex items-center justify-between rounded-lg px-3 py-2 bg-muted/40 hover:bg-muted/60 transition-colors">
                      <div className="flex items-center gap-2 min-w-0">
                        <KeyRound className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                        <span className="text-sm font-medium truncate">{k.name}</span>
                      </div>
                      <button
                        onClick={() => deleteKey(k.id)}
                        className="text-muted-foreground hover:text-destructive transition-colors p-1 rounded"
                        aria-label="Delete key"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              </CardContent>
            )}

            {showAddKey && (
              <CardFooter className="justify-between">
                <div className="flex items-center gap-3">
                  <Button size="sm" onClick={uploadKey} disabled={uploading || !keyName || !keyContent}>
                    {uploading ? 'Saving…' : 'Save key'}
                  </Button>
                  <StatusBadge status={sshStatus} />
                </div>
              </CardFooter>
            )}
            {!showAddKey && sshKeys.length === 0 && (
              <CardContent>
                <p className="text-sm text-muted-foreground">No keys saved yet.</p>
              </CardContent>
            )}
            {!showAddKey && sshStatus && (
              <CardFooter>
                <StatusBadge status={sshStatus} />
              </CardFooter>
            )}
          </Card>
        </div>

        {/* ── Notifications ──────────────────────────────────────────── */}
        <div className="space-y-4">
          <SectionLabel icon={Bell}>Notifications</SectionLabel>

          {/* Slack */}
          <Card>
            <CardHeader>
              <CardTitle>Slack</CardTitle>
              <CardDescription>Post alerts to a channel via incoming webhook when a new incident fires.</CardDescription>
              <CardAction>
                <Toggle checked={slack.enabled} onChange={(v) => setSlack((p) => ({ ...p, enabled: v }))} />
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-3">
              <FormRow label="Webhook URL" hint="Create one in your Slack app under Incoming Webhooks.">
                <Input
                  placeholder="https://hooks.slack.com/services/T.../B.../..."
                  value={slack.webhookUrl}
                  onChange={(e) => setSlack((p) => ({ ...p, webhookUrl: e.target.value }))}
                  className="font-mono text-sm"
                />
              </FormRow>
            </CardContent>
            <CardFooter className="justify-between">
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={saveSlack}>Save</Button>
                <Button size="sm" variant="outline" disabled={slackTesting || !slack.webhookUrl} onClick={testSlack}>
                  <Send className="h-3.5 w-3.5" />{slackTesting ? 'Sending…' : 'Send test'}
                </Button>
              </div>
              <StatusBadge status={slackStatus} />
            </CardFooter>
          </Card>

          {/* Email */}
          <Card>
            <CardHeader>
              <CardTitle>Email</CardTitle>
              <CardDescription>Send alert emails via your SMTP server when a new incident fires.</CardDescription>
              <CardAction>
                <Toggle checked={email.enabled} onChange={(v) => setEmail((p) => ({ ...p, enabled: v }))} />
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-[1fr_100px] gap-3">
                <FormRow label="SMTP Host">
                  <Input placeholder="smtp.gmail.com" value={email.smtpHost} onChange={(e) => setEmail((p) => ({ ...p, smtpHost: e.target.value }))} />
                </FormRow>
                <FormRow label="Port">
                  <Input placeholder="587" value={email.smtpPort} onChange={(e) => setEmail((p) => ({ ...p, smtpPort: e.target.value }))} />
                </FormRow>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <FormRow label="Username">
                  <Input placeholder="you@example.com" value={email.smtpUser} onChange={(e) => setEmail((p) => ({ ...p, smtpUser: e.target.value }))} />
                </FormRow>
                <FormRow label={emailPassConfigured && !email.smtpPass ? 'Password · configured' : 'Password'}>
                  <Input
                    type="password"
                    placeholder={emailPassConfigured && !email.smtpPass ? '••••••••' : 'app password'}
                    value={email.smtpPass}
                    onChange={(e) => setEmail((p) => ({ ...p, smtpPass: e.target.value }))}
                  />
                </FormRow>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <FormRow label="From address">
                  <Input placeholder="argus@example.com" value={email.from} onChange={(e) => setEmail((p) => ({ ...p, from: e.target.value }))} />
                </FormRow>
                <FormRow label="To address">
                  <Input placeholder="ops@example.com" value={email.to} onChange={(e) => setEmail((p) => ({ ...p, to: e.target.value }))} />
                </FormRow>
              </div>
            </CardContent>
            <CardFooter className="justify-between">
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={saveEmail}>Save</Button>
                <Button size="sm" variant="outline" disabled={emailTesting || !email.smtpHost} onClick={testEmail}>
                  <Send className="h-3.5 w-3.5" />{emailTesting ? 'Sending…' : 'Send test'}
                </Button>
              </div>
              <StatusBadge status={emailStatus} />
            </CardFooter>
          </Card>
        </div>

        {/* ── Advanced ───────────────────────────────────────────────── */}
        <div className="space-y-4">
          <button
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex items-center gap-2 group"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-xs font-semibold uppercase tracking-widest text-muted-foreground group-hover:text-foreground transition-colors">Advanced</span>
            <Separator className="flex-1" />
            <span className="text-xs text-muted-foreground">{showAdvanced ? '▾' : '▸'}</span>
          </button>

          {showAdvanced && (
            <Card>
              <CardHeader>
                <CardTitle>AI Diagnostics</CardTitle>
                <CardDescription>Controls how many SSH commands the AI can run per question before stopping.</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium">Max tool rounds</p>
                    <p className="text-xs text-muted-foreground mt-0.5">Range: 1–30</p>
                  </div>
                  <Input
                    type="number"
                    min={1}
                    max={30}
                    value={toolRounds}
                    onChange={(e) => setToolRounds(parseInt(e.target.value, 10))}
                    className="w-20 text-center"
                  />
                </div>
              </CardContent>
            </Card>
          )}
        </div>

      </div>
    </div>
  )
}
