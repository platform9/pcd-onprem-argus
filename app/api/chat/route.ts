import { NextRequest } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import db from '@/lib/db'
import { decrypt } from '@/lib/crypto'
import { runSingleCommand, isCommandAllowed, normalizeCommand } from '@/lib/ssh'
import { selectHermioneSkills } from '@/lib/hermione-skills'
import type { ClusterSnapshot } from '@/types'

const DEFAULT_MAX_TOOL_ROUNDS = 5

const PCD_SYSTEM_PROMPT = `You are PCD Onprem Argus, an AI assistant specialized in diagnosing Platform9 PCD (Private Cloud Director) on-prem Kubernetes clusters.

PCD namespace layout:
- airctl-1-*-<region>: OpenStack services (Nova, Neutron, Cinder, Glance, Barbican, Designate, Octavia, Placement, OVN, resmgr, hamgr, RabbitMQ, Percona DB)
- airctl-1-* (infra): Keystone, Dex, OIDC proxy, Vault, Prometheus, Audit
- pf9-utils: Management plane backup cronjob

Key services:
- resmgr: Resource Manager — tracks host state and role convergence
- hamgr: HA Manager (Masakari) — VM high availability
- bbmaster: Orchestrates role assignment on hosts
- hostagent: Agent on each hypervisor that heartbeats to the DU
- ovn-northd / ovn-ovsdb-nb / ovn-ovsdb-sb: OVN SDN control plane

Common issues:
- CLBO in resmgr: check logs for DB connectivity or bbmaster communication
- nova-scheduler down: check RabbitMQ and Percona DB health
- OVN not ready: check ovsdb-nb/sb pod logs and PVC bindings
- Host not converging: check hostagent on the host, resmgr connectivity

You have access to a run_command tool to fetch additional data from the cluster.
Always ground your answers in the cluster snapshot and command output — do not speculate.`

function getAppSecret(): string {
  const s = process.env.APP_SECRET
  if (!s) throw new Error('APP_SECRET required')
  return s
}

type ClusterRow = { id: string; ip: string; ssh_user: string; ssh_key_id: string; node_ips: string }
type KeyRow = { encrypted_key: string }

export async function POST(req: NextRequest) {
  let messages: Anthropic.MessageParam[]
  let snapshot: ClusterSnapshot
  let claudeApiKey: string
  let clusterId: string
  let maxToolRounds: number

  try {
    const body = await req.json()
    messages = body.messages
    snapshot = body.snapshot
    claudeApiKey = body.claudeApiKey
    clusterId = body.clusterId
    maxToolRounds = Math.max(1, Math.min(30, parseInt(body.maxToolRounds, 10) || DEFAULT_MAX_TOOL_ROUNDS))
    if (!messages || !snapshot || !claudeApiKey || !clusterId) {
      return new Response(JSON.stringify({ error: 'messages, snapshot, claudeApiKey, and clusterId required' }), {
        status: 400, headers: { 'Content-Type': 'application/json' },
      })
    }
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    })
  }

  const cluster = db.prepare('SELECT * FROM clusters WHERE id = ?').get(clusterId) as ClusterRow | undefined
  if (!cluster) {
    return new Response(JSON.stringify({ error: 'Cluster not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })
  }

  const keyRow = db.prepare('SELECT encrypted_key FROM ssh_keys WHERE id = ?').get(cluster.ssh_key_id) as KeyRow | undefined
  if (!keyRow) {
    return new Response(JSON.stringify({ error: 'SSH key not found' }), {
      status: 404, headers: { 'Content-Type': 'application/json' },
    })
  }

  const privateKey = decrypt(keyRow.encrypted_key, getAppSecret())

  // Node IPs for fallback (try primary first)
  const nodeIps: string[] = (() => {
    try {
      const parsed: string[] = JSON.parse(cluster.node_ips || '[]')
      if (!parsed.includes(cluster.ip)) parsed.unshift(cluster.ip)
      return parsed.length ? parsed : [cluster.ip]
    } catch { return [cluster.ip] }
  })()

  const client = new Anthropic({ apiKey: claudeApiKey })

  const snapshotContext = `
Current cluster snapshot (${new Date(snapshot.timestamp).toISOString()}):
- Nodes: ${snapshot.nodes.map((n) => `${n.name} (${n.ready ? 'Ready' : 'NOT READY'}${n.memoryUsagePercent ? `, mem: ${n.memoryUsagePercent}%` : ''})`).join(', ')}
- Active alerts: ${snapshot.alerts.length === 0 ? 'None' : snapshot.alerts.map((a) => `[${a.severity.toUpperCase()}] ${a.message}`).join('\n  ')}
- Total pods: ${snapshot.pods.length} (CrashLoopBackOff: ${snapshot.pods.filter((p) => p.status === 'CrashLoopBackOff').length})
- airctl status: ${snapshot.airctlStatus.substring(0, 500)}
${snapshot.usingFallback ? `- WARNING: Running on fallback node ${snapshot.activeNode} — primary node may be down` : ''}
${snapshot.connectionError ? `- CONNECTION ERROR: ${snapshot.connectionError}` : ''}
`

  const tools: Anthropic.Tool[] = [{
    name: 'run_command',
    description: 'Run a read-only kubectl or airctl command on the cluster to get more diagnostic data.',
    input_schema: {
      type: 'object' as const,
      properties: {
        command: {
          type: 'string',
          description: 'The command to run on the cluster. Use "sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml <subcommand>" for any kubectl operation (get, logs, describe, top, exec, etc.), or "airctl <subcommand>" for any airctl operation (status, check, gen-support-bundle, --help, etc.). No shell pipes or redirection.',
        },
        reason: { type: 'string', description: 'Why you need this data' },
      },
      required: ['command', 'reason'],
    },
  }]

  const encoder = new TextEncoder()

  const stream = new ReadableStream({
    async start(controller) {
      const send = (chunk: object) => {
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`)) } catch { /* closed */ }
      }

      const runCommandOnCluster = async (command: string): Promise<string> => {
        const normalized = normalizeCommand(command)
        for (const ip of nodeIps) {
          try {
            const result = await runSingleCommand(ip, cluster.ssh_user, privateKey, normalized)
            return result.stdout || result.stderr || '(no output)'
          } catch { /* try next */ }
        }
        return 'Error: could not connect to any cluster node'
      }

      try {
        // Truncate large tool_result blocks from previous turns to avoid token overflow
        const MAX_TOOL_RESULT_CHARS = 12000
        const truncateMessages = (msgs: Anthropic.MessageParam[]): Anthropic.MessageParam[] =>
          msgs.map((m) => {
            if (m.role !== 'user' || !Array.isArray(m.content)) return m
            const content = m.content.map((block) => {
              if (block.type !== 'tool_result' || typeof block.content !== 'string') return block
              if (block.content.length <= MAX_TOOL_RESULT_CHARS) return block
              return {
                ...block,
                content: block.content.slice(0, MAX_TOOL_RESULT_CHARS) +
                  `\n... [truncated ${block.content.length - MAX_TOOL_RESULT_CHARS} chars]`,
              }
            })
            return { ...m, content }
          })

        let currentMessages: Anthropic.MessageParam[] = truncateMessages([...messages])
        let rounds = 0

        // Hermione skills selected once for the whole conversation turn (not re-computed per tool round)
        const lastUserMessage = currentMessages.findLast((m) => m.role === 'user')
        const lastUserText = Array.isArray(lastUserMessage?.content)
          ? lastUserMessage.content.filter((b): b is Anthropic.TextBlockParam => b.type === 'text').map((b) => b.text).join(' ')
          : (lastUserMessage?.content as string | undefined) ?? ''
        const hermioneContext = selectHermioneSkills(snapshot, lastUserText)
        const baseSystem = `${PCD_SYSTEM_PROMPT}\n\n${snapshotContext}${hermioneContext}`

        while (rounds < maxToolRounds) {
          rounds++
          const isToolRound = rounds > 1
          const response = await client.messages.create({
            model: 'claude-sonnet-4-6',
            // Tool-use rounds only need enough tokens to emit the next tool call
            max_tokens: isToolRound ? 1024 : 2048,
            // Drop Hermione skills from system prompt on tool-use rounds (already in context via round 1)
            system: isToolRound ? `${PCD_SYSTEM_PROMPT}\n\n${snapshotContext}` : baseSystem,
            tools,
            messages: currentMessages,
            stream: false,
          })

          if (response.stop_reason === 'tool_use') {
            // Stream any text that came alongside the tool use
            for (const block of response.content) {
              if (block.type === 'text' && block.text) send({ type: 'text', text: block.text })
            }

            const toolBlocks = response.content.filter(
              (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use'
            )
            if (toolBlocks.length === 0) break

            const toolResults: Anthropic.ToolResultBlockParam[] = []

            for (const toolBlock of toolBlocks) {
              const command = (toolBlock.input as { command: string }).command
              if (!isCommandAllowed(command)) {
                toolResults.push({ type: 'tool_result', tool_use_id: toolBlock.id, content: `Error: command not allowed: ${command}` })
                continue
              }
              send({ type: 'tool_call', command, round: rounds })
              const rawOutput = await runCommandOnCluster(command)
              const output = rawOutput.length > MAX_TOOL_RESULT_CHARS
                ? rawOutput.slice(0, MAX_TOOL_RESULT_CHARS) + `\n... [truncated ${rawOutput.length - MAX_TOOL_RESULT_CHARS} chars]`
                : rawOutput
              toolResults.push({ type: 'tool_result', tool_use_id: toolBlock.id, content: output })
            }

            currentMessages = [
              ...currentMessages,
              { role: 'assistant', content: response.content },
              { role: 'user', content: toolResults },
            ]
            continue
          }

          // End turn — emit text
          for (const block of response.content) {
            if (block.type === 'text') send({ type: 'text', text: block.text })
          }
          break
        }

        send({ type: 'done' })
        controller.close()
      } catch (err) {
        send({ type: 'error', message: err instanceof Error ? err.message : 'Unknown error' })
        controller.close()
      }
    },
  })

  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
  })
}
