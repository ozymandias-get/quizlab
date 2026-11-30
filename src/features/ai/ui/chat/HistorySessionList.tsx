import { EmptyState } from '@shared/ui/components/primitives'

import { ScrollShadow } from '@heroui/react'
import { CircleNotch, Prohibit } from '@phosphor-icons/react'
import type { CSSProperties, RefObject, UIEvent } from 'react'
import { useTranslation } from 'react-i18next'

import type { ChatSession } from '../../store/apiChatSessionUtils'
import { handleHistoryListArrowKey } from './historyListArrowNavigation'
import { type HistoryVirtualWindow, LIST_ROW_GAP } from './historyListVirtualization'
import HistorySessionItem from './HistorySessionItem'

interface HistorySessionListProps {
  /** Scroll container: the modal's keyboard hook and scroll maths read it. */
  listRef: RefObject<HTMLDivElement | null>
  sessions: ChatSession[]
  /** True while the debounced query is non-empty. */
  isSearchActive: boolean
  /** Debounce or a still-building search index is in flight. */
  isSearchPending: boolean
  /** Mounted row range plus the spacer heights around it. */
  virtualRows: HistoryVirtualWindow
  /** Prefix offsets: row `i` starts at `offsets[i]`. */
  offsets: number[]
  /** Index of the row being renamed, or -1. */
  editingIndex: number
  editingId: string | null
  editTitle: string
  renamingId: string | null
  deletingIds: Set<string>
  baseRowHeight: number
  editingRowHeight: number
  keyboardIndex: number
  activeSessionId: string | undefined
  onListScroll: (event: UIEvent<HTMLDivElement>) => void
  onKeyboardIndexChange: (index: number) => void
  onScrollTopChange: (scrollTop: number) => void
  onMeasureEditingRow: (element: HTMLDivElement | null) => void
  onSelect: (sessionId: string) => void
  onDelete: (sessionId: string) => void
  onStartEdit: (sessionId: string, currentTitle: string) => void
  onEditTitleChange: (title: string) => void
  onCancelEdit: () => void
  onConfirmEdit: (sessionId: string) => Promise<boolean>
}

/**
 * Scrollable, virtualised session list of the history modal.
 *
 * Presentational on purpose: the modal owns search, rename and delete state.
 * This file only decides which rows exist right now, including the one row kept
 * mounted outside the virtual window while it is being renamed.
 */
function HistorySessionList({
  listRef,
  sessions,
  isSearchActive,
  isSearchPending,
  virtualRows,
  offsets,
  editingIndex,
  editingId,
  editTitle,
  renamingId,
  deletingIds,
  baseRowHeight,
  editingRowHeight,
  keyboardIndex,
  activeSessionId,
  onListScroll,
  onKeyboardIndexChange,
  onScrollTopChange,
  onMeasureEditingRow,
  onSelect,
  onDelete,
  onStartEdit,
  onEditTitleChange,
  onCancelEdit,
  onConfirmEdit
}: HistorySessionListProps) {
  const { t } = useTranslation()
  const editingSession = editingIndex >= 0 ? sessions[editingIndex] : undefined

  const renderSessionRow = (session: ChatSession, index: number, absoluteTop?: number) => {
    const isEditing = session.id === editingId
    return (
      <div
        key={session.id}
        role="presentation"
        ref={isEditing ? onMeasureEditingRow : undefined}
        data-history-row=""
        data-history-editing={isEditing ? '' : undefined}
        data-history-row-index={index}
        data-history-session-id={session.id}
        className={`rounded-xl transition-colors ${
          absoluteTop === undefined ? 'mb-2' : 'absolute right-0 left-0 z-10 mb-2'
        } ${
          keyboardIndex === index
            ? 'border-accent/60 bg-default border-l-2'
            : 'border-l-2 border-transparent'
        }`}
        style={
          absoluteTop === undefined
            ? isEditing
              ? { minHeight: Math.max(baseRowHeight, editingRowHeight) }
              : { minHeight: baseRowHeight }
            : { top: absoluteTop }
        }
      >
        <HistorySessionItem
          session={session}
          isActive={session.id === activeSessionId}
          isDeleting={deletingIds.has(session.id)}
          editingId={editingId}
          editTitle={session.id === editingId ? editTitle : ''}
          isSavingEdit={renamingId === session.id}
          onSelect={onSelect}
          onDelete={onDelete}
          onStartEdit={onStartEdit}
          onEditTitleChange={onEditTitleChange}
          onCancelEdit={onCancelEdit}
          onConfirmEdit={onConfirmEdit}
        />
      </div>
    )
  }

  // Sessions List
  return (
    <ScrollShadow
      ref={listRef}
      role="presentation"
      size={24}
      onScroll={onListScroll}
      onKeyDown={(event) =>
        handleHistoryListArrowKey({
          event,
          list: listRef.current,
          total: sessions.length,
          keyboardIndex,
          offsets,
          baseRowHeight,
          onKeyboardIndexChange,
          onScrollTopChange
        })
      }
      aria-busy={isSearchPending || undefined}
      className="custom-scrollbar min-h-0 flex-1 p-2.5"
      style={{ '--scroll-shadow-scrollbar-size': '5px' } as CSSProperties}
    >
      {sessions.length > 0 ? (
        <div className="relative">
          {virtualRows.top > 0 && <div aria-hidden="true" style={{ height: virtualRows.top }} />}
          {sessions.slice(virtualRows.start, virtualRows.end).map((session, sliceIndex) => {
            const index = virtualRows.start + sliceIndex
            if (session.id === editingId) {
              // Reserve the editor's layout slot here; the real row is
              // rendered once below so scrolling cannot remount it.
              return (
                <div
                  key={`editing-slot-${session.id}`}
                  aria-hidden="true"
                  style={{
                    height: Math.max(baseRowHeight, editingRowHeight) + LIST_ROW_GAP
                  }}
                />
              )
            }
            return renderSessionRow(session, index)
          })}
          {virtualRows.bottom > 0 && (
            <div aria-hidden="true" style={{ height: virtualRows.bottom }} />
          )}
          {/* The row being edited always lives outside the virtual slice.
              It stays mounted while scrolling (keeping draft, focus and
              validation state) and is positioned over its reserved slot. */}
          {editingSession && renderSessionRow(editingSession, editingIndex, offsets[editingIndex])}
        </div>
      ) : isSearchPending ? (
        <div
          role="status"
          aria-live="polite"
          className="text-muted flex h-full items-center justify-center gap-2"
        >
          <CircleNotch className="h-4 w-4 animate-spin" />
          <span className="text-ql-13">{t('api_chat_searching')}</span>
        </div>
      ) : (
        <EmptyState
          icon={Prohibit}
          title={t('api_chat_no_results_title')}
          description={
            isSearchActive ? t('api_chat_no_search_results') : t('api_chat_no_history_yet')
          }
          className="h-full"
        />
      )}
    </ScrollShadow>
  )
}

export default HistorySessionList
