import type { HealthTone, SelectorHealthState } from './types'

/**
 * `border` drives the card surface, so it follows the interactive-card recipe
 * (idle `bg-surface` + `hover:bg-default`) and only the border colour carries the
 * state. `badge` / `icon` stay semantic — they encode health, not decoration.
 */
export function getHealthTone(health: SelectorHealthState): HealthTone {
  switch (health) {
    case 'ready':
      return {
        badge: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400',
        icon: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400',
        border: 'border-border bg-surface-secondary hover:border-border-secondary hover:bg-default'
      }
    case 'migrated':
      return {
        badge: 'border-accent/25 bg-accent/10 text-accent',
        icon: 'border-accent/25 bg-accent/10 text-accent',
        border: 'border-border bg-surface-secondary hover:border-border-secondary hover:bg-default'
      }
    case 'repaired':
      return {
        badge: 'border-sky-500/25 bg-sky-500/10 text-sky-400',
        icon: 'border-sky-500/25 bg-sky-500/10 text-sky-400',
        border: 'border-border bg-surface-secondary hover:border-border-secondary hover:bg-default'
      }
    case 'needs_repick':
      return {
        badge: 'border-danger/30 bg-danger/10 text-danger',
        icon: 'border-danger/30 bg-danger/10 text-danger',
        border: 'border-danger/35 bg-surface-secondary hover:bg-default'
      }
    default:
      return {
        badge: 'border-border bg-default text-muted',
        icon: 'border-border bg-default text-muted',
        border: 'border-border bg-surface-secondary hover:border-border-secondary hover:bg-default'
      }
  }
}

export function getHealthLabelKey(health: SelectorHealthState) {
  switch (health) {
    case 'ready':
      return 'selectors_health_ready'
    case 'migrated':
      return 'selectors_health_migrated'
    case 'repaired':
      return 'selectors_health_repaired'
    case 'needs_repick':
      return 'selectors_health_needs_repick'
    default:
      return 'selectors_health_missing'
  }
}
