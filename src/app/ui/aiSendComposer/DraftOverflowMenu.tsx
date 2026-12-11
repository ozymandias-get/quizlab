import { ConfirmDialog } from '@app/components/ui/confirm-dialog'
import { useConfirmDialog } from '@shared/hooks/useConfirmDialog'
import { IconButton } from '@shared/ui/components/primitives'

import { Dropdown, Label } from '@heroui/react'
import { MoreHorizontal, Trash2 } from 'lucide-react'
import { memo, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'

interface DraftOverflowMenuProps {
  /** Taslak kuyruğu bu işlev üzerinden temizlenir (görsel kaynakları dahil). */
  onClearAll: () => void
  totalItems: number
  /**
   * Ids of the drafts visible when the menu is used. The confirmation is bound
   * to this snapshot so a draft added while the dialog is open is not deleted
   * without the user seeing it in the prompt.
   */
  itemIds: readonly string[]
  /** Gönderim sürerken kuyruğu değiştirmeyi kapatır. */
  disabled?: boolean
}

/**
 * İkincil işlemler menüsü.
 *
 * "Taslağı temizle" göz önünde duran bir çöp kutusu değil, bu menünün içinde.
 * Birden fazla içerik varken yanlışlıkla tümünün silinmesini önlemek için
 * kompakt bir onay (`ConfirmDialog`) istenir; iptal edilirse hiçbir içerik
 * kaybolmaz, onaylanırsa mevcut kuyruk temizleme işlevi çağrılır.
 *
 * Menü kabuğu HeroUI Dropdown'dır: konumlandırma, flip, klavye navigasyonu,
 * dış tıklama, Escape ve focus dönüşü kütüphaneye aittir. Burada yalnızca
 * uygulamanın onay akışı kalır.
 */
function DraftOverflowMenu({
  onClearAll,
  totalItems,
  itemIds,
  disabled: isDisabled = false
}: DraftOverflowMenuProps) {
  const { t } = useTranslation()
  // Latest queue, so a delayed confirmation can compare against what exists
  // now instead of blindly clearing everything.
  const itemIdsRef = useRef(itemIds)
  itemIdsRef.current = itemIds
  // Gönderim, onay penceresi açıkken başlayabilir; karar anında güncel değeri
  // okumak için ref tutulur (menü öğesinin disabled'ı yalnızca o anı gösterir).
  const disabledRef = useRef(isDisabled)
  disabledRef.current = isDisabled
  const { props: confirmProps, confirm } = useConfirmDialog()

  const handleRequestClear = useCallback(async () => {
    // Gönderim sürerken kuyruk temizlenmez: snapshot sabit kalmalı.
    if (disabledRef.current) return
    // Yalnızca onay VERİLDİĞİNDE temizle; iptal hiçbir içeriğe dokunmaz.
    let snapshot = [...itemIdsRef.current]

    // If the queue changes while the dialog is open, the earlier approval no
    // longer covers it. Ask again for the new snapshot instead of deleting
    // drafts the user never saw in the confirmation.
    for (;;) {
      if (snapshot.length === 0 || disabledRef.current) return

      const isConfirmed = await confirm({
        title: t('ai_send_clear_all'),
        description: t('ai_send_clear_all_confirm', { count: snapshot.length }),
        confirmLabel: t('ai_send_clear_all'),
        cancelLabel: t('cancel'),
        variant: 'destructive'
      })
      if (!isConfirmed) return
      // Onay penceresi açıkken bir gönderim başladıysa temizleme yapılmaz.
      if (disabledRef.current) return

      const current = itemIdsRef.current
      const isUnchanged =
        current.length === snapshot.length && current.every((id, index) => id === snapshot[index])
      if (isUnchanged) {
        onClearAll()
        return
      }

      snapshot = [...current]
    }
  }, [confirm, onClearAll, t])

  return (
    <>
      <Dropdown>
        <IconButton
          type="button"
          variant="ghost"
          size="compact"
          aria-label={t('ai_send_more_actions')}
          data-testid="ai-draft-overflow"
          className="text-muted hover:text-foreground hover:bg-default shrink-0"
        >
          <MoreHorizontal className="size-4" aria-hidden />
        </IconButton>

        <Dropdown.Popover
          placement="bottom end"
          offset={6}
          className="w-52"
          data-draft-portal="overflow"
          data-escape-owned=""
        >
          <Dropdown.Menu
            aria-label={t('ai_send_more_actions')}
            data-testid="ai-draft-overflow-menu"
            onAction={() => {
              void handleRequestClear()
            }}
          >
            <Dropdown.Item
              id="clear-all"
              textValue={t('ai_send_clear_all')}
              variant="danger"
              isDisabled={isDisabled || totalItems === 0}
              data-testid="ai-draft-clear-all"
            >
              <Trash2 className="size-3.5 shrink-0" aria-hidden />
              <Label>{t('ai_send_clear_all')}</Label>
            </Dropdown.Item>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>

      <ConfirmDialog {...confirmProps} />
    </>
  )
}

export default memo(DraftOverflowMenu)
