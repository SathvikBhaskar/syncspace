# SyncSpace — Benchmarks

> **Rule:** Record only genuine, reproducible measurements obtained from actual execution. Never invent or extrapolate performance numbers.

## Test Environment Baseline (Host Machine)

- **OS:** Windows (host)
- **Node.js:** v24.8.0
- **npm:** 11.6.0
- **Docker:** 29.7.2 / Compose v5.3.1

## Planned Benchmark Suites (Phase 4)

- REST API response latency (p50, p95, p99)
- WebSocket message round-trip latency
- Concurrent connected users & concurrent document editors
- Yjs document synchronization convergence latency
- PostgreSQL query performance (`EXPLAIN ANALYZE`)
- Redis presence read/write latency
- Reconnection resynchronization latency
- Backend memory & CPU utilization under load

_No benchmarks executed yet._
