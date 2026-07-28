'use client'

// - bulk-action UI for the Users table: a floating bar that appears when rows are selected, plus an - \\
// - adaptive input modal. the page owns the actual mutation logic (loop over selected user ids);    - \\
// - these are presentational + collect per-action input.                                             - \\
import { useEffect, useState } from 'react'
import { createPortal }        from 'react-dom'
import { motion, AnimatePresence } from 'motion/react'
import { AppModal,
         useOverlayState }     from '@hui-component/modal'
import { Button }              from '@hui-component/button'
import { Input }               from '@hui-component/input'
import { TextArea }            from '@heroui/react'
import { Gift,
         PenNewSquare,
         TrashBinTrash,
         Power,
         Letter,
         Snowflake,
         Play }                from '@solar-icons/react'
import { Xmark }               from '@gravity-ui/icons'

// !!! TYPES !!! \\

export type bulk_kind = 'compensate' | 'note' | 'freeze' | 'unfreeze' | 'delete' | 'shutdown' | 'message'

// - collected input per action; the page reads only the fields relevant to `kind` - \\
export interface bulk_params {
  days ?: number
  note ?: string
  title?: string
  desc ?: string
}

// - one config per action drives the bar button (label + hover tooltip) and the modal chrome - \\
const __actions: { kind: bulk_kind; label: string; tip: string; Icon: typeof Gift; danger?: boolean }[] = [
  { kind: 'compensate', label: 'Compensate', tip: 'Add days to the selected users’ keys',     Icon: Gift          },
  { kind: 'note',       label: 'Note',       tip: 'Overwrite the note on the selected users',  Icon: PenNewSquare  },
  { kind: 'freeze',     label: 'Freeze',     tip: 'Pause time + block execution on the selected keys', Icon: Snowflake },
  { kind: 'unfreeze',   label: 'Unfreeze',   tip: 'Resume the selected frozen keys',           Icon: Play          },
  { kind: 'message',    label: 'Message',    tip: 'Send a message to the online selected users', Icon: Letter      },
  { kind: 'shutdown',   label: 'Shutdown',   tip: 'Shut down the online selected users',       Icon: Power         },
  { kind: 'delete',     label: 'Delete',     tip: 'Permanently delete the selected users',     Icon: TrashBinTrash, danger: true },
]

// !!! FLOATING BAR !!! \\

export interface bulk_action_bar_props {
  count   : number
  onAction: (kind: bulk_kind) => void
  onClear : () => void
}

/**
 * @description floating action bar pinned to the bottom of the viewport. portals to document.body so
 *   it escapes the transformed dashboard shell and stays truly fixed. animates in/out via the shared
 *   opacity+y+scale spring (transform/opacity only — GPU-friendly).
 * @param {bulk_action_bar_props} props
 * @returns {JSX.Element | null}
 */
export function BulkActionBar({ count, onAction, onClear }: bulk_action_bar_props) {

  const [mounted, set_mounted] = useState(false)
  const [hovered, set_hovered] = useState<bulk_kind | null>(null)
  useEffect(() => { set_mounted(true) }, [])

  if (!mounted) return null

  return createPortal(
    <AnimatePresence>
      {count > 0 && (
        <motion.div
          key       ="bulk-bar"
          className ="fixed bottom-6 inset-x-2 sm:inset-x-4 z-[60] flex justify-center pointer-events-none"
          initial   ={{ opacity: 0, y: 24, scale: 0.97 }}
          animate   ={{ opacity: 1, y: 0,  scale: 1    }}
          exit      ={{ opacity: 0, y: 16, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 320, damping: 32 }}
        >
          <div className="pointer-events-auto flex items-center gap-1 max-w-full overflow-x-auto scrollbar-hide rounded-full bg-background/95 backdrop-blur border border-foreground/10 shadow-[0_8px_24px_-4px_rgba(0,0,0,0.6)] pl-4 pr-2 py-1.5">

            <span className="text-[13px] text-foreground/70 font-medium whitespace-nowrap shrink-0 pr-1">
              {count} selected
            </span>
            <div className="h-4 w-px bg-foreground/10 shrink-0 mx-0.5" />

            {__actions.map(({ kind, label, tip, Icon, danger }) => (
              <div
                key         ={kind}
                className   ="relative shrink-0"
                onMouseEnter={() => set_hovered(kind)}
                onMouseLeave={() => set_hovered(prev => (prev === kind ? null : prev))}
              >
                {/* hover tooltip — explains what the action does */}
                {hovered === kind && (
                  <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2.5 py-1.5 rounded-xl bg-surface border border-foreground/10 shadow-[0_4px_12px_-2px_rgba(0,0,0,0.6)] text-[11px] text-foreground/80 whitespace-nowrap pointer-events-none z-20">
                    {tip}
                  </div>
                )}
                <Button
                  variant   ={danger ? 'danger-soft' : 'ghost'}
                  size      ="sm"
                  className ="rounded-full"
                  onPress   ={() => onAction(kind)}
                >
                  <Icon size={15} color="currentColor" />
                  <span className="hidden sm:inline">{label}</span>
                </Button>
              </div>
            ))}

            {/* clear — pure X glyph at the right, no circle */}
            <div className="h-4 w-px bg-foreground/10 shrink-0 mx-0.5" />
            <button
              type      ="button"
              aria-label="Clear selection"
              onClick   ={onClear}
              className ="shrink-0 flex items-center justify-center px-1.5 text-foreground/40 hover:text-foreground transition-colors"
            >
              <Xmark className="w-4 h-4" />
            </button>

          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )

}

// !!! INPUT MODAL !!! \\

const __SHUTDOWN_DEFAULT = 'You have been shutdowned by the owner -- as a request'

export interface bulk_action_modal_props {
  state       : ReturnType<typeof useOverlayState>
  kind        : bulk_kind | null
  count       : number
  online_count: number
  loading     : boolean
  on_submit   : (kind: bulk_kind, params: bulk_params) => void
}

/**
 * @description single modal whose body adapts to the chosen bulk action. collects the per-action
 *   input then hands it to the page via on_submit. delete needs no input — just a confirm.
 * @param {bulk_action_modal_props} props
 * @returns {JSX.Element}
 */
export function BulkActionModal({ state, kind, count, online_count, loading, on_submit }: bulk_action_modal_props) {

  const [days,  set_days]  = useState('')
  const [note,  set_note]  = useState('')
  const [title, set_title] = useState('')
  const [desc,  set_desc]  = useState('')

  // - reset form whenever the modal (re)opens or the action changes - \\
  useEffect(() => {
    if (!state.isOpen) return
    set_days('')
    set_note('')
    set_title('')
    set_desc(kind === 'shutdown' ? __SHUTDOWN_DEFAULT : '')
  }, [state.isOpen, kind])

  if (!kind) return <AppModal state={state} title="" size="xs"><span /></AppModal>

  // - per-action chrome - \\
  const __targets = kind === 'shutdown' || kind === 'message' ? online_count : count
  const __days_n  = Number(days)
  const __disabled =
    loading ||
    __targets === 0 ||
    (kind === 'compensate' && (!days || !Number.isFinite(__days_n) || __days_n <= 0)) ||
    (kind === 'note'    && note.trim().length === 0) ||
    (kind === 'message' && desc.trim().length === 0)

  const __submit = () => on_submit(kind, {
    days : kind === 'compensate' ? __days_n : undefined,
    note : kind === 'note'    ? note.trim() : undefined,
    title: kind === 'message' ? (title.trim() || undefined) : undefined,
    desc : kind === 'message' ? desc.trim()
         : kind === 'shutdown' ? (desc.trim() || undefined)
         : undefined,
  })

  const __meta: Record<bulk_kind, { title: string; icon: React.ReactNode; icon_class: string; cta: string; variant: 'primary' | 'danger' }> = {
    compensate: { title: 'Compensate Selected', icon: <Gift className="size-5" />,          icon_class: 'bg-primary/10 text-primary', cta: 'Add days',  variant: 'primary' },
    note:       { title: 'Note Selected',        icon: <PenNewSquare className="size-5" />,  icon_class: 'bg-primary/10 text-primary', cta: 'Save note', variant: 'primary' },
    freeze:     { title: 'Freeze Selected',      icon: <Snowflake className="size-5" />,     icon_class: 'bg-primary/10 text-primary', cta: 'Freeze',    variant: 'primary' },
    unfreeze:   { title: 'Unfreeze Selected',    icon: <Play className="size-5" />,          icon_class: 'bg-primary/10 text-primary', cta: 'Unfreeze',  variant: 'primary' },
    message:    { title: 'Message Selected',     icon: <Letter className="size-5" />,        icon_class: 'bg-primary/10 text-primary', cta: 'Send',      variant: 'primary' },
    shutdown:   { title: 'Shutdown Selected',    icon: <Power className="size-5" />,          icon_class: 'bg-danger/10 text-danger',   cta: 'Shutdown',  variant: 'danger'  },
    delete:     { title: 'Delete Selected',      icon: <TrashBinTrash className="size-5" />, icon_class: 'bg-danger/10 text-danger',   cta: 'Delete',    variant: 'danger'  },
  }
  const m = __meta[kind]

  return (
    <AppModal
      state          ={state}
      title          ={m.title}
      size           ="xs"
      icon           ={m.icon}
      icon_class_name ={m.icon_class}
      footer         ={
        <>
          <Button slot="close" variant="secondary" isDisabled={loading}>Cancel</Button>
          <Button variant={m.variant} isDisabled={__disabled} onPress={__submit}>
            {loading ? 'Working...' : m.cta}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">

        {/* target summary */}
        <p className="text-sm text-foreground/40 leading-relaxed">
          {kind === 'shutdown' || kind === 'message' ? (
            <>Applies to <span className="text-foreground/70 font-medium">{online_count}</span> online user{online_count === 1 ? '' : 's'} of {count} selected{online_count < count ? ' — offline users are skipped' : ''}.</>
          ) : (
            <>Applies to <span className="text-foreground/70 font-medium">{count}</span> selected user{count === 1 ? '' : 's'}.</>
          )}
        </p>

        {kind === 'compensate' && (
          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-muted">Days to add</label>
            <Input
              aria-label ="Days to add to each selected user's key"
              type       ="number"
              placeholder="e.g. 7"
              value      ={days}
              onChange   ={e => set_days(e.target.value)}
              className  ="bg-default/50"
              autoFocus
            />
          </div>
        )}

        {kind === 'note' && (
          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-muted">Note (overwrites existing)</label>
            <Input
              aria-label ="Note to set on each selected user"
              placeholder="e.g. Batch 1 — April 2026"
              value      ={note}
              onChange   ={e => set_note(e.target.value)}
              className  ="bg-default/50"
              autoFocus
            />
          </div>
        )}

        {kind === 'message' && (
          <>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-muted">Title</label>
              <Input
                aria-label ="Message title"
                placeholder="e.g. Notification"
                value      ={title}
                onChange   ={e => set_title(e.target.value)}
                className  ="bg-default/50"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-muted">Description</label>
              <TextArea
                aria-label ="Message description"
                placeholder="Type your message..."
                value      ={desc}
                onChange   ={e => set_desc(e.target.value)}
                rows       ={4}
                className  ="bg-default/50 resize-none"
              />
            </div>
          </>
        )}

        {kind === 'shutdown' && (
          <div className="flex flex-col gap-1.5">
            <label className="text-xs text-muted">Reason (shown to the user)</label>
            <TextArea
              aria-label ="Shutdown reason"
              placeholder="Reason..."
              value      ={desc}
              onChange   ={e => set_desc(e.target.value)}
              rows       ={3}
              className  ="bg-default/50 resize-none"
            />
          </div>
        )}

        {kind === 'freeze' && (
          <p className="text-sm text-foreground/40 leading-relaxed">
            The selected keys will be paused — their remaining time stops and they can’t execute until unfrozen. Any live session is kicked.
          </p>
        )}

        {kind === 'unfreeze' && (
          <p className="text-sm text-foreground/40 leading-relaxed">
            The selected keys resume — their remaining time continues from where it stopped.
          </p>
        )}

        {kind === 'delete' && (
          <p className="text-sm text-danger/70 leading-relaxed">
            These users will be permanently removed from this project. This cannot be undone.
          </p>
        )}

      </div>
    </AppModal>
  )

}
