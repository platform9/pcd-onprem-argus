'use client'
import { useState } from 'react'

const KUBECTL_PREFIX = 'sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml'
const AIRCTL_PREFIX = '/opt/pf9/airctl/airctl --config /opt/pf9/airctl/conf/airctl-config.yaml'

const KUBECTL_SUGGESTIONS = [
  'get pods -A',
  'get nodes -o wide',
  'get events -A --sort-by=.lastTimestamp',
  'top nodes',
  'top pods -A',
  'describe node',
]

const AIRCTL_SUGGESTIONS = [
  'status',
  'check',
  'upgrade',
]

type Tab = 'kubectl' | 'airctl'

export function CommandRunnerPanel({ clusterId }: { clusterId: string }) {
  const [tab, setTab] = useState<Tab>('kubectl')
  const [input, setInput] = useState('')
  const [output, setOutput] = useState<string | null>(null)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')

  const suggestions = tab === 'kubectl' ? KUBECTL_SUGGESTIONS : AIRCTL_SUGGESTIONS
  const prefix = tab === 'kubectl' ? KUBECTL_PREFIX : AIRCTL_PREFIX

  const switchTab = (t: Tab) => {
    setTab(t)
    setInput('')
    setOutput(null)
    setError('')
  }

  const run = async () => {
    const args = input.trim()
    if (!args || running) return
    const command = `${prefix} ${args}`
    setRunning(true)
    setOutput(null)
    setError('')
    try {
      const res = await fetch(`/api/exec/${clusterId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ command }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? `Error ${res.status}`)
      } else {
        const combined = [data.stdout, data.stderr].filter(Boolean).join('\n')
        setOutput(combined || '(no output)')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error')
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="space-y-3">
      {/* Tab switcher */}
      <div className="flex gap-0.5 bg-muted rounded-md p-0.5 w-fit text-xs">
        {(['kubectl', 'airctl'] as Tab[]).map((t) => (
          <button
            key={t}
            onClick={() => switchTab(t)}
            className={`px-3 py-1 rounded font-mono font-medium transition-colors ${
              tab === t
                ? 'bg-background shadow-sm text-foreground'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Quick-pick suggestions */}
      <div className="flex flex-wrap gap-1.5">
        {suggestions.map((s) => (
          <button
            key={s}
            onClick={() => setInput(s)}
            className={`text-xs font-mono px-2 py-0.5 rounded border transition-colors ${
              input === s
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-muted hover:bg-muted/60 border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      {/* Input row */}
      <div className="flex items-center gap-2">
        <span className="text-xs font-mono text-muted-foreground shrink-0 select-none">{tab}</span>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && run()}
          placeholder={tab === 'kubectl' ? 'get pods -n kube-system' : 'status'}
          spellCheck={false}
          className="flex-1 text-xs font-mono bg-muted border rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-ring placeholder:text-muted-foreground/50"
        />
        <button
          onClick={run}
          disabled={running || !input.trim()}
          className="text-xs px-3 py-1.5 bg-primary text-primary-foreground rounded hover:bg-primary/90 disabled:opacity-50 shrink-0"
        >
          {running ? 'Running…' : 'Run'}
        </button>
      </div>

      {error && (
        <p className="text-xs text-red-600 font-mono">{error}</p>
      )}

      {output !== null && (
        <pre className="text-xs bg-zinc-950 text-zinc-100 rounded-md p-3 overflow-x-auto whitespace-pre-wrap max-h-64 overflow-y-auto font-mono leading-relaxed">
          {output}
        </pre>
      )}
    </div>
  )
}
