'use client'
import { useState, useRef, useEffect } from 'react'
import { useClaudeKey } from '@/hooks/use-claude-key'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import type { ClusterSnapshot } from '@/types'

type Message = { role: 'user' | 'assistant'; content: string }

export function ChatPanel({ clusterId, snapshot }: { clusterId: string; snapshot: ClusterSnapshot | null }) {
  const { claudeKey } = useClaudeKey()
  const [messages, setMessages] = useState<Message[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const appendText = (text: string, accumulated: { value: string }) => {
    accumulated.value += text
    const t = accumulated.value
    setMessages((prev) => {
      const updated = [...prev]
      updated[updated.length - 1] = { role: 'assistant', content: t }
      return updated
    })
  }

  const drainStream = async (reader: ReadableStreamDefaultReader<Uint8Array>, onLine: (line: string) => Promise<void>) => {
    const decoder = new TextDecoder()
    let buf = ''
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      const lines = (buf + decoder.decode(value)).split('\n')
      buf = lines.pop() ?? ''
      for (const line of lines) await onLine(line)
    }
  }

  const send = async () => {
    if (!input.trim() || !claudeKey || !snapshot) return
    const userMsg: Message = { role: 'user', content: input }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setLoading(true)

    const allMessages = [...messages, userMsg].map((m) => ({ role: m.role, content: m.content }))
    const assistantText = { value: '' }

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: allMessages, snapshot, claudeApiKey: claudeKey }),
      })
      if (!res.body) throw new Error('No response body from /api/chat')

      setMessages((prev) => [...prev, { role: 'assistant', content: '' }])

      await drainStream(res.body.getReader(), async (line) => {
        if (!line.startsWith('data: ')) return
        let event: { type: string; text?: string; toolUseId?: string; command?: string; message?: string }
        try { event = JSON.parse(line.slice(6)) } catch { return }

        if (event.type === 'text' && event.text) {
          appendText(event.text, assistantText)
        } else if (event.type === 'error' && event.message) {
          appendText(`\n[Error: ${event.message}]`, assistantText)
        } else if (event.type === 'need_tool_result' && event.toolUseId && event.command) {
          const execRes = await fetch(`/api/exec/${clusterId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ command: event.command }),
          })
          if (!execRes.ok) throw new Error(`Command execution failed (${execRes.status})`)
          const execData = await execRes.json()
          const toolResultMessages = [
            ...allMessages,
            { role: 'assistant' as const, content: [{ type: 'tool_use', id: event.toolUseId, name: 'run_command', input: { command: event.command } }] },
            { role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: event.toolUseId, content: execData.stdout || execData.error || '' }] },
          ]
          const res2 = await fetch('/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ messages: toolResultMessages, snapshot, claudeApiKey: claudeKey }),
          })
          if (!res2.body) throw new Error('No response body from follow-up /api/chat')
          await drainStream(res2.body.getReader(), async (line2) => {
            if (!line2.startsWith('data: ')) return
            try {
              const ev2 = JSON.parse(line2.slice(6))
              if (ev2.type === 'text' && ev2.text) appendText(ev2.text, assistantText)
            } catch { /* skip malformed */ }
          })
        }
      })
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'assistant', content: `Error: ${err instanceof Error ? err.message : 'Unknown error'}` }])
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex flex-col h-full border-l">
      <div className="p-3 border-b bg-muted/30">
        <p className="font-semibold text-sm">AI Copilot</p>
        <p className="text-xs text-muted-foreground">Powered by Claude · knows your cluster state</p>
      </div>

      <ScrollArea className="flex-1 p-3">
        {messages.length === 0 && (
          <div className="text-center text-muted-foreground text-sm mt-8 space-y-2">
            <p>Ask me anything about this cluster.</p>
            <p className="text-xs">e.g. "Are my hosts converged?" · "Why is nova not scheduling?" · "Is my backup recent?"</p>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`mb-3 ${m.role === 'user' ? 'text-right' : 'text-left'}`}>
            <div className={`inline-block rounded-lg px-3 py-2 text-sm max-w-[90%] text-left whitespace-pre-wrap ${
              m.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'
            }`}>
              {m.content || (loading && i === messages.length - 1 ? '...' : '')}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </ScrollArea>

      {!claudeKey && (
        <div className="p-3 border-t bg-yellow-50 text-xs text-yellow-800">
          No Claude API key set. <a href="/settings" className="underline">Go to Settings</a>
        </div>
      )}

      <div className="p-3 border-t flex gap-2">
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && send()}
          placeholder={snapshot ? 'Ask about your cluster...' : 'Waiting for cluster data...'}
          disabled={loading || !claudeKey || !snapshot}
        />
        <Button onClick={send} disabled={loading || !claudeKey || !snapshot}>
          {loading ? '...' : 'Send'}
        </Button>
      </div>
    </div>
  )
}
