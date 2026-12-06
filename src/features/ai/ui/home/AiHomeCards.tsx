import type { GridDragReorderState } from '@shared/hooks/useGridDragReorder'

import { type DragEvent, memo, useCallback, useMemo, useState } from 'react'

import type { AiSiteMap } from '../../model/home'
import GridCard from './aiHomeCards/GridCard'

interface AiHomeCardGridProps {
  activeModelIds: Set<string>
  aiSites: AiSiteMap
  cardColumns: string
  dragState: GridDragReorderState
  /** Current favorites; drives the star state on each card. */
  favoriteModelIds?: ReadonlySet<string>
  ids: string[]
  onOpenModel: (id: string) => void
  onToggleFavorite?: (id: string) => void
}

const AiHomeCardGrid = memo<AiHomeCardGridProps>(function AiHomeCardGrid({
  activeModelIds,
  aiSites,
  cardColumns,
  dragState,
  favoriteModelIds,
  ids,
  onOpenModel,
  onToggleFavorite
}: AiHomeCardGridProps) {
  const [reorderAnnouncement, setReorderAnnouncement] = useState('')
  const gridStyle = useMemo(() => ({ gridTemplateColumns: cardColumns }), [cardColumns])
  const visibleIds = useMemo(() => ids.filter((id) => Boolean(aiSites[id])), [aiSites, ids])

  const {
    dragItemRef,
    dragOverItemRef,
    handleDragOver: onGridDragOver,
    handleDragLeave: onGridDragLeave,
    handleDrop: onGridDrop,
    handleDragEnd: onGridDragEnd,
    moveItem: moveGridItem
  } = dragState

  // The hook's `handleDragOver` is `(event, id) => void` (React DOM ordering),
  // but `GridCard`'s prop signature is `(id, event) => void` (curried). This
  // adapter swaps the args and rejects a drag that started in another rendered
  // group (for example "other active" over "all platforms"): the shared hook
  // owns the full catalogue order, but a cross-group drop has no visible
  // meaning and must not reorder either list.
  const handleCardDragOver = useCallback(
    (itemId: string, event: DragEvent<Element>) => {
      const from = dragItemRef.current
      if (!from || !visibleIds.includes(from) || !visibleIds.includes(itemId)) return
      onGridDragOver(event, itemId)
    },
    [dragItemRef, onGridDragOver, visibleIds]
  )

  const handleCardDrop = useCallback(
    (event: DragEvent<Element>) => {
      const from = dragItemRef.current
      const to = dragOverItemRef.current
      if (!from || !to || !visibleIds.includes(from) || !visibleIds.includes(to)) {
        event.preventDefault()
        onGridDragEnd()
        return
      }
      onGridDrop(event)
    },
    [dragItemRef, dragOverItemRef, onGridDragEnd, onGridDrop, visibleIds]
  )

  const handleCardDragLeave = useCallback(
    (itemId: string, event: DragEvent<Element>) => onGridDragLeave(event, itemId),
    [onGridDragLeave]
  )

  const handleCardMove = useCallback(
    (itemId: string, delta: -1 | 1) => {
      const fromIndex = visibleIds.indexOf(itemId)
      const toIndex = fromIndex + delta
      moveGridItem(itemId, delta, visibleIds)
      if (fromIndex !== -1 && toIndex >= 0 && toIndex < visibleIds.length) {
        const site = aiSites[itemId]
        const name = site?.displayName || site?.name || itemId
        setReorderAnnouncement(`${name} (${toIndex + 1} / ${visibleIds.length})`)
      }
    },
    [aiSites, moveGridItem, visibleIds]
  )

  return (
    <>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {reorderAnnouncement}
      </span>
      <div className="grid gap-2.5 contain-content" style={gridStyle}>
        {visibleIds.map((id) => {
          const site = aiSites[id]
          if (!site) return null
          return (
            <GridCard
              key={id}
              isActive={activeModelIds.has(id)}
              isDragging={dragState.draggingId === id}
              isDropTarget={dragState.dragOverId === id}
              isFavorite={favoriteModelIds?.has(id) ?? false}
              itemId={id}
              onClick={onOpenModel}
              onDragEnd={dragState.handleDragEnd}
              onDragLeave={handleCardDragLeave}
              onDragOver={handleCardDragOver}
              onDragStart={dragState.handleDragStart}
              onDrop={handleCardDrop}
              onMove={handleCardMove}
              onToggleFavorite={onToggleFavorite}
              site={site}
            />
          )
        })}
      </div>
    </>
  )
})

export default AiHomeCardGrid
