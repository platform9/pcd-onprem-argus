import type { ClusterSnapshot } from '@/types'

type Skill = { name: string; keywords: string[]; alertKeywords: string[]; content: string }

// On-prem namespace note injected before skill content
const ONPREM_NOTE = `**On-prem namespace mapping:** Skills reference SaaS DU namespace names (pf9-nova, pf9-glance, pcd-region-one, etc.). On this on-prem cluster, OpenStack services run under a namespace matching the airctl region pattern. Find it with: \`sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml get ns | grep airctl\` — use the actual namespace in kubectl commands instead of the skill's namespace name.`

const SKILLS: Skill[] = [
  {
    name: 'Nova (Compute)',
    keywords: ['nova', 'vm', 'compute', 'scheduler', 'conductor', 'boot', 'instance', 'migration', 'placement', 'libvirt', 'virsh', 'build', 'vcpu', 'flavor'],
    alertKeywords: ['nova', 'nova-compute', 'nova-scheduler', 'nova-conductor', 'nova-api', 'placement'],
    content: `## Nova (OpenStack Compute) — PCD On-Prem

**Impact when broken:** VMs cannot be created; existing VMs may be affected during conductor/scheduler outages.

### DU-side pods (namespace: pf9-nova / airctl region namespace)
| Pod | Role |
|---|---|
| nova-api-metadata | Nova API calls + metadata service |
| nova-api-osapi | OpenStack Compute REST API |
| nova-conductor | DB broker — compute nodes never touch DB directly |
| nova-scheduler | Selects best host based on flavor/image/resources |
| nova-cell-setup | CronJob (every 2 min); maps newly authorized hosts into Nova cells |
| nova-novncproxy | WebSocket proxy for VM console (port 6080) |
| placement-api | Resource inventory + allocation tracking |

### Key Diagnostic Commands (kubectl-based)
\`\`\`bash
# Scheduler: host selection
kubectl -n <region-ns> logs deploy/nova-scheduler --since=30m | grep -E "selected host|No valid host"

# Conductor: quota/scheduling failures
kubectl -n <region-ns> logs deploy/nova-conductor --since=30m | grep -E "Quota exceeded|build failed|Successfully scheduled"

# Placement: allocation candidates
kubectl -n <region-ns> logs deploy/placement-api --since=30m | grep -E "allocation candidates|409 Conflict|consumer generation"

# Correlate by instance UUID
INST=<uuid>
kubectl -n <region-ns> logs deploy/nova-conductor --since=2h | grep $INST
kubectl -n <region-ns> logs deploy/placement-api --since=2h | grep $INST

# nova-cell-setup: new host not visible to nova
kubectl -n <region-ns> get cronjobs
kubectl -n <region-ns> logs job/nova-cell-setup-<id>

# All nova pod status
kubectl -n <region-ns> get pods | grep nova
\`\`\`

### Failure Patterns
| Symptom | Log signature | Action |
|---|---|---|
| Instance stuck in BUILD | \`No valid host found\` / \`Port binding failed\` | Check scheduler (placement resources), neutron (port binding) |
| Migration fails | \`Unable to access shared storage\` / \`No route to host\` | Verify shared storage, libvirt config, migration network IP |
| Boot from Image fails | \`Failed to download image from glance\` / \`Quota exceeded\` | Check quotas, Glance health, Neutron port creation |
| Boot from Volume fails | \`timeout waiting for cinder\` / \`Failed to bind neutron port\` | Check Cinder service, quotas |
| Console not available | \`Console auth token not found\` / \`Connection refused\` | Restart consoleauth pod, check port 6080 |
| No valid host (Placement) | \`No allocation candidates found\` | Host resources not reported; trait mismatch |
| Placement 409 | \`consumer generation conflict\` | Stale allocations from prior failed migration |`,
  },

  {
    name: 'Cinder (Block Storage)',
    keywords: ['cinder', 'volume', 'storage', 'persistent', 'backend', 'nfs', 'iscsi', 'pure', 'hitachi', 'infinidat', 'disk', 'attach', 'detach'],
    alertKeywords: ['cinder', 'cinder-api', 'cinder-scheduler', 'cinder-volume'],
    content: `## Cinder (Block Storage) — PCD On-Prem

**Impact when broken:** Volume CRUD operations fail; boot-from-volume VMs cannot be created.

### DU-side pods (namespace: pf9-cinder / airctl region namespace)
| Pod | Role |
|---|---|
| cinder-api | REST API — volume CRUD requests |
| cinder-scheduler | Selects backend for volume placement |

### Host-side (Persistent Storage role)
- Package: \`pf9-cindervolume-base\`
- Config: \`/opt/pf9/etc/pf9-cindervolume-base/conf.d/cinder.conf\`
- Log: \`/var/log/pf9/cindervolume-base.log\`

### Key Diagnostic Commands
\`\`\`bash
# Service health
kubectl -n <region-ns> logs deploy/cinder-api --since=30m | grep -E "ERROR|500|volume"
kubectl -n <region-ns> logs deploy/cinder-scheduler --since=30m | grep -E "ERROR|No valid|backend"
kubectl -n <region-ns> get pods | grep cinder

# NFS mounts (on persistent-storage hosts)
# kubectl exec into a cinder-volume pod:
kubectl -n <region-ns> exec -it <cinder-volume-pod> -- mount | grep pf9

# Time sync check (critical — cinder ops fail with time drift)
kubectl -n <region-ns> exec -it <cinder-volume-pod> -- timedatectl
\`\`\`

### Runbook: Volume Issues
1. Check cinder pods are running — \`kubectl -n <region-ns> get pods | grep cinder\`
2. Check cinder-api and cinder-scheduler logs for errors.
3. If volume stuck \`creating\` → check cindervolume-base.log on the filtered host.
4. Verify storage capacity on backends.
5. Check NTP sync — time drift causes inconsistent cinder errors.

### Common Failures
| Symptom | Likely Cause |
|---|---|
| Volume stuck \`creating\` | Backend unreachable, NFS not mounted, iSCSI login failure |
| Attachment failure | Multipath not configured, host package missing |
| Scheduler: No valid host | All backends at capacity or disabled |`,
  },

  {
    name: 'Neutron / OVN Networking',
    keywords: ['neutron', 'network', 'port', 'subnet', 'router', 'floating', 'ml2', 'ovn', 'ip', 'connectivity', 'security group', 'rbac', 'vxlan', 'vni', 'l2'],
    alertKeywords: ['neutron', 'neutron-server', 'ovn-northd', 'ovn-relay'],
    content: `## Neutron / OVN — PCD On-Prem

**Critical distinction:** Neutron-server is control plane API only. It does NOT install OVS flows. Data plane runs entirely within OVN stack. Neutron restart = control-plane outage only — existing VM traffic continues.

### Architecture
\`\`\`
OpenStack API → neutron-server (ML2/OVN driver)
  → OVN Northbound DB → ovn-northd → OVN SB DB → ovn-controller (per host)
\`\`\`

### Upgrade / Scale Order (critical)
\`\`\`
Scale DOWN: neutron-server → ovn-relay → ovn-northd
Scale UP:   ovn-northd → ovn-relay → neutron-server
\`\`\`

### Impact of Neutron Restart
| Traffic | Impact |
|---|---|
| Existing VM-to-VM (established flows) | None — flows live in OVS kernel |
| Existing TCP sessions | None — conntrack state in kernel |
| New VM provisioning | Fails for duration |
| Floating IP assignment | Fails for duration |

### Key Diagnostic Commands
\`\`\`bash
# Neutron pod status
kubectl -n <region-ns> get pods | grep -E "neutron|ovn"

# Neutron server logs
kubectl -n <region-ns> logs deploy/neutron-server --since=30m | grep -E "ERROR|port binding|router"

# OVN northd logs
kubectl -n <region-ns> logs deploy/ovn-northd --since=30m | grep ERROR

# OVN controller logs (on host via kubectl exec or SSH)
# /var/log/pf9/ovn/ovn-controller.log

# Flow count on br-int (healthy = > 10)
# kubectl exec into ovs pod or SSH to host:
# ovs-ofctl dump-flows br-int | grep -vc "^NXST"

# OVN bridge mapping (on host)
# ovs-vsctl get open . external_ids:ovn-bridge-mappings
\`\`\`

### Common Failure Modes
| Symptom | Likely Cause | Action |
|---|---|---|
| Floating IP stuck DOWN | Port not bound or NAT not in OVN NB | Check neutron-server logs; check OVN NB NAT rule |
| Flow count=0 after restart | wait_before_clear=0, DB offline during restart | Set wait_before_clear=30000+ before any upgrade |
| New VMs get no IP | Neutron port binding failed | Check ml2_port_bindings vif_type — if unbound, check ovn-controller logs |
| RBAC error on shared network | Router attached, RBAC dependency | Detach routers → remove RBAC policy → re-share |`,
  },

  {
    name: 'Glance (Image Service)',
    keywords: ['glance', 'image', 'upload', 'download', 'visibility', 'qcow2', 'raw', 'imagelibrary', 'image library'],
    alertKeywords: ['glance', 'glance-api', 'pf9-glance'],
    content: `## Glance (Image Service) — PCD On-Prem

**Impact when broken:** Image uploads/downloads fail; VMs cannot be created from images.

### DU-side pods (namespace: pf9-glance / airctl region namespace)
| Pod | Role |
|---|---|
| glance-api | REST API — image CRUD, upload, download |
| pf9-nginx | Upload proxy |

### Host-side (VM Image Library role)
- Service: \`pf9-glance-api.service\` (active) — pf9-imagelibrary.service is NOT used in PCD
- Image storage: \`/var/opt/imagelibrary/data/glance\` OR \`/var/lib/glance/images/glance\`
- Log: \`/var/log/pf9/glance-api.log\`

### Key Diagnostic Commands
\`\`\`bash
# Glance pod status
kubectl -n <region-ns> get pods | grep glance

# Upload success
kubectl -n <region-ns> logs deploy/glance-api --since=1h | grep -E "Created image|status set to active|201 Created"

# Upload failure
kubectl -n <region-ns> logs deploy/glance-api --since=1h | grep -E "No space left|Permission denied|Unsupported image format|500 Internal"

# Download failure
kubectl -n <region-ns> logs deploy/glance-api --since=1h | grep -E "Image not found|backend unreachable|404 Not Found"

# Visibility issues (returns count=0)
kubectl -n <region-ns> logs deploy/glance-api --since=1h | grep "count=0"

# Correlate by image UUID
IMAGE=<uuid>
kubectl -n <region-ns> logs deploy/glance-api --since=2h | grep $IMAGE
\`\`\`

### Failure Patterns
| Scenario | Good | Bad | Fix |
|---|---|---|---|
| Image upload | 201 + 204 + status=active | 500, No space, Permission denied | Free storage, fix permissions |
| Image not visible | GET count > 0 | count=0 | Fix visibility=public, check project |
| Image download | 200 OK + Streaming | 404 Not Found, 500 | Validate image ID, check Glance backend |`,
  },

  {
    name: 'OVN Internals',
    keywords: ['ovn', 'ovs', 'flow', 'vxlan', 'br-int', 'br-phy', 'wait_before_clear', 'ofctrl', 'packet loss', 'openflow', 'tunnel', 'bfd', 'chassis', 'controller'],
    alertKeywords: ['ovn-controller', 'ovn-northd', 'ovsdb', 'br-int'],
    content: `## OVN Internals — PCD On-Prem

**Key constraint:** br-int runs with fail_mode=secure. Empty flow table = all packets dropped, no fallback.

### Architecture
\`\`\`
OVN NB DB → ovn-northd → OVN SB DB → ovn-controller (per host) → OVS br-int (kernel)
\`\`\`

### Critical Config: ovn-ofctrl-wait-before-clear
\`\`\`bash
ovs-vsctl set open . external_ids:ovn-ofctrl-wait-before-clear=<ms>
\`\`\`
| Value | Effect |
|---|---|
| 0 (default, NOT SET) | Clears br-int immediately on DB disconnect → packet loss |
| 30000 (30s) | Holds existing flows while reconnecting; atomic bundle fires when ready |
| 1800000 (30 min) | Safe during DB PVC migrations |

**Persistence:** Lives in OVS kernel DB on the host. Survives pod restarts.

### OVN Controller State Machine
| State | What happens |
|---|---|
| S_WAIT_BEFORE_CLEAR | Pre-computes full desired flow set from SB DB; holds existing flows |
| S_CLEAR_FLOWS | Atomic bundle: DELETE ALL + new flows in one kernel operation |
| S_UPDATE_FLOWS | Incremental reconciliation for ongoing changes |

### Diagnostic Commands
\`\`\`bash
# Flow count on br-int (healthy = > 10)
# SSH to host or kubectl exec into OVS pod:
ovs-ofctl dump-flows br-int | grep -vc "^NXST"

# OVN controller connected and registered
ovs-vsctl get open . external_ids:ovn-ofctrl-wait-before-clear
systemctl status pf9-neutron-ovn-controller

# OVN SB DB — chassis registered
# kubectl exec into ovn pod: ovn-sbctl show | grep <hostname>

# VXLAN tunnels to remote chassis
ovs-vsctl show | grep -A3 "type: vxlan"

# BFD status on tunnels
ovs-vsctl list Interface | grep -A5 bfd_status
\`\`\`

### Zero-Downtime Upgrade Order
\`\`\`
Phase 0: Set wait_before_clear=1800000 on ALL nodes
Phase 1: Scale DOWN neutron → relay → northd → [DB work] → northd → relay → neutron
Phase 2: Rolling restart (25 nodes/batch, wait_before_clear=30000)
\`\`\`

### Failure: Flow Count = 0
- **Cause:** wait_before_clear=0 + DB went offline during pod restart
- **Fix:** Set wait_before_clear=30000+ before any future upgrades. For immediate recovery, restart ovn-controller pod after DB is back up.

### OVS Bridge Layout
\`\`\`
br-phy1 ── ens3 (physical NIC, IP migrated here on role assignment)
  └── patch-provnet-*-to-br-int (provider network patch port, created lazily on first provider VM)

br-int ── patch ports, VM TAP interfaces, VXLAN tunnel ports
  └── fail_mode: secure
\`\`\``,
  },

  {
    name: 'PCD Platform (resmgr / hostagent / airctl)',
    keywords: ['resmgr', 'hostagent', 'bbmaster', 'host', 'convergence', 'converging', 'airctl', 'comms', 'sidekick', 'role', 'deauth', 'authorize', 'pf9', 'lifecycle', 'onprem', 'k3s'],
    alertKeywords: ['resmgr', 'hostagent', 'bbmaster', 'comms', 'sidekick', 'vouch', 'vault', 'pf9-ha'],
    content: `## PCD Platform — resmgr / hostagent / airctl (On-Prem)

### Key Services
| Service | Role |
|---|---|
| resmgr | Host-role orchestration and state machine; tracks host→role intent, drives convergence |
| hostagent | Host-side agent; heartbeats, receives work, participates in convergence |
| bbmaster | DU-side coordinator; receives host status, creates per-host queues, pushes config |
| pf9-sidekick | Host-side watchdog; monitors local services, support-bundle generation |
| comms | Host-side bridge to DU; outbound-443 model, SNI routing through firewalls |
| pf9-muster | Convergence driver; enforces expected package and service state |

### Host Lifecycle State Machine
\`\`\`
not-applied → start-apply → pre-auth → auth-converging → auth-converged → applied
\`\`\`

### Key Diagnostic Commands
\`\`\`bash
# All DU pods status
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml get pods -A | grep -E "resmgr|bbmaster|hamgr|vouch"

# resmgr / bbmaster logs
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml -n <region-ns> logs deploy/pf9-resmgr --since=30m | grep -E "ERROR|host|convergence"
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml -n <region-ns> logs deploy/pf9-bbmaster --since=30m | grep ERROR

# Vouch / Vault (VAULT_TOKEN_ISSUE)
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml -n <infra-ns> logs <vouch-pod> --since=30m | grep -E "ERROR|token|vault|401|403"
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml -n <infra-ns> logs <vault-pod> --since=30m | grep -E "ERROR|token|expire"

# airctl status
airctl status --config /opt/pf9/airctl/conf/airctl-config.yaml

# K3s node status
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml get nodes
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml describe node <node-name>
\`\`\`

### Host-side Logs
| Log | Purpose |
|---|---|
| /var/log/pf9/hostagent.log | Host agent heartbeats, role work, convergence |
| /var/log/pf9/ostackhost.log | OpenStack host role application |
| /var/log/pf9/comms/comms.log | DU connectivity (outbound 443 tunnel) |
| /var/log/pf9/sidekick/sidekick.log | Watchdog, support bundle generation |
| /var/log/pf9/ovn/ovn-controller.log | OVN controller state and flow sync |

### Common Issues
| Symptom | Cause | Action |
|---|---|---|
| Host stuck in auth-converging | Role install failed, package download issue | Check hostagent.log + ostackhost.log |
| resmgr CLBO | DB connectivity issue or bbmaster communication failure | Check resmgr logs + Percona DB health |
| vouch CrashLoopBackOff | Vault admin_token expired (PCD-7454) | Check vault pod logs, renew admin_token |
| K3s node NotReady | kubelet failure, network partition | kubectl describe node, check journalctl -u k3s |`,
  },

  {
    name: 'VMHA (VM High Availability)',
    keywords: ['vmha', 'hamgr', 'masakari', 'evacuation', 'evacuate', 'ha', 'pf9-ha', 'consul', 'pf9-ha-slave', 'host failure', 'libvirt exporter'],
    alertKeywords: ['hamgr', 'masakari', 'pf9-ha', 'pf9-consul'],
    content: `## VMHA (VM High Availability) — PCD On-Prem

**Impact when broken:** Host failures leave VMs down permanently — no automatic recovery.

### Architecture
| Component | Location | Role |
|---|---|---|
| HAMGR | DU (port 9083) | Orchestrates host health monitoring; triggers Masakari on confirmed failure |
| pf9-ha-slave | Each host | Reports peer host health to HAMGR via libvirt exporter checks |
| pf9-consul | Each host | Consul cluster for distributed failure detection |
| Masakari API | DU | Receives host-down notifications |
| Masakari Engine | DU | Processes notifications; calls Nova to evacuate VMs |

### Prerequisites
- Shared storage: all hosts must access same storage (SAN/NAS) — local storage VMs cannot be evacuated
- Minimum 2 hosts for VMHA activation; 4+ recommended
- VMHA enabled in cluster blueprint

### Timing Reference
| Event | Timeout |
|---|---|
| Host list poll | 127 seconds |
| Host status report | 59 seconds |
| HAMGR cooldown | 150 seconds (waits before triggering Masakari) |
| Masakari host-down wait | 180 seconds (waits for Nova to mark compute down) |

### Key Diagnostic Commands
\`\`\`bash
# HAMGR and Masakari pod status
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml get pods -A | grep -E "hamgr|masakari"

# HAMGR logs
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml -n <region-ns> logs deploy/pf9-hamgr --since=30m | grep -E "ERROR|host|cooldown|evacuat"

# Masakari engine logs (evacuation flow)
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml -n <region-ns> logs deploy/masakari-engine --since=1h | grep -E "Processing notification|evacuate|COMPUTE_HOST"
\`\`\`

### Evacuation Log Signatures
\`\`\`
INFO Processing notification <uuid> of type: COMPUTE_HOST
INFO Sleeping 180 sec before starting recovery thread...
INFO Call evacuate command for instance <uuid>
INFO Notification <uuid> exits with status: finished.
\`\`\`

### Host-Down Detection Log (pf9-vmha-agent)
\`\`\`
ERROR unable to get metrics from libvirt exporter: dial tcp <host>:9177: connection refused
ERROR unable to get metrics from libvirt exporter: context deadline exceeded
\`\`\`

### Active Known Issues
| JIRA | Summary |
|---|---|
| PCD-6415 | Host down not detected in scale setup |
| PCD-6371 | Evacuated host re-entering cooldown incorrectly |
| PCD-6333 | Hostconfig fails — liveMigrationInterface is null |`,
  },

  {
    name: 'DRR (Dynamic Resource Rebalancing)',
    keywords: ['drr', 'watcher', 'rebalance', 'drs', 'migration priority', 'overload', 'cpu 80', 'memory 80', 'consolidation'],
    alertKeywords: ['watcher', 'watcher-engine', 'drr'],
    content: `## DRR (Dynamic Resource Rebalancing) — PCD On-Prem

DRR monitors host CPU and memory via Prometheus and live-migrates VMs from overloaded hosts (> 80%) to less-loaded ones.

**Key difference from VMware DRS:** DRR is reactive (responds when host > 80%), not proactive.

### Components
| Component | Where | Role |
|---|---|---|
| Watcher | DU (K8s pod) | Decision engine — evaluates host usage, triggers migrations |
| DU Prometheus | DU | Stores all metrics queried by Watcher |
| node-exporter | Each host | OS-level CPU/mem metrics |
| libvirt-exporter | Each host (port 9177) | Per-VM CPU/mem from libvirt |

### Algorithm
1. Fetch host list and VM list from Nova
2. For each host where CPU or memory > 80%:
   - Sort VMs by migration priority: high → default → low (skip never)
   - Within each group, sort by utilization descending (heaviest first)
   - Live-migrate VMs until source host drops below 80%
3. Repeat at configured frequency (10/15/20 min)

### VM Migration Priorities (via VM metadata key \`pf9_migration_priority\`)
| Priority | Behavior |
|---|---|
| high | Migrated first |
| default | Middle priority |
| low | Migrated last |
| never | Never migrated by DRR |

### Key Diagnostic Commands
\`\`\`bash
# Watcher pods
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml -n <region-ns> get pods | grep watcher

# Watcher logs for DRR run
sudo kubectl --kubeconfig /etc/rancher/k3s/k3s.yaml -n <region-ns> logs deploy/watcher-engine --since=30m | grep -E "migration|overload|consolidat"

# node-exporter running on host (SSH)
systemctl status node-exporter

# libvirt-exporter check (SSH to host)
curl http://localhost:9177/metrics | grep libvirt_domain_vcpu
\`\`\`

### Known Issues
| JIRA | Summary |
|---|---|
| PCD-6339 | DRR endpoint unhealthy in scale setup |
| PCD-6369 | DRR policy violation endpoint not working |`,
  },
]

export function selectHermioneSkills(snapshot: ClusterSnapshot, userMessage: string): string {
  const msgLower = userMessage.toLowerCase()
  const alertMessages = snapshot.alerts.map((a) => a.message.toLowerCase()).join(' ')
  const podNames = snapshot.pods.map((p) => p.name.toLowerCase()).join(' ')

  const scored = SKILLS.map((skill) => {
    let score = 0
    for (const kw of skill.keywords) {
      if (msgLower.includes(kw)) score += 2
      if (alertMessages.includes(kw)) score += 1
    }
    for (const kw of skill.alertKeywords) {
      if (podNames.includes(kw)) score += 3
      if (alertMessages.includes(kw)) score += 2
    }
    return { skill, score }
  })

  const selected = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map((s) => s.skill)

  if (selected.length === 0) return ''

  const blocks = selected.map((s) => `### ${s.name}\n\n${s.content}`).join('\n\n---\n\n')
  return `\n\n---\n## Hermione Skills (PCD Knowledge Base)\n\n${ONPREM_NOTE}\n\n${blocks}`
}
