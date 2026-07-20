'use client'

import { useEffect, useRef, useState,
         type ReactNode }                    from 'react'
import { csrf_fetch, cn }                     from '@/lib/utils'
import { useOverlayState }                    from '@hui-component/modal'
import { Modal as HuiModal }                  from '@hui-component/modal'
import { Button, LoadingButton }              from '@hui-component/button'
import { Input }                              from '@hui-component/input'
import { Select, ListBox }                    from '@hui-component/select'
import { toast }                              from '@hui-component/toast'
import { Xmark }                              from '@gravity-ui/icons'
import { UserRounded, Letter }                from '@solar-icons/react'
import { __field_stroke, __perm_groups,
         __perm_group_labels, build_permissions,
         type perm_group, type perm_level }   from './_collab_shared'

interface add_team_modal_props {
  state   : ReturnType<typeof useOverlayState>
  on_added: () => void | Promise<void>
}

type add_tab = 'invite' | 'permissions'

const __tabs: { id: add_tab; label: string }[] = [
  { id: 'invite',      label: 'Invite' },
  { id: 'permissions', label: 'Permissions' },
]

const __level_options: { id: perm_level; label: string }[] = [
  { id: 'none',   label: 'No access' },
  { id: 'view',   label: 'Can view' },
  { id: 'manage', label: 'Can manage' },
]

const __default_levels: Record<perm_group, perm_level> = {
  account: 'view',
  project: 'view',
  user   : 'none',
  reward : 'none',
}

/**
 * @description wraps tab content with a ResizeObserver height transition so the modal resizes smoothly
 *   between tabs. mirrors the helper in manage_users_modal.
 */
function AnimatedTabContent({ children }: { children: ReactNode }) {

  const inner_ref            = useRef<HTMLDivElement>(null)
  const [height, set_height] = useState<number | null>(null)

  useEffect(() => {
    const el = inner_ref.current
    if (!el) return
    const ro = new ResizeObserver(entries => {
      const h = entries[0]?.contentRect.height
      if (h != null) set_height(h)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  return (
    <div className="overflow-hidden min-h-0" style={{ height: height !== null ? `${height}px` : 'auto', transition: 'height 280ms cubic-bezier(0.4, 0, 0.2, 1)' }}>
      <div ref={inner_ref} className="overflow-y-auto" style={{ maxHeight: 'min(400px, calc(100dvh - 320px))' }}>
        {children}
      </div>
    </div>
  )
}

/**
 * @description one labelled permission dropdown (No access / Can view / Can manage).
 */
function PermSelect({ group, value, on_change }: { group: perm_group; value: perm_level; on_change: (level: perm_level) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <span className="text-[13px] text-foreground/75">{__perm_group_labels[group]}</span>
      <Select
        aria-label       ={__perm_group_labels[group]}
        selectedKey      ={value}
        onSelectionChange={key => key && on_change(key as perm_level)}
        className        ="w-40 shrink-0"
      >
        <Select.Trigger className="bg-foreground/[0.06] hover:bg-foreground/[0.09] whitespace-nowrap">
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover className="min-w-40">
          <ListBox>
            {__level_options.map(option => (
              <ListBox.Item key={option.id} id={option.id} textValue={option.label}>
                {option.label}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
    </div>
  )
}

/**
 * @description simplified "Add team member" invite modal — tabbed (Invite / Permissions), mirroring the
 *   manage-users modal. Invite tab collects a display name + email; Permissions tab uses four grouped
 *   dropdowns. Reserves a seat and emails a single-use invitation link plus a login key.
 * @param {add_team_modal_props} props
 * @returns {JSX.Element}
 */
export function AddTeamModal({ state, on_added }: add_team_modal_props) {

  const [tab,    set_tab]    = useState<add_tab>('invite')
  const [name,   set_name]   = useState('')
  const [email,  set_email]  = useState('')
  const [levels, set_levels] = useState<Record<perm_group, perm_level>>(__default_levels)
  const [is_sending, set_is_sending] = useState(false)

  useEffect(() => {
    if (!state.isOpen) return
    set_tab('invite')
    set_name('')
    set_email('')
    set_levels(__default_levels)
    set_is_sending(false)
  }, [state.isOpen])

  const set_level = (group: perm_group, level: perm_level): void => {
    set_levels(current => ({ ...current, [group]: level }))
  }

  const __email_ok = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const __has_perm = __perm_groups.some(group => levels[group] !== 'none')
  const __valid    = __email_ok && __has_perm

  const invite = async (): Promise<void> => {
    if (!__valid || is_sending) return
    set_is_sending(true)
    try {
      const response = await csrf_fetch('/api/v3/workspaces/invitations', {
        method : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body   : JSON.stringify({
          email      : email.trim(),
          name       : name.trim(),
          permissions: build_permissions(levels),
          scope_type : 'account',
          project_ids: [],
        }),
      })
      const json = await response.json().catch(() => null)
      if (!response.ok || !json?.success) {
        toast.danger(json?.error ?? 'Invitation failed')
        // - surface the missing-permission / email problems on the relevant tab. - \\
        if (!__email_ok) set_tab('invite')
        return
      }
      toast[json?.data?.email_sent ? 'success' : 'danger'](
        json?.data?.email_sent
          ? 'Invitation sent — the seat is reserved.'
          : 'Invitation reserved, but email delivery failed. You can resend it from Waiting.',
      )
      await on_added()
      state.close()
    } catch {
      toast.danger('Network error — please try again')
    } finally {
      set_is_sending(false)
    }
  }

  return (
    <HuiModal state={state}>
      <HuiModal.Backdrop isDismissable>
        <HuiModal.Container placement="center">
          <HuiModal.Dialog className="!p-0 overflow-hidden liquid-glass-border sm:!max-w-[520px] max-h-[calc(100dvh-2rem)] sm:max-h-[560px] flex flex-col">

            <div className="flex flex-col relative flex-1 min-h-0">

              <Button
                isIconOnly variant="ghost" size="sm" aria-label="Close" onPress={state.close}
                className="absolute top-3 right-3 z-20 bg-default/40 backdrop-blur-md hover:bg-default/65 liquid-glass-border"
              >
                <Xmark />
              </Button>

              <div className="px-5 pt-5 pb-3">
                <p className="text-[17px] font-normal text-foreground/95 truncate leading-tight pr-10" style={{ letterSpacing: '-0.2px' }}>
                  Add team member
                </p>
                <p className="text-[12px] text-foreground/40 mt-0.5">
                  Invite a teammate without sharing owner credentials.
                </p>
              </div>

              {/* tab bar */}
              <div className="relative">
                <div className="absolute bottom-0 inset-x-0 h-px bg-separator pointer-events-none" />
                <div className="flex overflow-x-auto overflow-y-hidden scrollbar-hide px-4 gap-0.5">
                  {__tabs.map(({ id, label }) => (
                    <button
                      key={id}
                      onClick={() => set_tab(id)}
                      className={cn(
                        'relative text-[13px] px-4 py-2.5 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0',
                        'after:absolute after:bottom-0 after:inset-x-0 after:h-[1.5px] after:transition-colors',
                        tab === id
                          ? 'text-foreground/80 after:bg-foreground/60'
                          : 'text-foreground/35 after:bg-transparent hover:text-foreground/55',
                      )}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* tab body */}
              <AnimatedTabContent>
                {tab === 'invite' ? (
                  <div className="px-5 py-4 space-y-4">
                    <div className="flex flex-col gap-1.5">
                      <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                        <UserRounded size={11} color="currentColor" weight="Bold" />
                        Name
                      </label>
                      <Input
                        aria-label ="Name for the invite"
                        value      ={name}
                        onChange   ={e => set_name(e.target.value)}
                        placeholder="e.g. Alex from support"
                        maxLength  ={40}
                        className  ={__field_stroke}
                        autoFocus
                        fullWidth
                      />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <label className="flex items-center gap-1.5 text-[11px] text-foreground/50">
                        <Letter size={11} color="currentColor" weight="Bold" />
                        Email <span className="text-danger/70">*</span>
                      </label>
                      <Input
                        aria-label ="Collaborator email"
                        type       ="email"
                        value      ={email}
                        onChange   ={e => set_email(e.target.value)}
                        onKeyDown  ={e => { if (e.key === 'Enter') void invite() }}
                        placeholder="developer@example.com"
                        className  ={__field_stroke}
                        fullWidth
                      />
                      <p className="text-[11px] text-foreground/30">We&apos;ll email an invite link and a login key to this address.</p>
                    </div>
                  </div>
                ) : (
                  <div className="px-5 py-4">
                    <div className="rounded-2xl bg-default/30 border border-separator overflow-hidden divide-y divide-separator">
                      {__perm_groups.map(group => (
                        <PermSelect key={group} group={group} value={levels[group]} on_change={level => set_level(group, level)} />
                      ))}
                    </div>
                    <p className="mt-2 text-[11px] text-foreground/30">“Can manage” automatically includes view access.</p>
                  </div>
                )}
              </AnimatedTabContent>

              {/* footer action row */}
              <div className="h-px bg-separator" />
              <div className="flex items-center gap-2 px-5 py-4">
                <Button variant="secondary" size="sm" isDisabled={is_sending} onPress={state.close}>Cancel</Button>
                <div className="flex-1" />
                <LoadingButton size="sm" is_pending={is_sending} isDisabled={!__valid} onPress={() => void invite()}>
                  <Letter size={15} color="currentColor" weight="Bold" /> Send invite
                </LoadingButton>
              </div>

            </div>

          </HuiModal.Dialog>
        </HuiModal.Container>
      </HuiModal.Backdrop>
    </HuiModal>
  )

}
