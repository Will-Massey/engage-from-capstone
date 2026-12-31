/** Fair scheduling so one firm's due touchpoints cannot fill the whole run. */

export const TOUCHPOINT_PER_TENANT_BATCH = 25;
export const TOUCHPOINT_RUN_CAP = 200;
/** Bound how far one firm is scanned when many of its due items are held. */
export const TOUCHPOINT_PER_TENANT_SCAN = 200;

export function roundRobinTake<T>(groups: T[][], limit: number): T[] {
  const queues = groups.map((group) => [...group]);
  const picked: T[] = [];
  let index = 0;
  while (picked.length < limit && queues.some((queue) => queue.length > 0)) {
    const queue = queues[index % queues.length];
    const next = queue.shift();
    if (next !== undefined) picked.push(next);
    index += 1;
  }
  return picked;
}

/** Keep due items that are not waiting in this firm's approval queue. */
export function takeUnheldDue<T extends { id: string }>(
  candidates: T[],
  heldIds: ReadonlySet<string>,
  limit: number
): T[] {
  const picked: T[] = [];
  for (const item of candidates) {
    if (heldIds.has(item.id)) continue;
    picked.push(item);
    if (picked.length >= limit) break;
  }
  return picked;
}
