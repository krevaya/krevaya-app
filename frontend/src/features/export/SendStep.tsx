import { Link } from 'wouter'
import { Chip, SectionLabel } from '@/components/ui/kit'
import type { Webhook } from '@/features/webhooks/webhooks'
import { useT } from '@/i18n'

/** Second step of the Download dialog: who gets the files, and what to say with them. */
export function SendStep({ hooks, hook, onHook, caption, onCaption, summary }: {
  hooks: Webhook[]
  hook: Webhook | undefined
  onHook: (id: string) => void
  caption: string
  onCaption: (s: string) => void
  summary: string
}) {
  const t = useT()
  if (!hook) {
    return (
      <p className="text-[13px] text-muted leading-relaxed">
        {t('send.none')}{' '}
        <Link href="/settings" className="text-accent hover:underline">{t('send.openSettings')}</Link>
      </p>
    )
  }
  return (
    <>
      <SectionLabel>{t('send.to')}</SectionLabel>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('send.to')}>
        {hooks.map((h) => (
          <Chip key={h.id} role="radio" aria-checked={h.id === hook.id} active={h.id === hook.id} onClick={() => onHook(h.id)} className="max-w-full truncate">
            {h.name}
          </Chip>
        ))}
      </div>
      <SectionLabel>{t('send.caption')}</SectionLabel>
      <textarea
        value={caption}
        onChange={(e) => onCaption(e.target.value)}
        maxLength={10000}
        rows={5}
        autoFocus
        aria-label={t('send.caption')}
        placeholder={t('send.captionPlaceholder')}
        className="w-full rounded-control border border-line-2 bg-surface text-ink text-sm p-3 resize-y placeholder:text-faint outline-none transition focus:border-accent-soft focus:shadow-ring"
      />
      <p className="mt-2 text-[12px] text-muted">{summary}</p>
    </>
  )
}
