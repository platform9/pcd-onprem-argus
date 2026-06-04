import { describe, it, expect } from 'vitest'
import { parseTopNodes } from '../kubectl'

describe('parseTopNodes', () => {
  it('parses both CPU% and memory% from kubectl top nodes output', () => {
    const output = `node1   250m   12%   4000Mi   62%
node2   100m   5%    2000Mi   30%`
    const map = parseTopNodes(output)
    expect(map.get('node1')).toEqual({ cpuPct: 12, memoryPct: 62 })
    expect(map.get('node2')).toEqual({ cpuPct: 5, memoryPct: 30 })
  })

  it('returns empty map for METRICS_UNAVAILABLE', () => {
    expect(parseTopNodes('METRICS_UNAVAILABLE').size).toBe(0)
  })

  it('returns empty map for empty string', () => {
    expect(parseTopNodes('').size).toBe(0)
  })

  it('skips lines with fewer than 5 columns', () => {
    const output = `node1   250m   12%   4000Mi   62%
badline withonly threeparts`
    const map = parseTopNodes(output)
    expect(map.size).toBe(1)
    expect(map.has('node1')).toBe(true)
  })

  it('skips lines where percentages are not numbers', () => {
    const output = `node1   250m   N/A%   4000Mi   N/A%`
    expect(parseTopNodes(output).size).toBe(0)
  })
})
