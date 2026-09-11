'use client'

import Link                                        from 'next/link'
import { useEffect, useMemo, useRef, useState }    from 'react'
import styles                                      from './maintenance.module.css'

type maintenance_page_props = {
  font_class_name: string
}

const __signal_width  = 58
const __signal_height = 20
const __footer_width  = 70
const __footer_height = 48
const __glyphs        = ['·', ':', '+', '*', '#', '%', '@']

function __hash(x: number, y: number, phase: number): number {

  let value = Math.imul(x + 17, 374761393) ^ Math.imul(y + 29, 668265263) ^ Math.imul(phase + 7, 1442695041)
  value     = Math.imul(value ^ (value >>> 13), 1274126177)
  return (value ^ (value >>> 16)) >>> 0

}

function __digit_cell(digit: '5' | '0' | '3', x: number, y: number): boolean {

  const top          = y <= 2 && x >= 2 && x <= 13
  const middle       = y >= 8 && y <= 10 && x >= 2 && x <= 13
  const bottom       = y >= 16 && y <= 18 && x >= 2 && x <= 13
  const left_upper   = x <= 3 && y >= 2 && y <= 9
  const left_lower   = x <= 3 && y >= 9 && y <= 16
  const right_upper  = x >= 12 && y >= 2 && y <= 9
  const right_lower  = x >= 12 && y >= 9 && y <= 16

  if (digit === '5') return top || left_upper || middle || right_lower || bottom
  if (digit === '0') return top || left_upper || left_lower || right_upper || right_lower || bottom
  return top || middle || bottom || right_upper || right_lower

}

function __signal_cell(x: number, y: number): boolean {

  const __digit_index = Math.floor((x - 1) / 19)
  if (__digit_index < 0 || __digit_index > 2) return false
  const __local_x = (x - 1) - (__digit_index * 19)
  const __digit   = (['5', '0', '3'] as const)[__digit_index]
  return __digit_cell(__digit, __local_x, y)

}

function __near_signal(x: number, y: number): boolean {

  for (let __dy = -1; __dy <= 1; __dy++) {
    for (let __dx = -1; __dx <= 1; __dx++) {
      if (__signal_cell(x + __dx, y + __dy)) return true
    }
  }
  return false

}

function __make_signal(phase: number): string {

  const __lines: string[] = []
  for (let y = 0; y < __signal_height; y++) {
    let __line = ''
    for (let x = 0; x < __signal_width; x++) {
      const __inside = __signal_cell(x, y)
      const __near   = !__inside && __near_signal(x, y)
      const __noise  = __hash(x, y, phase)
      if (__inside) {
        __line += __glyphs[2 + (__noise % 5)]
      } else if (__near && __noise % 4 === 0) {
        __line += __glyphs[__noise % 3]
      } else if (__noise % 193 === 0) {
        __line += '·'
      } else {
        __line += ' '
      }
    }
    __lines.push(__line)
  }
  return __lines.join('\n')

}

function __footer_cell(x: number, y: number): number {

  const __nx = (x - (__footer_width / 2)) / (__footer_width / 2)
  const __ny = (y - (__footer_height / 2)) / (__footer_height / 2)
  const __shield_width = .54 - Math.max(0, __ny + .35) * .13
  const __shield       = Math.abs(__nx) < __shield_width
    && __ny > -.76
    && __ny < .73
  const __shield_edge  = __shield && (
    Math.abs(Math.abs(__nx) - __shield_width) < .055
    || Math.abs(__ny + .76) < .07
    || Math.abs(__ny - .73) < .07
  )
  const __spark_vertical   = Math.abs(__nx) < .055 && Math.abs(__ny) < .34
  const __spark_horizontal = Math.abs(__ny) < .075 && Math.abs(__nx) < .24
  const __spark_diagonal   = Math.abs(Math.abs(__nx) - Math.abs(__ny) * .72) < .045
    && Math.abs(__nx) < .2
    && Math.abs(__ny) < .28
  const __spark = __spark_vertical || __spark_horizontal || __spark_diagonal

  if (__spark) return 3
  if (__shield_edge) return 2
  if (__shield) return 1
  return 0

}

function __make_footer_art(phase: number): string {

  const __lines: string[] = []
  for (let y = 0; y < __footer_height; y++) {
    let __line = ''
    for (let x = 0; x < __footer_width; x++) {
      const __weight = __footer_cell(x, y)
      const __noise  = __hash(x, y, phase + 41)
      if (__weight === 3) {
        __line += __glyphs[5 + (__noise % 2)]
      } else if (__weight === 2) {
        __line += __glyphs[3 + (__noise % 4)]
      } else if (__weight === 1 && __noise % 3 !== 0) {
        __line += __glyphs[1 + (__noise % 4)]
      } else if (__weight === 0 && __noise % 241 === 0) {
        __line += '·'
      } else {
        __line += ' '
      }
    }
    __lines.push(__line)
  }
  return __lines.join('\n')

}

function BrandMark() {

  return (
    <span className={styles.brand_mark} aria-hidden="true">
      <span />
      <span />
      <span />
      <span />
    </span>
  )

}

function MenuGlyph({ close = false }: { close?: boolean }) {

  return (
    <span className={`${styles.menu_glyph} ${close ? styles.menu_glyph_close : ''}`} aria-hidden="true">
      <span />
      <span />
    </span>
  )

}

function AsciiArt({ children, class_name }: { children: string, class_name: string }) {

  return <pre className={class_name} aria-hidden="true">{children}</pre>

}

/**
 * @description render the interactive Stackgrid-inspired Lua Aegis maintenance page.
 * @param {maintenance_page_props} props
 * @returns {React.ReactNode}
 */
export function MaintenancePage({ font_class_name }: maintenance_page_props) {

  const [__phase, __set_phase]         = useState(0)
  const [__menu_open, __set_menu_open] = useState(false)
  const __open_button                  = useRef<HTMLButtonElement>(null)
  const __close_button                 = useRef<HTMLButtonElement>(null)
  const __signal                       = useMemo(() => __make_signal(__phase), [__phase])
  const __footer_art                   = useMemo(() => __make_footer_art(__phase), [__phase])

  useEffect(() => {
    const __media = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (__media.matches) return
    const __timer = window.setInterval(() => __set_phase(value => value + 1), 150)
    return () => window.clearInterval(__timer)
  }, [])

  useEffect(() => {
    if (!__menu_open) return
    const __previous_overflow = document.body.style.overflow
    const __focus_timer       = window.setTimeout(() => __close_button.current?.focus(), 40)
    document.body.style.overflow = 'hidden'

    const __close_on_escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      __set_menu_open(false)
      window.setTimeout(() => __open_button.current?.focus(), 0)
    }
    window.addEventListener('keydown', __close_on_escape)
    return () => {
      window.clearTimeout(__focus_timer)
      document.body.style.overflow = __previous_overflow
      window.removeEventListener('keydown', __close_on_escape)
    }
  }, [__menu_open])

  return (
    <div className={`${styles.page} ${font_class_name}`}>
      <div className={styles.shell}>
        <header className={styles.header} aria-hidden={__menu_open} inert={__menu_open}>
          <nav className={styles.desktop_nav} aria-label="Primary">
            <Link href="/">[Product]</Link>
            <Link href="/pricing">[Pricing]</Link>
            <BrandMark />
            <Link href="/docs">[Docs]</Link>
            <Link href="/system/health">[Status]</Link>
          </nav>

          <div className={styles.mobile_header}>
            <BrandMark />
            <button
              ref={__open_button}
              className={styles.menu_button}
              type="button"
              aria-label="Open navigation"
              aria-controls="maintenance-menu"
              aria-expanded={__menu_open}
              onClick={() => __set_menu_open(true)}
            >
              <span className={styles.menu_button_face}><MenuGlyph /></span>
            </button>
          </div>
        </header>

        <main className={styles.hero} aria-labelledby="maintenance-title" aria-hidden={__menu_open} inert={__menu_open}>
          <div className={styles.signal_frame}>
            <AsciiArt class_name={styles.signal_art}>{__signal}</AsciiArt>
            <span className={styles.screen_reader_only}>Service unavailable: 503</span>
          </div>
          <h1 id="maintenance-title" className={styles.hero_title}>Under Maintenance</h1>
          <p className={styles.hero_body}>
            Lua Aegis is temporarily unavailable while we work on the system.
          </p>
          <span className={styles.status_pill}>Check back</span>
        </main>

        <footer className={styles.footer} aria-hidden={__menu_open} inert={__menu_open}>
          <div className={styles.footer_identity}>
            <div className={styles.wordmark}>
              <BrandMark />
              <span>Lua Aegis</span>
            </div>
            <p>Script protection and access management for Roblox developers.</p>
            <p className={styles.copyright}>© 2026 Lua Aegis. All rights reserved.</p>
          </div>

          <div className={styles.footer_visual}>
            <AsciiArt class_name={styles.footer_art}>{__footer_art}</AsciiArt>
          </div>

          <div className={styles.footer_links}>
            <div>
              <p>Pages</p>
              <Link href="/">Home</Link>
              <Link href="/">Product</Link>
              <Link href="/pricing">Pricing</Link>
              <Link href="/docs">Docs</Link>
            </div>
            <div>
              <p>Support</p>
              <Link href="/contact">Contact</Link>
              <Link href="/privacy-policy">Privacy</Link>
              <Link href="/terms">Terms</Link>
              <Link href="/terms#acceptable-use">Acceptable Use</Link>
            </div>
          </div>
        </footer>

        <div
          id="maintenance-menu"
          className={`${styles.mobile_menu} ${__menu_open ? styles.mobile_menu_open : ''}`}
          aria-hidden={!__menu_open}
          aria-label="Navigation"
          aria-modal="true"
          role="dialog"
        >
          <div className={styles.mobile_header}>
            <BrandMark />
            <button
              ref={__close_button}
              className={styles.menu_button}
              type="button"
              aria-label="Close navigation"
              onClick={() => {
                __set_menu_open(false)
                window.setTimeout(() => __open_button.current?.focus(), 0)
              }}
            >
              <span className={styles.menu_button_face}><MenuGlyph close /></span>
            </button>
          </div>
          <div className={styles.mobile_menu_content}>
            <div>
              <p>Pages</p>
              <Link href="/">Home</Link>
              <Link href="/">Product</Link>
              <Link href="/pricing">Pricing</Link>
              <Link href="/docs">Docs</Link>
              <Link href="/system/health">Status</Link>
            </div>
            <div>
              <p>Support</p>
              <Link href="/contact">Contact</Link>
              <Link href="/privacy-policy">Privacy</Link>
              <Link href="/terms">Terms</Link>
              <Link href="/terms#acceptable-use">Acceptable Use</Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  )

}
