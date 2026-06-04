export type RegionSummary = {
  region: string
  fqdn: string
  deploymentStatus: string
  regionHealth: string
  version: string
  desiredServices: number
  readyServices: number
  healthy: boolean
}

export type AirctlStatusResult = {
  ready: boolean
  raw: string
  regions: RegionSummary[]
  errorType: 'none' | 'not_available' | 'unreachable'
  errorDetail: string
}

export function parseAirctlStatus(output: string): AirctlStatusResult {
  const base = { raw: output, regions: [] as RegionSummary[] }

  // Binary not found or config missing (only output is the error sentinel)
  if (!output.trim() || output.trim() === 'AIRCTL_ERROR: airctl not found or config missing') {
    return { ...base, ready: false, errorType: 'not_available', errorDetail: 'airctl not found or config missing' }
  }

  // Airctl ran but exited non-zero — output contains logs + trailing AIRCTL_ERROR sentinel
  const hasErrorSentinel = output.includes('AIRCTL_ERROR:')
  const hasFatalError = /fatal error/i.test(output)
  if (hasErrorSentinel || hasFatalError) {
    // Extract the most relevant error line (first "fatal error" line or last error line)
    const lines = output.split('\n').filter((l) => l.trim())
    const fatalLine = lines.find((l) => /fatal error/i.test(l)) ?? ''
    // Strip timestamps and log level prefix: "2026-06-04T... error fatal error: ..."
    const detail = fatalLine
      .replace(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z\s+\w+\s+/i, '')
      .replace(/^fatal error:\s*/i, '')
      .substring(0, 120) || 'DU API unreachable'
    return { ...base, ready: false, errorType: 'unreachable', errorDetail: detail }
  }

  // Parse deployment blocks
  const regions: RegionSummary[] = []
  const blocks = output.split(/(?=[-]{10,}\s*deployment details)/i).filter((b) => b.trim())

  for (const block of blocks) {
    const get = (key: string) => {
      const m = block.match(new RegExp(`${key}:\\s*(.+)`, 'i'))
      return m ? m[1].trim() : ''
    }
    const region = get('region')
    if (!region) continue

    const desired = parseInt(get('desired services')) || 0
    const ready = parseInt(get('ready services')) || 0
    const health = get('region health')
    const deployment = get('deployment status')

    regions.push({
      region,
      fqdn: get('fqdn'),
      deploymentStatus: deployment,
      regionHealth: health,
      version: get('version'),
      desiredServices: desired,
      readyServices: ready,
      healthy:
        deployment.toLowerCase() === 'ready' &&
        health.toLowerCase().includes('ready') &&
        desired > 0 &&
        ready === desired,
    })
  }

  const ready = regions.length > 0 && regions.every((r) => r.healthy)
  return { ready, raw: output, regions, errorType: 'none', errorDetail: '' }
}
