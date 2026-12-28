/**
 * 执行队列：全局并发 + 单实例并发 + 单实例限流（每分钟请求数，滑动窗口）。
 * 任务本身持久化在 db.json（tasks.ts），队列只管「同时跑几个」，
 * 进程重启后 queued 任务可由 retry/续跑重新入队。
 */

export interface QueueStats {
  globalConcurrency: number;
  running: number;
  waiting: number;
  perInstance: Record<string, { running: number; waiting: number; concurrency: number; ratePerMinute: number }>;
}

interface Waiter {
  instanceId: string;
  concurrency: number;
  ratePerMinute: number;
  resolve: () => void;
}

export class ExecutionQueue {
  private globalConcurrency: number;
  private running = 0;
  private perInstanceRunning = new Map<string, number>();
  private waiters: Waiter[] = [];
  private requestTimes = new Map<string, number[]>();
  private rateTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(globalConcurrency = 4) {
    this.globalConcurrency = Math.max(1, globalConcurrency);
  }

  setGlobalConcurrency(n: number) {
    this.globalConcurrency = Math.max(1, n);
    this.pump();
  }

  stats(): QueueStats {
    const perInstance: QueueStats["perInstance"] = {};
    const ids = new Set([...this.perInstanceRunning.keys(), ...this.waiters.map((w) => w.instanceId)]);
    for (const id of ids) {
      const waiter = this.waiters.find((w) => w.instanceId === id);
      perInstance[id] = {
        running: this.perInstanceRunning.get(id) ?? 0,
        waiting: this.waiters.filter((w) => w.instanceId === id).length,
        concurrency: waiter?.concurrency ?? 0,
        ratePerMinute: waiter?.ratePerMinute ?? 0,
      };
    }
    return {
      globalConcurrency: this.globalConcurrency,
      running: this.running, waiting: this.waiters.length, perInstance,
    };
  }

  private rateOk(instanceId: string, ratePerMinute: number): boolean {
    if (!ratePerMinute) return true;
    const now = Date.now();
    const times = (this.requestTimes.get(instanceId) ?? []).filter((t) => now - t < 60_000);
    this.requestTimes.set(instanceId, times);
    return times.length < ratePerMinute;
  }

  private scheduleRateWake(instanceId: string, ratePerMinute: number) {
    if (this.rateTimers.has(instanceId)) return;
    const times = this.requestTimes.get(instanceId) ?? [];
    const oldest = times[0] ?? Date.now();
    const delay = Math.max(50, 60_000 - (Date.now() - oldest) + 10);
    const timer = setTimeout(() => {
      this.rateTimers.delete(instanceId);
      void ratePerMinute;
      this.pump();
    }, delay);
    if (typeof timer.unref === "function") timer.unref();
    this.rateTimers.set(instanceId, timer);
  }

  private pump() {
    for (let i = 0; i < this.waiters.length; i++) {
      if (this.running >= this.globalConcurrency) return;
      const w = this.waiters[i];
      const instRunning = this.perInstanceRunning.get(w.instanceId) ?? 0;
      if (instRunning >= w.concurrency) continue;
      if (!this.rateOk(w.instanceId, w.ratePerMinute)) {
        this.scheduleRateWake(w.instanceId, w.ratePerMinute);
        continue;
      }
      this.waiters.splice(i, 1);
      i--;
      this.running++;
      this.perInstanceRunning.set(w.instanceId, instRunning + 1);
      const times = this.requestTimes.get(w.instanceId) ?? [];
      times.push(Date.now());
      this.requestTimes.set(w.instanceId, times);
      w.resolve();
    }
  }

  /** 在队列约束下执行 fn；instanceId 用于单实例并发/限流记账 */
  async run<T>(
    opts: { instanceId: string; concurrency?: number; ratePerMinute?: number },
    fn: () => Promise<T>,
  ): Promise<T> {
    await new Promise<void>((resolve) => {
      this.waiters.push({
        instanceId: opts.instanceId,
        concurrency: Math.max(1, opts.concurrency ?? 2),
        ratePerMinute: Math.max(0, opts.ratePerMinute ?? 0),
        resolve,
      });
      this.pump();
    });
    try {
      return await fn();
    } finally {
      this.running--;
      const cur = this.perInstanceRunning.get(opts.instanceId) ?? 1;
      this.perInstanceRunning.set(opts.instanceId, Math.max(0, cur - 1));
      this.pump();
    }
  }
}

/** 进程级单例队列（引擎与任务系统共用） */
export const executionQueue = new ExecutionQueue(4);
