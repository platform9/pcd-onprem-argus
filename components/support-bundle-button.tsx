'use client'
import { useState } from 'react'
import { Button } from '@/components/ui/button'

type Props = { clusterId: string }

type State = 'idle' | 'running' | 'done' | 'error'

export function SupportBundleButton({ clusterId }: Props) {
  const [state, setState] = useState<State>('idle')
  const [output, setOutput] = useState('')
  const [showOutput, setShowOutput] = useState(false)

  const trigger = async () => {
    setState('running')
    setOutput('')
    try {
      const res = await fetch(`/api/support-bundle/${clusterId}`, { method: 'POST' })
      const data = await res.json()
      if (!res.ok || data.error) {
        setOutput(data.error ?? `HTTP ${res.status}`)
        setState('error')
      } else {
        setOutput(data.output ?? '')
        setState('done')
        setShowOutput(true)
      }
    } catch (err) {
      setOutput(err instanceof Error ? err.message : 'Network error')
      setState('error')
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <Button
          variant={state === 'idle' || state === 'error' ? 'default' : 'outline'}
          size="sm"
          onClick={trigger}
          disabled={state === 'running'}
          className={`text-xs gap-1.5 ${state === 'idle' ? 'shadow-sm' : ''}`}
        >
          {state === 'running' ? (
            <span className="flex items-center gap-1.5">
              <span className="animate-spin inline-block w-3 h-3 border border-current border-t-transparent rounded-full" />
              Generating... (may take minutes)
            </span>
          ) : state === 'done' ? (
            '✓ Bundle generated'
          ) : state === 'error' ? (
            '✗ Failed — retry?'
          ) : (
            'Generate Support Bundle'
          )}
        </Button>

        {state === 'done' && (
          <a
            href={`/api/support-bundle/${clusterId}/download`}
            download
            className="text-xs text-blue-600 hover:text-blue-800 underline underline-offset-2"
          >
            Download bundle
          </a>
        )}

        {(state === 'done' || state === 'error') && output && (
          <button
            onClick={() => setShowOutput((v) => !v)}
            className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
          >
            {showOutput ? 'Hide output' : 'Show output'}
          </button>
        )}

        {state === 'idle' && (
          <span className="text-xs text-muted-foreground">Runs airctl gen-support-bundle on the cluster</span>
        )}
      </div>

      {showOutput && output && (
        <pre className="text-xs bg-muted rounded p-2 overflow-x-auto whitespace-pre-wrap max-h-48 overflow-y-auto font-mono">
          {output}
        </pre>
      )}
    </div>
  )
}
