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
  ready: boolean
  roles: string[]
  memoryUsagePercent?: number
  cpuUsageCores?: number
}

export type PodStatus = {
  name: string
  namespace: string
  ready: string   // "2/3" format
  status: string  // Running | CrashLoopBackOff | Error | Pending | etc.
  restarts: number
  age: string
}

export type AlertType = 'CLBO' | 'NODE_NOT_READY' | 'HIGH_MEMORY' | 'REGION_NOT_READY' | 'POD_NOT_READY'

export type Alert = {
  id: string
  type: AlertType
  severity: 'red' | 'orange'
  message: string
  detectedAt: number
}

export type ClusterSnapshot = {
  clusterId: string
  timestamp: number
  nodes: NodeStatus[]
  pods: PodStatus[]
  alerts: Alert[]
  airctlStatus: string
  hostStatus: string
  connectionError?: string
}

export type HealthBadge = 'Healthy' | 'Degraded' | 'Critical' | 'Unknown'

export type ClusterWithHealth = Cluster & {
  badge: HealthBadge
  lastChecked?: number
}
