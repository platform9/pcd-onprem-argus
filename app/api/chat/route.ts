import { NextRequest } from 'next/server'
import Anthropic from '@anthropic-ai/sdk'
import type { ClusterSnapshot } from '@/types'

const PCD_SYSTEM_PROMPT = `You are PCD Cluster Copilot, an AI assistant specialized in diagnosing Platform9 PCD (Private Cloud Director) on-prem Kubernetes clusters.

PCD namespace layout:
- airctl-1-*-<region>: OpenStack services (Nova, Neutron, Cinder, Glance, Barbican, Designate, Octavia, Placement, OVN, resmgr, hamgr, RabbitMQ, Percona DB)
- airctl-1-* (infra): Keystone, Dex, OIDC proxy, Vault, Prometheus, Audit
- airctl-1-*-bork: Internal bork environment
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

export async function POST(req: NextRequest) {
  let messages: Anthropic.MessageParam[]
  let snapshot: ClusterSnapshot
  let claudeApiKey: string
  try {
    const body = (await req.json()) as {
      messages: Anthropic.MessageParam[]
      snapshot: ClusterSnapshot
      claudeApiKey: string
    }
    messages = body.messages
    snapshot = body.snapshot
    claudeApiKey = body.claudeApiKey
    if (!messages || !snapshot || !claudeApiKey) {
      return new Response(JSON.stringify({ error: 'messages, snapshot, and claudeApiKey required' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    }
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const client = new Anthropic({ apiKey: claudeApiKey })

  const snapshotContext = `
Current cluster snapshot (${new Date(snapshot.timestamp).toISOString()}):
- Nodes: ${snapshot.nodes.map((n) => `${n.name} (${n.ready ? 'Ready' : 'NOT READY'}${n.memoryUsagePercent ? `, mem: ${n.memoryUsagePercent}%` : ''})`).join(', ')}
- Active alerts: ${snapshot.alerts.length === 0 ? 'None' : snapshot.alerts.map((a) => `[${a.severity.toUpperCase()}] ${a.message}`).join('\n  ')}
- Total pods: ${snapshot.pods.length} (CrashLoopBackOff: ${snapshot.pods.filter((p) => p.status === 'CrashLoopBackOff').length})
- airctl status: ${snapshot.airctlStatus.substring(0, 500)}
${snapshot.connectionError ? `- CONNECTION ERROR: ${snapshot.connectionError}` : ''}
`

  const tools: Anthropic.Tool[] = [
    {
      name: 'run_command',
      description: 'Run a read-only kubectl or airctl command on the cluster to get more diagnostic data.',
      input_schema: {
        type: 'object' as const,
        properties: {
          command: {
            type: 'string',
            description: 'The command to run. Must start with: "sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml get|logs|describe" or "airctl status|host-status"',
          },
          reason: { type: 'string', description: 'Why you need this data' },
        },
        required: ['command', 'reason'],
      },
    },
  ]

  const systemWithSnapshot = `${PCD_SYSTEM_PROMPT}\n\n${snapshotContext}`

  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (chunk: object) =>
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`))

      const currentMessages = [...messages]

      const runTurn = async () => {
        const response = await client.messages.create({
          model: 'claude-sonnet-4-6',
          max_tokens: 2048,
          system: systemWithSnapshot,
          tools,
          messages: currentMessages,
          stream: false,
        })

        if (response.stop_reason === 'tool_use') {
          const toolUseBlock = response.content.find((b) => b.type === 'tool_use')
          if (toolUseBlock && toolUseBlock.type === 'tool_use') {
            send({ type: 'tool_call', name: toolUseBlock.name, input: toolUseBlock.input })
            // Signal frontend to execute the command and re-call /api/chat with tool_result appended
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ type: 'need_tool_result', toolUseId: toolUseBlock.id, command: (toolUseBlock.input as { command: string }).command })}\n\n`)
            )
          } else {
            send({ type: 'error', message: 'tool_use stop reason but no tool_use block found' })
          }
          controller.close()
          return
        }

        // End turn — stream text content
        for (const block of response.content) {
          if (block.type === 'text') {
            send({ type: 'text', text: block.text })
          }
        }
        send({ type: 'done' })
        controller.close()
      }

      try {
        await runTurn()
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
