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

  const send = async () => {
    if (!input.trim() || !claudeKey || !snapshot) return
    const userMsg: Message = { role: 'user', content: input }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setLoading(true)

    const allMessages = [...messages, userMsg].map((m) => ({ role: m.role, content: m.content }))

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: allMessages, snapshot, claudeApiKey: claudeKey }),
      })

      const reader = res.body?.getReader()
      const decoder = new TextDecoder()
      let assistantText = ''

      setMessages((prev) => [...prev, { role: 'assistant', content: '' }])

      while (reader) {
        const { done, value } = await reader.read()
        if (done) break
        const chunk = decoder.decode(value)
        for (const line of chunk.split('\n')) {
          if (!line.startsWith('data: ')) continue
          const event = JSON.parse(line.slice(6))
          if (event.type === 'text') {
            assistantText += event.text
            setMessages((prev) => {
              const updated = [...prev]
              updated[updated.length - 1] = { role: 'assistant', content: assistantText }
              return updated
            })
          } else if (event.type === 'need_tool_result') {
            // Execute command and re-call chat with result
            const execRes = await fetch(`/api/exec/${clusterId}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ command: event.command }),
            })
            const execData = await execRes.json()
            const toolResultMessages = [
              ...allMessages,
              { role: 'assistant' as const, content: [{ type: 'tool_use', id: event.toolUseId, name: 'run_command', input: { command: event.command } }] },
              { role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: event.toolUseId, content: execData.stdout || execData.error }] },
            ]
            const res2 = await fetch('/api/chat', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ messages: toolResultMessages, snapshot, claudeApiKey: claudeKey }),
            })
            const reader2 = res2.body?.getReader()
            while (reader2) {
              const { done, value } = await reader2.read()
              if (done) break
              const chunk = decoder.decode(value)
              for (const line of chunk.split('\n')) {
                if (!line.startsWith('data: ')) continue
                const event2 = JSON.parse(line.slice(6))
                if (event2.type === 'text') {
                  assistantText += event2.text
                  setMessages((prev) => {
                    const updated = [...prev]
                    updated[updated.length - 1] = { role: 'assistant', content: assistantText }
                    return updated
                  })
                }
              }
            }
          }
        }
      }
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
