'use client'

// - editable Luau code field for the per-panel loader override. styled to match the surrounding HeroUI - \\
// - text inputs (same translucent surface + border + focus ring) — the ONLY difference from a plain    - \\
// - textarea is the Geist Mono font + live Luau syntax colors. a transparent <textarea> sits on top of - \\
// - a Shiki-highlighted layer with identical metrics so typing stays in sync. dual-theme (light + dark) - \\
// - colors are keyed off the <html> theme class via CSS variables (see loader-editor.style.css). lazy- - \\
// - loaded by the Manage page (next/dynamic, ssr:false) to keep Shiki off other routes.                - \\

import { useState, useEffect, useRef, useCallback } from 'react'
import type { Highlighter }                         from 'shiki'

// - Shiki highlighter is a singleton across every editor instance + survives remounts. created lazily   - \\
// - on first mount; only the luau grammar + the two github themes are pulled in.                        - \\
let __hl_promise: Promise<Highlighter> | null = null

function __get_highlighter(): Promise<Highlighter> {

  if (!__hl_promise) {
    __hl_promise = import('shiki').then(({ createHighlighter }) =>
      createHighlighter({ themes: ['github-dark-default', 'github-light-default'], langs: ['luau'] }),
    )
  }

  return __hl_promise

}

// - above this size we skip live highlighting and show plain text — keeps very large pastes responsive. - \\
const __highlight_cap = 60_000

/**
 * @description escape a raw string into HTML so the un-highlighted fallback can't inject markup.
 * @param {string} s
 * @returns {string}
 */
function __escape_html(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * @description render Luau source to an inner-HTML string (the `<code>` body, Shiki's outer `<pre>`
 *   wrapper stripped so it nests cleanly under our own pre). dual-theme: tokens carry --shiki-light /
 *   --shiki-dark vars, resolved to a color by loader-editor.style.css. falls back to escaped plain text
 *   when the highlighter isn't ready yet, the input is empty, or it's too large.
 * @param {Highlighter | null} hl
 * @param {string} code
 * @returns {string}
 */
function __render_html(hl: Highlighter | null, code: string): string {

  if (!hl || code.length === 0 || code.length > __highlight_cap) {
    return `<code>${__escape_html(code)}</code>`
  }

  const html = hl.codeToHtml(code, {
    lang        : 'luau',
    themes      : { light: 'github-light-default', dark: 'github-dark-default' },
    defaultColor: false,
  })
  return html.replace(/^<pre[^>]*>/, '').replace(/<\/pre>$/, '')

}

interface LoaderScriptEditorProps {
  value      : string
  onChange   : (value: string) => void
  placeholder?: string
}

/**
 * @description editable Luau loader editor with live syntax colors, skinned like the adjacent text
 *   inputs. controlled component — `value` / `onChange` mirror a textarea. highlighting is debounced so
 *   typing stays smooth.
 * @param {LoaderScriptEditorProps} props
 * @returns {JSX.Element}
 */
export function LoaderScriptEditor({ value, onChange, placeholder }: LoaderScriptEditorProps) {

  const ta_ref         = useRef<HTMLTextAreaElement | null>(null)
  const hl_ref         = useRef<Highlighter | null>(null)
  const [html, set_html] = useState<string>(() => __render_html(null, value))

  // - load the highlighter once, then paint the current value with real colors. - \\
  useEffect(() => {

    let active = true
    __get_highlighter()
      .then((hl) => {
        if (!active) return
        hl_ref.current = hl
        set_html(__render_html(hl, value))
      })
      .catch(() => { /* highlighter unavailable → stay on the escaped plain-text fallback. */ })

    return () => { active = false }

  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // - re-highlight on edit, debounced. textarea updates instantly; the color layer catches up. - \\
  useEffect(() => {

    if (!hl_ref.current) {
      set_html(__render_html(null, value))
      return
    }
    const t = setTimeout(() => set_html(__render_html(hl_ref.current, value)), 120)
    return () => clearTimeout(t)

  }, [value])

  // - auto-grow so the whole script is visible without an inner scrollbar (which would desync wrap). - \\
  useEffect(() => {

    const ta = ta_ref.current
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = `${ta.scrollHeight}px`

  }, [value])

  const on_input = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    onChange(e.target.value)
  }, [onChange])

  // - shared metrics: textarea + highlight layer MUST match exactly or the colors drift off the text. - \\
  const __metrics = 'font-geist-mono text-[12px] leading-[1.6] px-3 py-2 whitespace-pre-wrap break-words'

  return (
    <div className="relative w-full overflow-hidden rounded-lg border border-foreground/10 bg-foreground/[0.06] transition-colors focus-within:border-foreground/25">

      {/* color layer behind, transparent textarea on top */}
      <pre
        aria-hidden ="true"
        className   ={`loader-editor-hl absolute inset-0 m-0 overflow-hidden pointer-events-none text-foreground/90 [&_code]:bg-transparent ${__metrics}`}
        style       ={{ tabSize: 2 }}
        {...(value
          ? { dangerouslySetInnerHTML: { __html: html } }
          : { children: <span className="text-foreground/30">{placeholder ?? ''}</span> })}
      />
      <textarea
        ref         ={ta_ref}
        value       ={value}
        onChange    ={on_input}
        spellCheck  ={false}
        autoCorrect ="off"
        autoCapitalize="off"
        aria-label  ="Loader script"
        className   ={`relative block w-full min-h-[7rem] resize-none bg-transparent text-transparent caret-foreground outline-none overflow-hidden selection:bg-sky-400/25 ${__metrics}`}
        style       ={{ tabSize: 2 }}
      />

    </div>
  )

}
