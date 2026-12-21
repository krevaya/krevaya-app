import { useEffect, useState } from 'react'
import { api } from '@/api/client'
import { useAuth } from '@/stores/auth'

export type Webhook = { id: string; name: string; url: string; created_at: string; last_used_at: string | null }

/** The signed-in user's webhooks, or null while loading and on servers that have them switched off. */
export function useWebhooks() {
  const userId = useAuth((s) => s.user?.id)
  const [list, setList] = useState<Webhook[] | null>(null)
  useEffect(() => {
    setList(null)
    if (!userId) return
    let stale = false
    api<{ enabled: boolean; webhooks: Webhook[] }>('/api/webhooks')
      .then((r) => !stale && r.enabled && setList(r.webhooks))
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [userId])
  return [list, setList] as const
}

export function sendToWebhook(hook: Webhook, designId: string, caption: string, files: Array<{ name: string; data: Blob }>, signal: AbortSignal) {
  const body = new FormData()
  body.append('design_id', designId)
  body.append('caption', caption)
  for (const f of files) body.append('files', f.data, f.name)
  return api(`/api/webhooks/${hook.id}/send`, { method: 'POST', body, signal })
}
