import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { writeFileSync } from 'node:fs';

export type CollabProfileStage =
  | 'authLookupMs'
  | 'validateMs'
  | 'queueWaitMs'
  | 'yjsApplyMs'
  | 'plainTextMs'
  | 'dbTxMs'
  | 'compactionMs'
  | 'ackLatencyMs'
  | 'broadcastLatencyMs';

export interface StageStats {
  count: number;
  totalMs: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  meanMs: number;
}

export interface CollabProfileSnapshot {
  enabled: boolean;
  mode: string;
  counters: {
    totalUpdates: number;
    duplicateUpdates: number;
    batchCount: number;
    dbTxCount: number;
    compactionCount: number;
    rejectedCount: number;
    maxQueueDepth: number;
    maxBatchSizeObserved: number;
  };
  stages: Record<CollabProfileStage, StageStats>;
}

const STAGES: CollabProfileStage[] = [
  'authLookupMs',
  'validateMs',
  'queueWaitMs',
  'yjsApplyMs',
  'plainTextMs',
  'dbTxMs',
  'compactionMs',
  'ackLatencyMs',
  'broadcastLatencyMs',
];

const MAX_SAMPLES_PER_STAGE = 5000;

@Injectable()
export class CollaborationProfiler implements OnModuleDestroy {
  readonly enabled: boolean;
  private readonly outputPath: string | undefined;
  private readonly mode: string;
  private readonly samples: Record<CollabProfileStage, number[]> = {
    authLookupMs: [],
    validateMs: [],
    queueWaitMs: [],
    yjsApplyMs: [],
    plainTextMs: [],
    dbTxMs: [],
    compactionMs: [],
    ackLatencyMs: [],
    broadcastLatencyMs: [],
  };

  private counters = {
    totalUpdates: 0,
    duplicateUpdates: 0,
    batchCount: 0,
    dbTxCount: 0,
    compactionCount: 0,
    rejectedCount: 0,
    maxQueueDepth: 0,
    maxBatchSizeObserved: 0,
  };

  private flushTimer: NodeJS.Timeout | null = null;

  constructor() {
    const flag = (process.env.COLLAB_PROFILE_METRICS ?? '').toLowerCase();
    this.enabled = flag === '1' || flag === 'true';
    this.outputPath = process.env.COLLAB_PROFILE_OUTPUT?.trim() || undefined;
    this.mode = (process.env.COLLAB_PERSIST_MODE ?? 'batched').toLowerCase();
  }

  recordStage(stage: CollabProfileStage, durationMs: number): void {
    if (!this.enabled) return;
    const arr = this.samples[stage];
    if (arr.length < MAX_SAMPLES_PER_STAGE) {
      arr.push(Number(durationMs.toFixed(4)));
    } else {
      arr[Math.floor(Math.random() * MAX_SAMPLES_PER_STAGE)] = Number(durationMs.toFixed(4));
    }
    this.scheduleWrite();
  }

  recordUpdate(opts: {
    duplicate?: boolean;
    rejected?: boolean;
    queueDepth?: number;
  }): void {
    if (!this.enabled) return;
    this.counters.totalUpdates += 1;
    if (opts.duplicate) this.counters.duplicateUpdates += 1;
    if (opts.rejected) this.counters.rejectedCount += 1;
    if (typeof opts.queueDepth === 'number' && opts.queueDepth > this.counters.maxQueueDepth) {
      this.counters.maxQueueDepth = opts.queueDepth;
    }
    this.scheduleWrite();
  }

  recordBatch(batchSize: number, persistedDbTx: boolean): void {
    if (!this.enabled) return;
    this.counters.batchCount += 1;
    if (persistedDbTx) {
      this.counters.dbTxCount += 1;
    }
    if (batchSize > this.counters.maxBatchSizeObserved) {
      this.counters.maxBatchSizeObserved = batchSize;
    }
    this.scheduleWrite();
  }

  recordCompaction(): void {
    if (!this.enabled) return;
    this.counters.compactionCount += 1;
    this.scheduleWrite();
  }

  getSnapshot(): CollabProfileSnapshot {
    const stages = {} as Record<CollabProfileStage, StageStats>;
    for (const stage of STAGES) {
      stages[stage] = summarize(this.samples[stage]);
    }
    return {
      enabled: this.enabled,
      mode: this.mode,
      counters: { ...this.counters },
      stages,
    };
  }

  reset(): void {
    for (const stage of STAGES) {
      this.samples[stage] = [];
    }
    this.counters = {
      totalUpdates: 0,
      duplicateUpdates: 0,
      batchCount: 0,
      dbTxCount: 0,
      compactionCount: 0,
      rejectedCount: 0,
      maxQueueDepth: 0,
      maxBatchSizeObserved: 0,
    };
  }

  flushSync(): void {
    if (!this.enabled || !this.outputPath) return;
    try {
      writeFileSync(this.outputPath, JSON.stringify(this.getSnapshot(), null, 2), 'utf8');
    } catch {
      // Ignore output path errors during profiling teardown.
    }
  }

  onModuleDestroy(): void {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.flushSync();
  }

  private scheduleWrite(): void {
    if (!this.outputPath || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flushSync();
    }, 150);
    this.flushTimer.unref?.();
  }
}

function summarize(values: number[]): StageStats {
  if (values.length === 0) {
    return { count: 0, totalMs: 0, minMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0, meanMs: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const total = sorted.reduce((acc, v) => acc + v, 0);
  const pct = (p: number) => {
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return Number(sorted[idx].toFixed(3));
  };
  return {
    count: sorted.length,
    totalMs: Number(total.toFixed(2)),
    minMs: Number(sorted[0].toFixed(3)),
    p50Ms: pct(50),
    p95Ms: pct(95),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3)),
    meanMs: Number((total / sorted.length).toFixed(3)),
  };
}
