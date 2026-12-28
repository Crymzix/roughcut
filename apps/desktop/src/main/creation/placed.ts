import type { EditorialMoment } from './moments'

/** One shot on the timeline or in a plan for it. */
export interface Placed { moment: EditorialMoment; src_in_us: number; length_us: number }
/** New shots for the time of one clip. Their lengths together are the length of that clip. */
export interface Moved { index: number; shots: Placed[] }
