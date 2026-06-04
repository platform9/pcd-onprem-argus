export function AirctlStatusPanel({ status, hostStatus }: { status: string; hostStatus: string }) {
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">airctl status</p>
        <pre className="text-xs bg-muted rounded p-2 overflow-x-auto whitespace-pre-wrap max-h-32 overflow-y-auto">
          {status || 'No data'}
        </pre>
      </div>
      <div>
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Host Convergence</p>
        <pre className="text-xs bg-muted rounded p-2 overflow-x-auto whitespace-pre-wrap max-h-32 overflow-y-auto">
          {hostStatus || 'No data'}
        </pre>
      </div>
    </div>
  )
}
