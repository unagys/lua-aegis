'use client'

// - Legal section — seller-authored Terms and Privacy. buyers purchase from the owner, not from Lua    - \\
// - Aegis, so an empty box falls back to the platform document instead.                                 - \\

import { useCallback, useEffect, useState } from 'react'
import { Card }                             from '@hui-component/card'
import { Button }                           from '@hui-component/button'
import { toast }                            from '@hui-component/toast'
import { useStorefront }                    from '../_context'

// - match the server cap in v3.store_manage. - \\
const __max_legal_chars = 20000

/**
 * @description one seller-authored legal doc (Terms or Privacy). draft state is local — nothing is saved
 *   until Save is pressed, and clearing the box restores the platform link on the storefront.
 * @param {object} props
 * @returns {JSX.Element}
 */
function LegalDoc({ label, hint, value, busy, onSave }: {
  label : string
  hint  : string
  value : string
  busy  : boolean
  onSave: (text: string) => void
}) {

  const [draft, set_draft] = useState(value)

  // - re-sync when the section reloads from the server (e.g. after a save elsewhere). - \\
  useEffect(() => { set_draft(value) }, [value])

  const dirty = draft !== value

  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-xs font-medium text-foreground/50">{label}</p>
        <p className="text-[11px] text-foreground/30">{draft.length ? `${draft.length} / ${__max_legal_chars}` : 'Empty — uses the Lua Aegis document'}</p>
      </div>
      <textarea
        value      ={draft}
        onChange   ={e => set_draft(e.target.value.slice(0, __max_legal_chars))}
        placeholder={hint}
        rows       ={6}
        aria-label ={label}
        className  ="w-full bg-foreground/[0.06] border border-foreground/10 rounded-2xl px-3 py-2 text-[13px] text-foreground placeholder:text-foreground/30 focus:outline-none focus:border-foreground/25 transition-colors resize-y"
      />
      <div className="flex justify-end gap-2">
        {dirty && <Button variant="ghost" size="sm" onPress={() => set_draft(value)} isDisabled={busy}>Discard</Button>}
        <Button variant="secondary" size="sm" onPress={() => onSave(draft)} isDisabled={busy || !dirty}>Save</Button>
      </div>
    </div>
  )
}

/**
 * @description legal docs section — Terms of Service and Privacy Policy written by the store owner.
 * @returns {JSX.Element}
 */
export default function LegalSection() {

  const { data, busy, set_busy, patch } = useStorefront()

  const save = useCallback(async (body: { tos_text?: string; privacy_text?: string }) => {
    set_busy(true)
    const ok = await patch(body)
    set_busy(false)
    if (ok) toast.success('Saved')
  }, [patch, set_busy])

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-medium text-foreground/70">Legal</h3>
      <Card>
        <div className="px-4 py-4 space-y-5">
          <p className="text-[12px] text-foreground/40">
            Buyers purchase from you, not from Lua Aegis — so write your own terms here. They open right on your store page.
            Leave a box empty and that link points at the Lua Aegis document instead. Plain text only.
          </p>
          <LegalDoc
            label ="Terms of Service"
            hint  ="What buyers get, your refund and chargeback policy, how keys are delivered, what voids a key…"
            value ={data.tos_text}
            busy  ={busy}
            onSave={text => save({ tos_text: text })}
          />
          <LegalDoc
            label ="Privacy Policy"
            hint  ="What you collect (Discord ID, payment reference), why you keep it, and how buyers can reach you…"
            value ={data.privacy_text}
            busy  ={busy}
            onSave={text => save({ privacy_text: text })}
          />
        </div>
      </Card>
    </div>
  )

}
