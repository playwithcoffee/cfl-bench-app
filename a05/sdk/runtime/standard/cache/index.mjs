import { createWithClock } from './cache.mjs';
export function createCache(config) { return createWithClock(config, () => performance.now()); }
