import type { QuickPresetKey } from '@features/ai'
import { usePrompts, useQuickAiPresets } from '@features/ai'

import { cn } from '@shared/lib/uiUtils'

import { ListBox, Select } from '@heroui/react'
import { Check, FileText, Lightning } from '@phosphor-icons/react'
import { memo } from 'react'
import { useTranslation } from 'react-i18next'

interface DraftPromptSectionProps {
  /** Seçili hızlı işlemin anahtarı (yoksa `null`). */
  quickActionKey: QuickPresetKey | null
  onQuickActionChange: (key: QuickPresetKey | null) => void
  /** Gönderim sürerken seçimler kilitlidir: snapshot zaten alınmıştır. */
  disabled?: boolean
}

/** Listbox option keys must be non-empty, so "no selection" gets its own sentinel. */
const NONE_VALUE = '__none__'

/**
 * İki seçicinin paylaştığı tek tetikleyici ölçüsü.
 *
 * `SelectTrigger` zaten `w-fit` + `whitespace-nowrap` + `line-clamp-1` ile
 * içeriğe göre boyutlanır; burada `py` sıfırlanarak araç satırındaki 32px
 * yükseklikle hizalanır.
 *
 * `min-w-0` + `shrink` **zorunludur**: intrinsic genişlikleri korunan iki
 * seçici dar PDF panelinde satır genişliğini aşıyor ve
 * `[data-testid="ai-draft-composer"]` içindeki `overflow-hidden` onları
 * kırpıyordu (gerçek Electron'da ölçüldü: 320px dock'ta "Prompt seçilmedi"
 * rozetindeki chevron görünmüyordu). Esneme, metni `line-clamp-1` ile kısaltır.
 */
const TRIGGER_CLASS =
  'h-7 min-h-7 min-w-0 max-w-full shrink items-center gap-1.5 rounded-full border border-border bg-surface-secondary py-0 ps-2.5 pe-7 text-ql-11 font-medium shadow-none transition-colors hover:border-border-secondary hover:bg-surface-tertiary'

/**
 * Kayıtlı prompt için kısa, güvenli bir görüntüleme etiketi.
 *
 * Prompt veri modelinde `name` alanı yok ve bu görev için değiştirilmiyor; bu
 * yüzden ilk anlamlı satırdan türetilmiş, kontrollü uzunlukta bir özet üretilir.
 * Tam metin yalnızca menü içinde okunabilir.
 */
function toPromptLabel(text: string): string {
  const firstLine = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0)
  const flat = (firstLine ?? text).replaceAll(/\s+/g, ' ').trim()
  return flat.length > 42 ? `${flat.slice(0, 42)}…` : flat
}

/**
 * Hızlı işlem + kayıtlı prompt seçicileri — composer'ın araç satırı.
 *
 * Bunlar artık paneli boydan boya kaplayan iki form kutusu değil; içeriğe göre
 * kendi genişliğini alan, aynı yükseklikte iki kompakt tetikleyicidir.
 * Uzun metin `truncate` ile kontrollü kısalır, tamamı menüde okunur.
 *
 *  1. **Hızlı işlem** (`useQuickAiPresets`) — bu gönderimin kısa talimatı.
 *     Not alanına yazılmaz; ayrı state'te tutulur ve yalnızca gönderim
 *     sırasında `composeDraftInstruction` ile talimata dönüşür.
 *  2. **Kayıtlı prompt** (`usePrompts`) — kullanıcının şablonu. Seçim buradan
 *     okunur, metni gönderimde **pipeline tarafından bir kez** eklenir.
 *
 * Kullanıcı ikisini birlikte seçebilir; ikisi sessizce birbirini geçersiz
 * kılmaz, ikisi de kompozisyonda ayrı parçalar olarak sırayla birleşir.
 */
function DraftPromptSection({
  quickActionKey,
  onQuickActionChange,
  disabled = false
}: DraftPromptSectionProps) {
  const { t } = useTranslation()
  const { presets } = useQuickAiPresets()
  const { allPrompts, selectedPromptId, selectPrompt, clearSelection } = usePrompts()

  // `usePrompts.selectPrompt` aynı id'yi tekrar seçmekte toggle uygular (seçimi
  // kaldırır). Kontrollü bir select'te bu, "zaten seçili olanı seç" davranışını
  // istemeden seçimi sildi. Bu yüzden seçim kaldırma açıkça `clearSelection`
  // ile yapılır **ve** aynı id yeniden gelirse hiçbir şey yapılmaz — kayıtlı
  // prompt'un yanlışlıkla kaybolması, içeriğin kaybolmasından farksızdır.
  const handlePromptChange = (value: string) => {
    if (value === NONE_VALUE) {
      clearSelection()
      return
    }
    if (value === selectedPromptId) return
    selectPrompt(value)
  }

  const selectedPreset = presets.find((preset) => preset.key === quickActionKey)
  const selectedPrompt = allPrompts.find((prompt) => prompt.id === selectedPromptId)
  const promptLabel = selectedPrompt
    ? toPromptLabel(selectedPrompt.text)
    : t('ai_draft_prompt_placeholder')

  return (
    <div className="flex min-w-0 shrink items-center gap-1.5">
      <Select
        selectedKey={quickActionKey ?? NONE_VALUE}
        isDisabled={disabled}
        onSelectionChange={(key) =>
          onQuickActionChange(key === NONE_VALUE ? null : (key as QuickPresetKey))
        }
        aria-label={t('ai_draft_quick_action_label')}
      >
        <Select.Trigger
          id="ai-draft-quick-action"
          style={
            quickActionKey
              ? {
                  borderColor:
                    'color-mix(in oklch, var(--selection-color-source, var(--accent)) 40%, transparent)',
                  backgroundColor:
                    'color-mix(in oklch, var(--selection-color-source, var(--accent)) 10%, transparent)'
                }
              : undefined
          }
          className={cn(
            TRIGGER_CLASS,
            'max-w-[10.5rem]',
            quickActionKey ? 'text-foreground font-semibold' : 'text-muted'
          )}
        >
          {selectedPreset ? (
            <selectedPreset.icon
              style={{ color: 'var(--selection-color-source, var(--accent))' }}
              className="text-accent size-3.5 shrink-0"
              aria-hidden
            />
          ) : (
            <Lightning className="size-3.5 shrink-0" aria-hidden />
          )}
          <Select.Value>
            {selectedPreset ? selectedPreset.label : t('ai_draft_quick_action_placeholder')}
          </Select.Value>
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover
          data-escape-owned=""
          placement="bottom start"
          offset={4}
          // HeroUI portals the list. `data-draft-portal` tells the dock's
          // outside-click guard that this surface belongs to the composer.
          data-draft-portal="quick-action"
          className="max-w-[min(18rem,90vw)] min-w-[11rem]"
        >
          <ListBox>
            <ListBox.Item id={NONE_VALUE} textValue={t('ai_draft_quick_action_none')}>
              <span className="text-ql-12 text-muted">{t('ai_draft_quick_action_none')}</span>
              <ListBox.ItemIndicator />
            </ListBox.Item>
            {presets.map((preset) => (
              <ListBox.Item
                key={preset.key}
                id={preset.key}
                textValue={preset.label}
                className="text-ql-12"
              >
                <span className="flex items-center gap-1.5">
                  <preset.icon className="text-muted size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{preset.label}</span>
                  {preset.isCustomized && (
                    <Check className="text-accent size-3 shrink-0" aria-hidden />
                  )}
                </span>
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>

      <Select
        selectedKey={selectedPromptId ?? NONE_VALUE}
        isDisabled={disabled}
        onSelectionChange={(key) => handlePromptChange(String(key))}
        aria-label={t('ai_draft_prompt_label')}
      >
        <Select.Trigger
          id="ai-draft-prompt"
          style={
            selectedPromptId
              ? {
                  borderColor:
                    'color-mix(in oklch, var(--selection-color-source, var(--accent)) 40%, transparent)',
                  backgroundColor:
                    'color-mix(in oklch, var(--selection-color-source, var(--accent)) 10%, transparent)'
                }
              : undefined
          }
          className={cn(
            TRIGGER_CLASS,
            'max-w-[16rem]',
            selectedPromptId ? 'text-foreground font-semibold' : 'text-muted'
          )}
        >
          <FileText
            style={
              selectedPromptId
                ? { color: 'var(--selection-color-source, var(--accent))' }
                : undefined
            }
            className="text-muted size-3.5 shrink-0"
            aria-hidden
          />
          {/* Tetikleyici yalnızca kısa etiketi taşır; tam prompt menüde okunur. */}
          <span className="text-ql-11 min-w-0 truncate">{promptLabel}</span>
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover
          data-escape-owned=""
          placement="bottom start"
          offset={4}
          data-draft-portal="prompt"
          className="max-h-[min(18rem,60vh)] w-[21rem] max-w-[min(24rem,92vw)]"
        >
          <ListBox>
            <ListBox.Item id={NONE_VALUE} textValue={t('ai_draft_no_prompt')}>
              <span className="text-ql-12 text-muted">{t('ai_draft_no_prompt')}</span>
              <ListBox.ItemIndicator />
            </ListBox.Item>
            {allPrompts.map((prompt) => (
              <ListBox.Item
                key={prompt.id}
                id={prompt.id}
                textValue={toPromptLabel(prompt.text)}
                className="text-ql-12"
              >
                {/* Menüde kısa etiket + tam metin; dar dropdown'da iki satırlık
                    kırpılmış prompt gösterilmez. */}
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-medium">{toPromptLabel(prompt.text)}</span>
                  <span className="text-ql-10 text-muted line-clamp-2 break-words whitespace-normal">
                    {prompt.text}
                  </span>
                </span>
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
    </div>
  )
}

export default memo(DraftPromptSection)
