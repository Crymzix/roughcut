import { execFile } from 'node:child_process'

export const HDR_TRANSFERS = ['smpte2084', 'arib-std-b67']

/** The end of a filter chain that brings an HDR video to the normal range, or nothing. A detector and a light meter read raw HDR values as a flat, dark picture. */
export function normalRange(file: string): Promise<string> {
  return new Promise(resolve => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_transfer', '-of', 'csv=p=0', file], { timeout: 20_000 }, (error, out) => {
      const transfer = error ? undefined : HDR_TRANSFERS.find(t => out.includes(t))
      resolve(transfer ? `,zscale=tin=${transfer}:pin=bt2020:min=bt2020nc:t=bt709:p=bt709:m=bt709:r=tv:npl=203` : '')
    })
  })
}
