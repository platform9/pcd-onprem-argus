'use client'
import { useState, useRef, useEffect, useCallback } from 'react'
import { useClaudeKey } from '@/hooks/use-claude-key'
import { useToolRounds } from '@/hooks/use-tool-rounds'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { ClusterSnapshot } from '@/types'

type Message = { role: 'user' | 'assistant'; content: string }
type Session = { id: string; startedAt: number; messages: Message[] }

const MAX_SESSIONS = 20
const MAX_MESSAGES = 1000
const MAX_BYTES = 5 * 1024 * 1024

function storageKey(clusterId: string) { return `pcd_copilot_sessions_${clusterId}` }

function loadSessions(clusterId: string): Session[] {
  try {
    const raw = localStorage.getItem(storageKey(clusterId))
    return raw ? JSON.parse(raw) : []
  } catch { return [] }
}

function saveSessions(clusterId: string, sessions: Session[]) {
  try {
    let trimmed = sessions.slice(-MAX_SESSIONS)
    // Trim oldest sessions if over size limit
    while (trimmed.length > 1) {
      if (new TextEncoder().encode(JSON.stringify(trimmed)).length <= MAX_BYTES) break
      trimmed = trimmed.slice(1)
    }
    // Trim messages within each session
    trimmed = trimmed.map((s) => ({ ...s, messages: s.messages.slice(-MAX_MESSAGES) }))
    localStorage.setItem(storageKey(clusterId), JSON.stringify(trimmed))
  } catch { /* quota exceeded */ }
}

function newSessionId() { return Date.now().toString(36) }

function sessionPreview(session: Session): string {
  const first = session.messages.find((m) => m.role === 'user')
  return first ? first.content.slice(0, 60) + (first.content.length > 60 ? '…' : '') : 'Empty session'
}

function formatDate(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const diffDays = Math.floor((now.getTime() - d.getTime()) / 86400000)
  if (diffDays === 0) return `Today ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  if (diffDays === 1) return `Yesterday ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function ChatPanel({ clusterId, snapshot }: { clusterId: string; snapshot: ClusterSnapshot | null }) {
  const { claudeKey } = useClaudeKey()
  const { toolRounds, setToolRounds } = useToolRounds()

  const [sessions, setSessions] = useState<Session[]>([])
  const [currentSessionId, setCurrentSessionId] = useState<string>('')
  const [viewingSessionId, setViewingSessionId] = useState<string | null>(null) // null = current
  const [showHistory, setShowHistory] = useState(false)

  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [runningCommand, setRunningCommand] = useState<string | null>(null)
  const [runningRound, setRunningRound] = useState<number | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  // Load sessions on mount
  useEffect(() => {
    const loaded = loadSessions(clusterId)
    if (loaded.length === 0) {
      const id = newSessionId()
      const initial: Session = { id, startedAt: Date.now(), messages: [] }
      setSessions([initial])
      setCurrentSessionId(id)
    } else {
      setSessions(loaded)
      setCurrentSessionId(loaded[loaded.length - 1].id)
    }
  }, [clusterId])

  // Persist sessions whenever they change
  useEffect(() => {
    if (sessions.length > 0) saveSessions(clusterId, sessions)
  }, [clusterId, sessions])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [sessions, runningCommand, currentSessionId, viewingSessionId])

  const currentSession = sessions.find((s) => s.id === currentSessionId)
  const viewedSession = viewingSessionId ? sessions.find((s) => s.id === viewingSessionId) : currentSession
  const displayMessages = viewedSession?.messages ?? []
  const isViewingHistory = viewingSessionId !== null && viewingSessionId !== currentSessionId

  const updateCurrentMessages = useCallback((updater: (msgs: Message[]) => Message[]) => {
    setSessions((prev) => prev.map((s) =>
      s.id === currentSessionId ? { ...s, messages: updater(s.messages) } : s
    ))
  }, [currentSessionId])

  const newChat = () => {
    const id = newSessionId()
    setSessions((prev) => [...prev, { id, startedAt: Date.now(), messages: [] }])
    setCurrentSessionId(id)
    setViewingSessionId(null)
    setShowHistory(false)
  }

  const resumeSession = (sessionId: string) => {
    setCurrentSessionId(sessionId)
    setViewingSessionId(null)
    setShowHistory(false)
  }

  const deleteSession = (sessionId: string) => {
    setSessions((prev) => {
      const updated = prev.filter((s) => s.id !== sessionId)
      if (updated.length === 0) {
        const id = newSessionId()
        if (sessionId === currentSessionId) setCurrentSessionId(id)
        return [{ id, startedAt: Date.now(), messages: [] }]
      }
      if (sessionId === currentSessionId) {
        setCurrentSessionId(updated[updated.length - 1].id)
        setViewingSessionId(null)
      }
      return updated
    })
  }

  const send = async () => {
    if (!input.trim() || !claudeKey || !snapshot || isViewingHistory) return
    const msgs = currentSession?.messages ?? []
    const userMsg: Message = { role: 'user', content: input }
    const allMessages = [...msgs, userMsg].map((m) => ({ role: m.role, content: m.content }))

    updateCurrentMessages((prev) => [...prev, userMsg, { role: 'assistant', content: '' }])
    setInput('')
    setLoading(true)
    setRunningCommand(null)

    const accumulated = { value: '' }

    const appendText = (text: string) => {
      accumulated.value += text
      const t = accumulated.value
      updateCurrentMessages((prev) => {
        const updated = [...prev]
        updated[updated.length - 1] = { role: 'assistant', content: t }
        return updated
      })
    }

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: allMessages, snapshot, claudeApiKey: claudeKey, clusterId, maxToolRounds: toolRounds }),
      })
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}))
        throw new Error(errBody.error ?? `API error ${res.status}`)
      }
      if (!res.body) throw new Error('No response body')

      const decoder = new TextDecoder()
      const reader = res.body.getReader()
      let buf = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        const lines = (buf + decoder.decode(value)).split('\n')
        buf = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          try {
            const event = JSON.parse(line.slice(6))
            if (event.type === 'text' && event.text) { setRunningCommand(null); setRunningRound(null); appendText(event.text) }
            else if (event.type === 'tool_call' && event.command) { setRunningCommand(event.command); setRunningRound(event.round ?? null) }
            else if (event.type === 'error' && event.message) appendText(`\n[Error: ${event.message}]`)
          } catch { /* skip */ }
        }
      }
    } catch (err) {
      updateCurrentMessages((prev) => {
        const updated = [...prev]
        updated[updated.length - 1] = { role: 'assistant', content: `Error: ${err instanceof Error ? err.message : 'Unknown error'}` }
        return updated
      })
    } finally {
      setLoading(false)
      setRunningCommand(null)
      setRunningRound(null)
    }
  }

  const pastSessions = sessions.filter((s) => s.id !== currentSessionId && s.messages.length > 0)

  return (
    <div className="flex flex-col h-full border-l overflow-hidden">
      {/* Header */}
      <div className="p-3 border-b bg-muted/30 flex items-center justify-between shrink-0">
        <div>
          <p className="font-semibold text-sm">Argus AI</p>
          <p className="text-xs text-muted-foreground">Powered by Claude · knows your cluster state</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 mr-1">
            <span className="text-xs text-muted-foreground">Rounds</span>
            <input
              type="number"
              min={1}
              max={30}
              value={toolRounds}
              onChange={(e) => setToolRounds(Math.max(1, Math.min(30, parseInt(e.target.value, 10) || 1)))}
              className="w-10 text-xs text-center border rounded px-1 py-0.5 bg-background focus:outline-none focus:ring-1 focus:ring-ring"
            />
          </div>
          {pastSessions.length > 0 && (
            <button
              onClick={() => { setShowHistory((v) => !v); setViewingSessionId(null) }}
              className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
            >
              History ({pastSessions.length})
            </button>
          )}
          <button onClick={newChat} className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2">
            New Chat
          </button>
        </div>
      </div>

      {/* History panel */}
      {showHistory && (
        <div className="border-b bg-background shrink-0 max-h-48 overflow-y-auto">
          <div className="p-2 space-y-0.5">
            {[...sessions].reverse().filter((s) => s.messages.length > 0).map((s) => {
              const isCurrent = s.id === currentSessionId
              const isViewing = s.id === viewingSessionId || (isCurrent && !viewingSessionId)
              return (
                <div
                  key={s.id}
                  className={`flex items-center gap-2 rounded px-2 py-1.5 group ${isViewing ? 'bg-muted' : 'hover:bg-muted/50'}`}
                >
                  <button
                    className="flex-1 text-left min-w-0"
                    onClick={() => {
                      setViewingSessionId(isCurrent ? null : s.id)
                      setShowHistory(false)
                    }}
                  >
                    <p className="text-xs font-medium truncate">{sessionPreview(s)}</p>
                    <p className="text-xs text-muted-foreground">{formatDate(s.startedAt)} · {s.messages.length} msgs{isCurrent ? ' · current' : ''}</p>
                  </button>
                  {!isCurrent && (
                    <div className="flex gap-1 opacity-0 group-hover:opacity-100 shrink-0">
                      <button onClick={() => resumeSession(s.id)} className="text-xs text-muted-foreground hover:text-foreground px-1">Resume</button>
                      <button onClick={() => deleteSession(s.id)} className="text-xs text-red-400 hover:text-red-600 px-1">✕</button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Viewing history banner */}
      {isViewingHistory && (
        <div className="px-3 py-1.5 bg-yellow-50 border-b flex items-center justify-between shrink-0">
          <span className="text-xs text-yellow-800">Viewing past session — {viewedSession ? formatDate(viewedSession.startedAt) : ''}</span>
          <button onClick={() => setViewingSessionId(null)} className="text-xs text-yellow-800 underline">Back to current</button>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto min-h-0 p-3">
        {displayMessages.length === 0 && !isViewingHistory && (
          <div className="text-center text-muted-foreground text-sm mt-8 space-y-2">
            <p>Ask me anything about this cluster.</p>
            <p className="text-xs">e.g. "Are my hosts converged?" · "Why is nova not scheduling?" · "Is my backup recent?"</p>
          </div>
        )}
        {displayMessages.map((m, i) => (
          <div key={i} className={`mb-3 ${m.role === 'user' ? 'text-right' : 'text-left'}`}>
            <div className={`inline-block rounded-lg px-3 py-2 text-sm max-w-[90%] text-left whitespace-pre-wrap ${
              m.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted'
            }`}>
              {m.content || (loading && !isViewingHistory && i === displayMessages.length - 1 ? '...' : '')}
            </div>
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      {runningCommand && !isViewingHistory && (
        <div className="px-3 py-2 bg-zinc-900 flex items-center gap-2 shrink-0">
          <span className="w-2 h-2 rounded-full bg-blue-500 animate-pulse shrink-0" />
          <span className="text-xs font-mono text-zinc-300 flex-1 truncate">{runningCommand}</span>
          {runningRound !== null && (
            <span className="text-xs text-zinc-500 shrink-0">round {runningRound} / {toolRounds}</span>
          )}
        </div>
      )}

      {!claudeKey && (
        <div className="p-3 border-t bg-yellow-50 text-xs text-yellow-800 shrink-0">
          No Claude API key set. <a href="/settings" className="underline">Go to Settings</a>
        </div>
      )}

      {/* Input */}
      <div className="p-3 border-t flex gap-2 shrink-0">
        <Input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && send()}
          placeholder={isViewingHistory ? 'Viewing past session…' : snapshot ? 'Ask about your cluster...' : 'Waiting for cluster data...'}
          disabled={loading || !claudeKey || !snapshot || isViewingHistory}
        />
        <Button onClick={send} disabled={loading || !claudeKey || !snapshot || isViewingHistory}>
          {loading ? '...' : 'Send'}
        </Button>
      </div>
    </div>
  )
}
