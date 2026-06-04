'use client'
import { useState } from 'react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type SSHKeyOption = { id: string; name: string }

type Props = {
  sshKeys: SSHKeyOption[]
  onAdd: (data: { name: string; ip: string; sshUser: string; sshKeyId: string }) => Promise<void>
}

export function AddClusterModal({ sshKeys, onAdd }: Props) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [ip, setIp] = useState('')
  const [sshUser, setSshUser] = useState('ubuntu')
  const [sshKeyId, setSshKeyId] = useState('')
  const [adding, setAdding] = useState(false)

  const handleAdd = async () => {
    if (!name || !ip || !sshKeyId) return
    setAdding(true)
    try {
      await onAdd({ name, ip, sshUser, sshKeyId })
      setName(''); setIp(''); setSshUser('ubuntu'); setSshKeyId('')
      setOpen(false)
    } finally {
      setAdding(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => setOpen(nextOpen)}>
      <DialogTrigger render={<Button />}>+ Add Cluster</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add Cluster</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1">
            <Label>Name</Label>
            <Input placeholder="PNQ Testbed" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>IP Address</Label>
            <Input placeholder="10.10.13.181" value={ip} onChange={(e) => setIp(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>SSH User</Label>
            <Input value={sshUser} onChange={(e) => setSshUser(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>SSH Key</Label>
            {sshKeys.length === 0 ? (
              <p className="text-sm text-muted-foreground">No SSH keys saved. Go to Settings first.</p>
            ) : (
              <select
                className="w-full border rounded px-3 py-2 text-sm"
                value={sshKeyId}
                onChange={(e) => setSshKeyId(e.target.value)}
              >
                <option value="">Select a key...</option>
                {sshKeys.map((k) => (
                  <option key={k.id} value={k.id}>{k.name}</option>
                ))}
              </select>
            )}
          </div>
          <Button className="w-full" onClick={handleAdd} disabled={adding || !name || !ip || !sshKeyId}>
            {adding ? 'Connecting...' : 'Add Cluster'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
