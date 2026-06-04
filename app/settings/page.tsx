'use client'
import { useState, useEffect } from 'react'
import { useClaudeKey } from '@/hooks/use-claude-key'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'

type SSHKeyRow = { id: string; name: string; created_at: number }

export default function SettingsPage() {
  const { claudeKey, setClaudeKey } = useClaudeKey()
  const [keyInput, setKeyInput] = useState('')
  const [saved, setSaved] = useState(false)

  const [sshKeys, setSshKeys] = useState<SSHKeyRow[]>([])
  const [keyName, setKeyName] = useState('')
  const [keyContent, setKeyContent] = useState('')
  const [uploading, setUploading] = useState(false)
  const [keyError, setKeyError] = useState('')

  useEffect(() => {
    fetch('/api/keys')
      .then((r) => r.json())
      .then(setSshKeys)
      .catch(() => setKeyError('Failed to load SSH keys'))
  }, [])

  const saveClaudeKey = () => {
    setClaudeKey(keyInput)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  const uploadKey = async () => {
    if (!keyName || !keyContent || uploading) return
    setUploading(true)
    setKeyError('')
    try {
      const res = await fetch('/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: keyName, privateKey: keyContent }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        setKeyError(err.error ?? `Failed to save key (${res.status})`)
        return
      }
      const updated = await fetch('/api/keys').then((r) => r.json())
      setSshKeys(updated)
      setKeyName('')
      setKeyContent('')
    } catch {
      setKeyError('Network error — could not save key')
    } finally {
      setUploading(false)
    }
  }

  const deleteKey = async (id: string) => {
    const res = await fetch(`/api/keys/${id}`, { method: 'DELETE' })
    if (res.status === 409) {
      setKeyError('Cannot delete: this key is in use by one or more clusters')
      return
    }
    if (!res.ok) {
      setKeyError(`Failed to delete key (${res.status})`)
      return
    }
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

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-6">
      <h1 className="text-2xl font-bold">Settings</h1>

      <Card>
        <CardHeader>
          <CardTitle>Claude API Key</CardTitle>
          <CardDescription>Your key is stored only in your browser — never sent to our server.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input
              type="password"
              placeholder="sk-ant-..."
              value={keyInput || claudeKey}
              onChange={(e) => setKeyInput(e.target.value)}
              className="flex-1"
            />
            <Button onClick={saveClaudeKey}>{saved ? 'Saved!' : 'Save'}</Button>
          </div>
          {claudeKey && <Badge variant="secondary">Key configured</Badge>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>SSH Keys</CardTitle>
          <CardDescription>Keys are AES-256 encrypted before storage.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>Key name</Label>
            <Input placeholder="my-cluster-key" value={keyName} onChange={(e) => setKeyName(e.target.value)} />
            <Label>Private key file</Label>
            <input type="file" accept=".pem,.key,*" onChange={handleFileUpload} className="text-sm" />
            {keyContent && <p className="text-xs text-muted-foreground">Key loaded ({keyContent.length} chars)</p>}
            <Button onClick={uploadKey} disabled={uploading || !keyName || !keyContent}>
              {uploading ? 'Saving...' : 'Save Key'}
            </Button>
          </div>
          <Separator />
          {keyError && <p className="text-sm text-destructive">{keyError}</p>}
          <div className="space-y-2">
            {sshKeys.length === 0 && !keyError && <p className="text-sm text-muted-foreground">No keys saved yet.</p>}
            {sshKeys.map((k) => (
              <div key={k.id} className="flex items-center justify-between">
                <span className="text-sm font-medium">{k.name}</span>
                <Button variant="destructive" size="sm" onClick={() => deleteKey(k.id)}>Delete</Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
