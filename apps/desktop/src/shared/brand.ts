export const BRAND = {
  name: 'Travel Studio',
  /** WeftCut's MIT license and trademark note ask a modified build to say what it derives from. */
  basedOn: 'WeftCut',
  /** electron-updater feed. Null keeps a packaged build from replacing itself with an upstream release. */
  updates: null as null | { provider: 'github'; owner: string; repo: string },
} as const
