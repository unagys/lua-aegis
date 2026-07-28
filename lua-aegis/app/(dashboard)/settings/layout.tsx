'use client'

// - settings layout — NESTED under (dashboard)/layout.tsx. the persistent dashboard Sidebar +     - \\
// - centered shell come from the parent layout, so this only provides settings context + the       - \\
// - mobile hero + footer + logout dialog. moving settings into the (dashboard) group means the     - \\
// - sidebar is ONE persistent instance across every dashboard tab (incl. Settings) — no remount,   - \\
// - no flash. that's also why the old artificial 600ms skeleton is gone.                            - \\
import { useState, useEffect, useMemo } from 'react'
import Link                             from 'next/link'
import { usePathname, useRouter }       from 'next/navigation'
import { useTopbarConfig,
         useSession }                   from '@/components/layout/topbar'
import type { topbar_mobile_item }      from '@/components/layout/topbar'
import type { account_detail }          from '@/models'
import { SettingsContext }              from './_context'
import { get_plan }                     from './_shared'
import { AegisLogo }                    from '@/components/icons/aegis_logo'
import { useAvatarEditor }              from '@/components/avatar/avatar_editor'

import { Button }                       from '@hui-component/button'
import { Chip }                         from '@hui-component/chip'
import { AlertDialog, useOverlayState } from '@hui-component/alert-dialog'

import { UserRounded, WalletMoney,
         Key, Palette, Logout, Camera,
         UsersGroupTwoRounded }         from '@solar-icons/react'

// - sidebar items — used ONLY for the mobile topbar drawer config now (desktop nav lives in the    - \\
// - shared dashboard Sidebar, which expands Settings into these same sub-tabs via useResolvedNav).  - \\
type solar_icon = React.ComponentType<{
  size     ?: number
  color    ?: string
  weight   ?: 'Bold' | 'Linear' | 'Outline' | 'BoldDuotone'
  className?: string
}>

interface sidebar_item {
  id   : string
  label: string
  href : string
  Icon : solar_icon
}

const __sidebar_items: sidebar_item[] = [
  { id: 'profile',    label: 'Profile',    href: '/settings/profile',    Icon: UserRounded          },
  { id: 'billing',    label: 'Billing',    href: '/settings/billing',    Icon: WalletMoney          },
  { id: 'referral',   label: 'Referral',   href: '/settings/referral',   Icon: UsersGroupTwoRounded },
  { id: 'api_tokens', label: 'API tokens', href: '/settings/api_tokens', Icon: Key                  },
  { id: 'theme',      label: 'Theme',      href: '/settings/theme',      Icon: Palette              },
]

// - LAYOUT - \\

/**
 * @description settings nested layout — settings context + mobile hero + footer + logout dialog.
 *   the dashboard Sidebar and centered shell are provided by the parent (dashboard)/layout.tsx.
 * @param {{ children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const { user, sign_out }                     = useSession()
  const pathname                               = usePathname()
  const router                                 = useRouter()
  const [account,         set_account]         = useState<account_detail | null>(null)
  const [account_loading, set_account_loading] = useState(true)
  const logout_state                           = useOverlayState()

  const active_id = __sidebar_items.find(item => pathname.startsWith(item.href))?.id ?? 'profile'

  // - fetch account details once session is ready. /settings only reads the `account` block — the - \\
  // - sidebar email/plan/region fields — so we ignore analytics + projects on the server side and  - \\
  // - get the cheapest possible response. payload is the v3 envelope, so account lives under        - \\
  // - d.data.account.                                                                                - \\
  useEffect(() => {
    if (!user?.sub) { set_account_loading(false); return }
    set_account_loading(true)
    fetch(`/api/v3/accounts/${user.sub}/details?ignore=analytics,projects`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        const acct = (d?.data?.account ?? d?.account) as account_detail | undefined
        if (acct) set_account(acct)
      })
      .catch(() => {})
      .finally(() => set_account_loading(false))
  }, [user?.sub])

  const mobile_items = useMemo<topbar_mobile_item[]>(() =>
    __sidebar_items.map(item => ({
      id       : item.id,
      label    : item.label,
      icon     : <item.Icon size={16} color="currentColor" weight="Bold" className={active_id === item.id ? 'text-foreground/75' : 'text-foreground/28'} />,
      is_active: active_id === item.id,
      on_click : () => router.push(item.href),
    }))
  , [active_id])

  // - no back_href: sidebar nav already handles navigation, so the mobile "< Dashboard" link is redundant - \\
  useTopbarConfig(mobile_items, 'Settings', [active_id])

  // - pre-resolved by /auth/me: custom upload → discord avatar → default template. - \\
  const avatar_url                 = user?.avatar_url ?? null
  const { open: open_avatar_edit } = useAvatarEditor()

  return (
    <SettingsContext.Provider value={{
      user,
      account,
      account_loading,
      on_account_update: updates => set_account(prev => prev ? { ...prev, ...updates } : prev),
    }}>

      {/* - flex column fills the viewport (minus the parent shell's pt-20 + pb-16) so the footer can - */}
      {/* - push to the very bottom via mt-auto, regardless of how short the tab content is.           - */}
      <div className="flex flex-col min-h-[calc(100vh-9rem)]">

      {/* - mobile: user hero (desktop identity lives in the shared dashboard sidebar) - */}
      <div className="sm:hidden flex items-center gap-4 mb-6">
        <button
          type      ="button"
          onClick   ={open_avatar_edit}
          aria-label="Edit avatar"
          className ="relative w-[56px] h-[56px] shrink-0 rounded-2xl group/avatar"
        >
          {avatar_url && (
            <img
              src={avatar_url}
              alt=""
              aria-hidden
              className="absolute inset-0 w-full h-full rounded-2xl object-cover scale-[1.25] opacity-35 blur-[10px]"
            />
          )}
          <div className="relative w-[56px] h-[56px] rounded-2xl overflow-hidden bg-foreground/[0.06] flex items-center justify-center">
            {avatar_url ? (
              <img
                src={avatar_url}
                alt={user?.username ?? ''}
                width={56}
                height={56}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-xl text-foreground/35 font-medium">
                {user?.username?.[0]?.toUpperCase() ?? '?'}
              </span>
            )}
            {/* - hover scrim + camera affordance signals the avatar is editable. - */}
            <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 group-hover/avatar:opacity-100 transition-opacity duration-200">
              <Camera size={16} color="white" weight="Bold" />
            </div>
          </div>
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="text-[16px] font-medium text-foreground/90 truncate" style={{ letterSpacing: '-0.25px' }}>
              {user?.username ?? '—'}
            </p>
            <Chip variant="soft" size="sm" className="shrink-0">{get_plan(account)}</Chip>
          </div>
          {user?.handle && (
            <p className="text-[12px] text-foreground/30 mt-0.5">@{user.handle}</p>
          )}
        </div>
      </div>

      {/* - tab content - */}
      {children}

      {/* - footer — mt-auto pins it to the bottom of the viewport-filling column - */}
      <footer className="mt-auto pt-12 border-t border-foreground/[0.05]">
        <div className="py-5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AegisLogo className="w-4 h-4 text-foreground/25" />
            <span className="text-[12px] text-foreground/20">Lua Aegis</span>
          </div>
          <div className="flex items-center gap-5">
            <Link href="/privacy-policy"   className="text-[12px] text-foreground/20 hover:text-foreground/45 transition-colors">Privacy</Link>
            <Link href="/terms-of-service" className="text-[12px] text-foreground/20 hover:text-foreground/45 transition-colors">Terms</Link>
          </div>
        </div>
      </footer>

      </div>

      {/* - logout confirm dialog - */}
      <AlertDialog isOpen={logout_state.isOpen} onOpenChange={logout_state.setOpen}>
        <AlertDialog.Backdrop>
          <AlertDialog.Container size="xs">
            <AlertDialog.Dialog>
              <AlertDialog.CloseTrigger aria-label="Close" />
              <AlertDialog.Header>
                <AlertDialog.Icon className="bg-danger/10 text-danger">
                  <Logout size={20} color="currentColor" weight="Bold" />
                </AlertDialog.Icon>
                <AlertDialog.Heading>Sign out?</AlertDialog.Heading>
              </AlertDialog.Header>
              <AlertDialog.Body>
                <p className="text-[13px] text-foreground/40 leading-relaxed">
                  You'll be signed out of your account and redirected to the sign in page.
                </p>
              </AlertDialog.Body>
              <AlertDialog.Footer>
                <Button slot="close" variant="secondary">Cancel</Button>
                <Button slot="close" variant="danger" onPress={sign_out}>Sign out</Button>
              </AlertDialog.Footer>
            </AlertDialog.Dialog>
          </AlertDialog.Container>
        </AlertDialog.Backdrop>
      </AlertDialog>

    </SettingsContext.Provider>
  )
}
