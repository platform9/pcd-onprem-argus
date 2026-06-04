# PCD Onprem Argus

> Most monitoring tools tell you something broke. Argus tells you why. It watches your PCD cluster around the clock, catches failures before they escalate, and when things go wrong — digs through the logs, connects the dots, and comes back with a fix. Not a dashboard. A detective.

Real-time health monitoring and AI diagnostics for Platform9 PCD on-prem clusters.

---

## Getting Started

**1. Configure and start**

```bash
cp .env.local.example .env.local   # set APP_SECRET to any long random string
docker compose up -d
```

**2. Open and add your cluster**

Go to `http://localhost:3000` → Settings → add your SSH key → back to dashboard → Add Cluster.

**3. Start watching**

Argus connects, starts streaming health, and the AI chat is ready to diagnose anything you throw at it.

---

## What It Does

- **Live cluster health** — nodes, pods, airctl region status, streamed every 30 seconds
- **11 alert types** — crash loops, OOM, node failures, disk pressure, Vault token expiry, trend detection
- **AI diagnostics** — ask in plain English; Claude SSHes in, reads logs, and comes back with a root cause and fix
- **Resource history** — memory, CPU, disk sparklines per node with 1h–24h time windows
- **Pod inspection** — click any pod for live Events, Describe, or Logs output
- **Notifications** — Slack webhook and email alerts when incidents fire
- **Support bundle** — one-click `airctl gen-support-bundle` with progress streaming

---

## Requirements

- Docker
- SSH access to the PCD cluster (primary node IP + private key)
- A Claude API key ([get one here](https://console.anthropic.com))
