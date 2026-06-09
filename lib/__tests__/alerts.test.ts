import { describe, it, expect } from 'vitest'
import { detectAlerts, deriveEntity } from '../alerts'
import type { Alert, NodeStatus, PodStatus } from '@/types'

const healthyNode: NodeStatus = { name: '10.0.0.1', ready: true, roles: ['master'] }
const unhealthyNode: NodeStatus = { name: '10.0.0.2', ready: false, roles: ['master'] }
const highMemNode: NodeStatus = { name: '10.0.0.3', ready: true, roles: ['master'], memoryUsagePercent: 90 }

const runningPod: PodStatus = { name: 'nova-api-abc', namespace: 'pnq', ready: '2/2', status: 'Running', restarts: 0, age: '5d', ageMinutes: 7200 }
const clboPod: PodStatus = { name: 'resmgr-xyz', namespace: 'pnq', ready: '0/1', status: 'CrashLoopBackOff', restarts: 12, age: '10m', ageMinutes: 10 }
const pendingPod: PodStatus = { name: 'glance-abc', namespace: 'pnq', ready: '0/1', status: 'Pending', restarts: 0, age: '10m', ageMinutes: 10 }
const degradedPod: PodStatus = { name: 'resmgr-abc', namespace: 'pnq', ready: '6/7', status: 'Running', restarts: 0, age: '10m', ageMinutes: 10 }
const newDegradedPod: PodStatus = { name: 'resmgr-new', namespace: 'pnq', ready: '1/7', status: 'Running', restarts: 0, age: '2m', ageMinutes: 2 }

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

  it('detects Running pod with not-all-containers-ready as POD_DEGRADED', () => {
    const alerts = detectAlerts([healthyNode], [degradedPod], 'Ready', 'clusterId')
    expect(alerts.some((a) => a.type === 'POD_DEGRADED')).toBe(true)
    expect(alerts.find((a) => a.type === 'POD_DEGRADED')?.severity).toBe('orange')
  })

  it('does not fire POD_DEGRADED for pods under 5 minutes old', () => {
    const alerts = detectAlerts([healthyNode], [newDegradedPod], 'Ready', 'clusterId')
    expect(alerts.some((a) => a.type === 'POD_DEGRADED')).toBe(false)
  })
})

describe('deriveEntity', () => {
  it('extracts node entity from NODE_NOT_READY alert', () => {
    const alert: Alert = {
      id: '1', type: 'NODE_NOT_READY', severity: 'red',
      message: 'Node 10.0.0.1 is Not Ready', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('node:10.0.0.1')
  })

  it('extracts node entity from HIGH_MEMORY alert', () => {
    const alert: Alert = {
      id: '1', type: 'HIGH_MEMORY', severity: 'orange',
      message: 'Node 10.0.0.3 memory usage is 90% (threshold: 85%)', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('node:10.0.0.3')
  })

  it('extracts pod entity from CLBO alert', () => {
    const alert: Alert = {
      id: '1', type: 'CLBO', severity: 'red',
      message: 'Pod resmgr-xyz in pnq is CrashLoopBackOff (restarts: 12)', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('pod:resmgr-xyz')
  })

  it('extracts pod entity from POD_NOT_READY alert', () => {
    const alert: Alert = {
      id: '1', type: 'POD_NOT_READY', severity: 'orange',
      message: 'Pod glance-abc in pnq is Pending', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('pod:glance-abc')
  })

  it('extracts pod entity from VAULT_TOKEN_ISSUE alert', () => {
    const alert: Alert = {
      id: '1', type: 'VAULT_TOKEN_ISSUE', severity: 'red',
      message: 'vouch pod vouch-xxx-yyy is CrashLoopBackOff — Vault admin_token may have expired (PCD-7454). Check vault pod logs and renew the token.', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('pod:vouch-xxx-yyy')
  })

  it('returns region:default for REGION_NOT_READY alert', () => {
    const alert: Alert = {
      id: '1', type: 'REGION_NOT_READY', severity: 'red',
      message: 'PCD region is not fully ready — check airctl status', detectedAt: 0,
    }
    expect(deriveEntity(alert)).toBe('region:default')
  })
})
