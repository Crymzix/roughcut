const SCALE = 508
/** Measured on macOS sample photos: crops, zooms and exposures of one view are at 0.16 to 0.40, other views start at 0.50. */
const SAME_VIEW = 0.45
const LIMIT = (SAME_VIEW * SCALE) ** 2

export function vectorOf(print: string | null | undefined): Int8Array | null {
  if (!print) return null
  const bytes = Buffer.from(print, 'base64')
  return new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length)
}

/** True when two pictures show almost the same view. */
export function alike(a: Int8Array | null, b: Int8Array | null): boolean {
  if (!a || !b || a.length !== b.length || a.length === 0) return false
  let sum = 0
  for (let i = 0; i < a.length; i++) {
    const d = a[i]! - b[i]!
    sum += d * d
    if (sum > LIMIT) return false
  }
  return true
}
