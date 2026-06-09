export type SSHKey = {
  id: string
  name: string
  createdAt: number
}

export type Cluster = {
  id: string
  name: string
  ip: string
  sshUser: string
  sshKeyId: string
  createdAt: number
}

export type NodeStatus = {
  name: string
  ip?: string
  ready: boolean
  roles: string[]
  memoryUsagePercent?: number
  cpuUsageCores?: number
  cpuUsagePercent?: number
}

export type PodStatus = {
  name: string
  namespace: string
  ready: string   // "2/3" format
  status: string  // Running | CrashLoopBackOff | Error | Pending | etc.
  restarts: number
  age: string
  ageMinutes: number
  memoryLimitMiB?: number  // sum of container memory limits from spec
  lastOOMKilled?: boolean  // true if any container's lastState was OOMKilled
}

export type AlertType = 'CLBO' | 'NODE_NOT_READY' | 'HIGH_MEMORY' | 'REGION_NOT_READY' | 'POD_NOT_READY' | 'POD_DEGRADED' | 'VAULT_TOKEN_ISSUE' | 'HIGH_CPU' | 'HIGH_DISK' | 'MEMORY_TREND' | 'CPU_TREND' | 'HIGH_POD_MEMORY' | 'OOM_KILLED'

export type Alert = {
  id: string
  type: AlertType
  severity: 'red' | 'orange'
  message: string
  detectedAt: number
  firstSeenAt?: number
}

export type AlertIncident = {
  id: string
  type: AlertType
  entity: string      // "pod:<name>" | "node:<ip>" | "region:default"
  firedAt: number
  resolvedAt: number
  durationMs: number  // resolvedAt - firedAt
}

export type ClusterSnapshot = {
  clusterId: string
  timestamp: number
  nodes: NodeStatus[]
  pods: PodStatus[]
  alerts: Alert[]
  airctlStatus: string
  activeNode?: string
  usingFallback?: boolean
  connectionError?: string
  alertHistory: AlertIncident[]
}

export type HealthBadge = 'Healthy' | 'Degraded' | 'Critical' | 'Unknown'

export type ClusterWithHealth = Cluster & {
  badge: HealthBadge
  lastChecked?: number
}

export type KubeEvent = {
  type: string        // "Normal" | "Warning"
  reason: string
  message: string
  count: number
  lastTimestamp: string  // ISO-8601
}

export type NodeMetricRow = {
  nodeName: string
  timestamp: number
  memoryPct: number | null
  cpuPct: number | null
  diskPct: number | null
}
