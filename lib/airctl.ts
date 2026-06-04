export function parseAirctlStatus(output: string): { ready: boolean; raw: string } {
  if (output === 'AIRCTL_ERROR' || !output.trim()) {
    return { ready: false, raw: output }
  }
  const ready = output.includes('Ready') && !output.includes('Not Ready')
  return { ready, raw: output }
}

export function parseHostStatus(output: string): { raw: string; convergedCount: number; totalCount: number } {
  if (output === 'AIRCTL_ERROR' || !output.trim()) {
    return { raw: output, convergedCount: 0, totalCount: 0 }
  }
  // Count lines that contain host IP pattern and "Converged" or similar
  const lines = output.split('\n').filter((l) => l.match(/\d+\.\d+\.\d+\.\d+/))
  const convergedCount = lines.filter((l) => l.toLowerCase().includes('converged')).length
  return { raw: output, convergedCount, totalCount: lines.length }
}
