import { describe, it, expect } from 'vitest'
import { detectAlerts } from '../alerts'
import type { NodeStatus, PodStatus } from '@/types'

const healthyNode: NodeStatus = { name: '10.0.0.1', ready: true, roles: ['master'] }
const unhealthyNode: NodeStatus = { name: '10.0.0.2', ready: false, roles: ['master'] }
const highMemNode: NodeStatus = { name: '10.0.0.3', ready: true, roles: ['master'], memoryUsagePercent: 90 }

const runningPod: PodStatus = { name: 'nova-api-abc', namespace: 'pnq', ready: '2/2', status: 'Running', restarts: 0, age: '5d' }
const clboPod: PodStatus = { name: 'resmgr-xyz', namespace: 'pnq', ready: '0/1', status: 'CrashLoopBackOff', restarts: 12, age: '10m' }
const pendingPod: PodStatus = { name: 'glance-abc', namespace: 'pnq', ready: '0/1', status: 'Pending', restarts: 0, age: '10m' }

describe('detectAlerts', () => {
  it('returns no alerts for healthy cluster', () => {
    const alerts = detectAlerts([healthyNode], [runningPod], 'airctl_ready_output_with_Ready', 'clusterId')
    expect(alerts).toHaveLength(0)
  })

  it('detects CrashLoopBackOff pod', () => {
    const alerts = detectAlerts([healthyNode], [clboPod], 'Ready', 'clusterId')
    expect(alerts.some((a) => a.type === 'CLBO')).toBe(true)
    expect(alerts.find((a) => a.type === 'CLBO')?.severity).toBe('red')
  })

  it('detects unhealthy node', () => {
    const alerts = detectAlerts([unhealthyNode], [runningPod], 'Ready', 'clusterId')
    expect(alerts.some((a) => a.type === 'NODE_NOT_READY')).toBe(true)
    expect(alerts.find((a) => a.type === 'NODE_NOT_READY')?.severity).toBe('red')
  })

  it('detects high memory node', () => {
    const alerts = detectAlerts([highMemNode], [runningPod], 'Ready', 'clusterId')
    expect(alerts.some((a) => a.type === 'HIGH_MEMORY')).toBe(true)
    expect(alerts.find((a) => a.type === 'HIGH_MEMORY')?.severity).toBe('orange')
  })

  it('detects region not ready', () => {
    const alerts = detectAlerts([healthyNode], [runningPod], 'Not Ready - services degraded', 'clusterId')
    expect(alerts.some((a) => a.type === 'REGION_NOT_READY')).toBe(true)
  })

  it('detects pending pod as POD_NOT_READY', () => {
    const alerts = detectAlerts([healthyNode], [pendingPod], 'Ready', 'clusterId')
    expect(alerts.some((a) => a.type === 'POD_NOT_READY')).toBe(true)
    expect(alerts.find((a) => a.type === 'POD_NOT_READY')?.severity).toBe('orange')
  })
})
