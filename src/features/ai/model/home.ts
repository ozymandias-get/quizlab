import type { AiPlatform } from '@shared-core/types'

import { isValidHexColor } from '@shared/lib/uiUtils'

export type AiSiteMap = Record<string, AiPlatform | undefined>

const DEFAULT_AI_ACCENT = '#6ee7b7'

function areIdsEqual(left: string[], right: string[]) {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

export function safeAiAccentColor(color?: string) {
  return color && isValidHexColor(color) ? color : DEFAULT_AI_ACCENT
}

export function mergeOrderedIds(previous: string[], nextIds: string[]) {
  const next = [
    ...previous.filter((id) => nextIds.includes(id)),
    ...nextIds.filter((id) => !previous.includes(id))
  ]

  return areIdsEqual(previous, next) ? previous : next
}
