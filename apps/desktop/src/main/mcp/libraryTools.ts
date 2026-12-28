import type { ServerResult } from '@modelcontextprotocol/sdk/types.js'
import type { LibraryOrientation } from '../../shared/library.js'
import type { FootageLibrary } from '../library/library.js'
import { mcpDef } from '../state/mcp-commands.js'
import { toolRecord } from '../state/mcp-results.js'
import { toolErrorResult } from './toolResult.js'

export const LIBRARY_TOOLS: ReadonlySet<string> = new Set(['analyze_footage', 'search_footage'])

export async function runLibraryTool(library: FootageLibrary | undefined, name: string, args: Record<string, unknown>): Promise<ServerResult> {
  const p = mcpDef(name).parseDedicated!(args)
  if (!library) return toolErrorResult({ code: 'invalid_request', message: 'The footage library is not available: its database cannot open. The app log has the reason.' })
  const answer = name === 'search_footage'
    ? await library.search({ text: p.query as string, orientation: p.orientation as LibraryOrientation, usable_only: p.usable_only as boolean, hide_similar: false }, p.limit as number)
    : p.action === 'start' ? library.analyze() : p.action === 'cancel' ? library.cancel() : library.status()
  return toolRecord(answer as unknown as Record<string, unknown>) as unknown as ServerResult
}
