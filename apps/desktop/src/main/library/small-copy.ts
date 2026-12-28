import { quickProxyComing } from '../state/derivative-jobs'
import type { MediaItem } from '../state/model'

const POLL_MS = 250
const LONGEST_WAIT_MS = 600_000

/** Waits while the import makes the small copy, because a scan of a large original takes much longer. */
export async function withSmallCopy(item: MediaItem, pool: () => Readonly<Record<string, MediaItem>> | null, signal?: AbortSignal): Promise<MediaItem> {
  const until = Date.now() + LONGEST_WAIT_MS
  for (;;) {
    const now = pool()?.[item.id]
    if (!now || signal?.aborted || Date.now() > until || !quickProxyComing(now)) return now ?? item
    await new Promise(done => setTimeout(done, POLL_MS))
  }
}
