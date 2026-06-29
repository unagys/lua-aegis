'use client'

// - profile → avatar section. shows the current avatar (custom upload / discord / default template)   - \\
// - and opens the shared crop+zoom editor (mounted by AvatarEditProvider in the dashboard layout). all - \\
// - the upload / remove logic + session refresh lives in the editor, so this card is just the entry    - \\
// - point — the sidebar + settings heroes open the same modal.                                          - \\
import { useSession }           from '@/components/layout/topbar'
import { useAvatarEditor }      from '@/components/avatar/avatar_editor'
import { Card }                 from '@hui-component/card'
import { Button }               from '@hui-component/button'
import { Camera,
         GalleryMinimalistic }  from '@solar-icons/react'

/**
 * @description profile → avatar section. renders the current avatar + a Change button; both the avatar
 *   and the button open the shared avatar editor.
 * @returns {JSX.Element}
 */
export function AvatarCard() {

  const { user }              = useSession()
  const { open }              = useAvatarEditor()
  const avatar_url            = user?.avatar_url ?? null
  const is_custom             = !!avatar_url && avatar_url.startsWith('/avatars/')

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2.5">
        <GalleryMinimalistic size={16} color="currentColor" weight="Bold" className="text-foreground/45" />
        <span className="text-[15px] font-medium text-foreground/80" style={{ letterSpacing: '-0.3px' }}>Avatar</span>
      </div>

      <Card>
        <div className="p-4 flex items-center gap-4">

          {/* - current avatar — click to edit. - */}
          <button
            type      ="button"
            onClick   ={open}
            aria-label="Edit avatar"
            className ="relative w-16 h-16 shrink-0 rounded-2xl overflow-hidden bg-foreground/[0.06] flex items-center justify-center group/avatar"
          >
            {avatar_url ? (
              <img src={avatar_url} alt={user?.username ?? ''} width={64} height={64} className="w-full h-full object-cover" />
            ) : (
              <span className="text-xl text-foreground/35 font-medium">{user?.username?.[0]?.toUpperCase() ?? '?'}</span>
            )}
            <div className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 group-hover/avatar:opacity-100 transition-opacity duration-200">
              <Camera size={18} color="white" weight="Bold" />
            </div>
          </button>

          <div className="flex-1 min-w-0">
            <p className="text-[13px] text-foreground/75 font-medium">Your avatar</p>
            <p className="text-[12px] text-foreground/40 mt-0.5">
              {is_custom ? 'A custom image you uploaded.' : 'Using your default avatar.'} PNG, JPEG or WebP.
            </p>
          </div>

          <Button variant="secondary" className="shrink-0 !text-foreground/80" onPress={open}>
            <Camera size={14} color="currentColor" weight="Bold" />
            Change
          </Button>

        </div>
      </Card>
    </div>
  )

}
