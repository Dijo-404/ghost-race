import type { Ctx } from '../ctx.js';
import { syncOnce } from './sync.js';

const POLL_MS = 5_000;
const MAX_BACKOFF_MS = 30_000;

export interface LoopOptions {
  signal?: AbortSignal;
  wait?: (ms: number) => Promise<void>;
}

export function nextDelay(failures: number): number {
  return failures === 0 ? POLL_MS : Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** (failures - 1));
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export async function runLoop(ctx: Ctx, opts: LoopOptions = {}): Promise<void> {
  const wait = opts.wait ?? sleep;
  let failures = 0;
  while (!opts.signal?.aborted) {
    try {
      await syncOnce(ctx);
      failures = 0;
    } catch (err) {
      failures++;
      console.error(`indexer: sync failed, retry ${failures} in ${nextDelay(failures)} ms: ${String(err)}`);
    }
    await wait(nextDelay(failures));
  }
}

export function start(ctx: Ctx): { stop: () => void } {
  const controller = new AbortController();
  void runLoop(ctx, { signal: controller.signal });
  console.log('indexer started');
  return { stop: () => controller.abort() };
}
