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

import { Button }                       from '@hui-component/button'
import { Chip }                         from '@hui-component/chip'
import { AlertDialog, useOverlayState } from '@hui-component/alert-dialog'

import { UserRounded, WalletMoney,
         Key, Logout }                  from '@solar-icons/react'

// - sidebar items — used ONLY for the mobile topbar drawer config now (desktop nav lives in the    - \\
// - shared dashboard Sidebar, which expands Settings into these same sub-tabs via useResolvedNav).  - \\
type solar_icon = React.ComponentType<{
  size   ?: number
  color  ?: string
  weight ?: 'Bold' | 'Linear' | 'Outline' | 'BoldDuotone'
}>

interface sidebar_item {
  id   : string
  label: string
  href : string
  Icon : solar_icon
}

const __sidebar_items: sidebar_item[] = [
  { id: 'profile',    label: 'Profile',    href: '/settings/profile',    Icon: UserRounded },
  { id: 'billing',    label: 'Billing',    href: '/settings/billing',    Icon: WalletMoney },
  { id: 'api_tokens', label: 'API tokens', href: '/settings/api_tokens', Icon: Key         },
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
      icon     : <item.Icon size={16} color={active_id === item.id ? 'rgba(255,255,255,0.75)' : 'rgba(255,255,255,0.28)'} weight="Bold" />,
      is_active: active_id === item.id,
      on_click : () => router.push(item.href),
    }))
  , [active_id])

  useTopbarConfig(mobile_items, 'Settings', [active_id], '/dashboard')

  const avatar_url = user?.avatar
    ? `https://cdn.discordapp.com/avatars/${user.discord_id}/${user.avatar}.png?size=128`
    : null

  return (
    <SettingsContext.Provider value={{
      user,
      account,
      account_loading,
      on_account_update: updates => set_account(prev => prev ? { ...prev, ...updates } : prev),
    }}>

      {/* - mobile: user hero (desktop identity lives in the shared dashboard sidebar) - */}
      <div className="sm:hidden flex items-center gap-4 mb-6">
        <div className="relative w-[56px] h-[56px] shrink-0">
          {avatar_url && (
            <img
              src={avatar_url}
              alt=""
              aria-hidden
              className="absolute inset-0 w-full h-full rounded-2xl object-cover scale-[1.25] opacity-35 blur-[10px]"
            />
          )}
          <div className="relative w-[56px] h-[56px] rounded-2xl overflow-hidden bg-white/[0.06] flex items-center justify-center">
            {avatar_url ? (
              <img
                src={avatar_url}
                alt={user?.username ?? ''}
                width={56}
                height={56}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-xl text-white/35 font-medium">
                {user?.username?.[0]?.toUpperCase() ?? '?'}
              </span>
            )}
          </div>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="text-[16px] font-medium text-white/90 truncate" style={{ letterSpacing: '-0.25px' }}>
              {user?.username ?? '—'}
            </p>
            <Chip variant="soft" size="sm" className="shrink-0">{get_plan(account)}</Chip>
          </div>
          {user?.handle && (
            <p className="text-[12px] text-white/30 mt-0.5">@{user.handle}</p>
          )}
        </div>
      </div>

      {/* - tab content - */}
      {children}

      {/* - footer - */}
      <footer className="mt-12 border-t border-white/[0.05]">
        <div className="py-5 flex items-center justify-between">
          <span className="text-[12px] text-white/20">Lua Aegis</span>
          <div className="flex items-center gap-5">
            <Link href="/privacy-policy"   className="text-[12px] text-white/20 hover:text-white/45 transition-colors">Privacy</Link>
            <Link href="/terms-of-service" className="text-[12px] text-white/20 hover:text-white/45 transition-colors">Terms</Link>
          </div>
        </div>
      </footer>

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
