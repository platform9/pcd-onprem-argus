'use client'
import { useState } from 'react'
import { parseAirctlStatus } from '@/lib/airctl'

export function AirctlStatusPanel({ status, usingFallback }: { status: string; usingFallback?: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const { regions, errorType, errorDetail, raw } = parseAirctlStatus(status)

  // Strip the trailing AIRCTL_ERROR sentinel from the displayed raw output
  const displayRaw = raw.replace(/\nAIRCTL_ERROR:[^\n]*$/m, '').trimEnd()

  if (errorType === 'not_available') {
    return (
      <div className="text-xs rounded p-2 bg-muted text-muted-foreground space-y-0.5">
        <p className="font-medium text-foreground">Not available</p>
        <p>{usingFallback ? 'Primary node is down — airctl unavailable from this node' : errorDetail}</p>
      </div>
    )
  }

  if (errorType === 'unreachable') {
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-orange-100 text-orange-800">
            Unstable
          </span>
          <span className="text-xs text-muted-foreground truncate">{errorDetail}</span>
        </div>
        <button
          onClick={() => setExpanded((v) => !v)}
          className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
        >
          {expanded ? 'Hide details' : 'View error details'}
        </button>
        {expanded && (
          <pre className="text-xs bg-muted rounded p-2 overflow-x-auto whitespace-pre-wrap max-h-48 overflow-y-auto">
            {displayRaw}
          </pre>
        )}
      </div>
    )
  }

  if (!status.trim()) return <p className="text-xs text-muted-foreground">No data</p>

  const allHealthy = regions.length > 0 && regions.every((r) => r.healthy)
  const unhealthy = regions.filter((r) => !r.healthy)

  return (
    <div className="space-y-2">
      {regions.length > 0 ? (
        <div className="space-y-1.5">
          {regions.map((r) => (
            <div key={r.region} className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground truncate max-w-[60%]" title={r.fqdn}>
                {r.region}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-xs text-muted-foreground">{r.readyServices}/{r.desiredServices} svc</span>
                <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                  r.healthy ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                }`}>
                  {r.healthy ? 'Healthy' : 'Not Healthy'}
                </span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No regions found</p>
      )}

      {regions.length > 0 && !allHealthy && (
        <p className="text-xs text-red-600 font-medium">
          {unhealthy.length} region{unhealthy.length !== 1 ? 's' : ''} not healthy
        </p>
      )}

      <button
        onClick={() => setExpanded((v) => !v)}
        className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
      >
        {expanded ? 'Hide details' : 'View full output'}
      </button>

      {expanded && (
        <pre className="text-xs bg-muted rounded p-2 overflow-x-auto whitespace-pre-wrap max-h-64 overflow-y-auto">
          {displayRaw}
        </pre>
      )}
    </div>
  )
}
