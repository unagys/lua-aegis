'use client'

// - inert visual repro of the "New product" modal (app/(dashboard)/marketplace/products/page.tsx) for - \\
// -  the marketing Storefront section. the real modal posts through csrf_fetch and needs a session, so  - \\
// -  it can't run here; this rebuilds the dialog box with fixed state, reusing the real HeroUI          - \\
// -  primitives with uncontrolled defaults. the Select is the genuine HeroUI Select — its popover just  - \\
// -  never opens because the composite owns `inert`. dark-locked.                                       - \\
import { Input }                from '@hui-component/input'
import { Select, ListBox }      from '@hui-component/select'
import { Switch }               from '@hui-component/switch'
import { Button }               from '@hui-component/button'

// - mock projects behind the Project dropdown; the first is the selected one. a tier points at a - \\
// -  PROJECT, not a single script — the real modal reads the same shape (id, name, script_count). - \\
const __projects = [
  { id: 'p1', name: 'Atomic Hub',   script_count: 3 },
  { id: 'p2', name: 'Nova Utility', script_count: 1 },
  { id: 'p3', name: 'Vector Suite', script_count: 2 },
]

/**
 * @description a labelled field cell — label with an optional inline hint, plus its control.
 * @param {{ label: string; hint?: string; children: React.ReactNode }} props
 * @returns {JSX.Element}
 */
function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {

  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium text-foreground/50">
        {label}
        {hint && <span className="font-normal text-foreground/30"> {hint}</span>}
      </p>
      {children}
    </div>
  )

}

/**
 * @description inert reproduction of the New product modal, dark-locked, for the marketing composite.
 *   shows the tier name, target project, duration, price + currency, and the storefront-visibility switch.
 * @returns {JSX.Element}
 */
export function StorefrontPreviewModal() {

  return (
    <div className="dark liquid-glass-border relative flex w-[560px] flex-col overflow-hidden rounded-[28px] bg-surface text-foreground shadow-[0_40px_120px_-30px_rgba(0,0,0,0.85)]">

      {/* close button — frosted, top-right (matches the real modal) */}
      <Button
        isIconOnly
        variant   ="ghost"
        size      ="sm"
        aria-label="Close"
        className ="liquid-glass-border absolute right-3 top-3 z-20 bg-default/40 backdrop-blur-md"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M6 6L18 18M18 6L6 18" />
        </svg>
      </Button>

      {/* HEADER */}
      <div className="px-5 pb-3 pt-5">
        <p className="truncate pr-10 text-[17px] font-normal leading-tight text-foreground/95" style={{ letterSpacing: '-0.2px' }}>
          New product
        </p>
        <p className="mt-0.5 text-[12px] text-foreground/40">Points at one of your projects. The buyer pays this price through your connected gateway.</p>
      </div>

      {/* BODY */}
      <div className="border-t border-separator px-5 py-4">

        <div className="grid grid-cols-2 gap-3">

          <Field label="Tier name">
            <Input aria-label="Tier name" defaultValue="30 Days" readOnly className="w-full bg-foreground/[0.04]" />
          </Field>

          <Field label="Project">
            <Select
              aria-label       ="Project"
              placeholder      ="Select a project…"
              selectedKey      ={__projects[0].id}
              onSelectionChange={() => {}}
              className        ="w-full"
            >
              <Select.Trigger className="w-full justify-between bg-foreground/[0.04] hover:bg-foreground/[0.06]">
                <Select.Value />
                <Select.Indicator />
              </Select.Trigger>
              <Select.Popover className="min-w-64 max-h-64">
                <ListBox>
                  {__projects.map(p => (
                    <ListBox.Item key={p.id} id={p.id} textValue={`${p.name} · ${p.script_count} script${p.script_count === 1 ? '' : 's'}`}>
                      {p.name} <span className="text-foreground/40">· {p.script_count} script{p.script_count === 1 ? '' : 's'}</span> <ListBox.ItemIndicator />
                    </ListBox.Item>
                  ))}
                </ListBox>
              </Select.Popover>
            </Select>
          </Field>

          <Field label="Duration" hint="days (blank = permanent)">
            <Input aria-label="Duration" defaultValue="30" readOnly className="w-full bg-foreground/[0.04]" />
          </Field>

          <Field label="Price" hint="charged to the buyer">
            <div className="flex gap-2">
              <Input aria-label="Price" defaultValue="129000" readOnly className="w-full bg-foreground/[0.04]" />
              <Input aria-label="Currency" defaultValue="IDR" readOnly className="w-20 bg-foreground/[0.04]" />
            </div>
          </Field>

        </div>

        <label className="flex items-center gap-2 pt-4 text-xs text-foreground/60">
          <Switch defaultSelected className="shrink-0 overflow-visible">
            <Switch.Control className="!overflow-visible"><Switch.Thumb /></Switch.Control>
          </Switch>
          Active (shown on storefront)
        </label>

      </div>

      {/* FOOTER */}
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-separator px-5 py-3">
        <Button variant="secondary" size="sm">Cancel</Button>
        <Button variant="primary" size="sm">Create</Button>
      </div>

    </div>
  )

}
