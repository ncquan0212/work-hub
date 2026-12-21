// The Vận hành modules' shared panel rule (Console redesign 2026-12-01). No imports of its own beyond types, so a module (or the
// extension build script) that uses it does not pull in the Claude runner.
import type { Alert, Slot } from '../core/types.ts'

// Console, Vận hành: a panel is a box only while something in it needs the owner (an alert, or its collector failing). Calm,
// it is a quiet ledger section: a hairline over its heading and no surface, so the page leads with what matters and the rest
// stays short. Every Vận hành module calls these; `own` is the class of its panel.
export const needsYou = (s: Slot<any> | undefined, alerts: Alert[]) => alerts.length > 0 || (!!s?.at && !s.ok)
export const ledger = (own: string, hot: boolean) => hot ? `${own} needs-you` : `${own} ${own}-calm`
export const ledgerCss = (own: string) => `
.${own}.${own}-calm { background: transparent; border-color: transparent; border-top-color: var(--rule-2); border-radius: 0; padding: var(--space-md) 0 0 }
.${own}-calm .scroll { margin-inline: 0; padding-inline: 0 }
`
