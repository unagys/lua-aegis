'use client'

// - editable Luau code field for the per-panel loader override. a transparent <textarea> sits on top  - \\
// - of a Shiki-highlighted layer (same font metrics), so the user types plain text while live Luau     - \\
// - colors render underneath. Geist Mono via the .font-geist-mono utility. dark surface matches the    - \\
// - docs code blocks. lazy-loaded by the Manage page (next/dynamic, ssr:false) to keep Shiki off other - \\
// - routes.                                                                                            - \\

import { useState, useEffect, useRef, useCallback } from 'react'
import type { Highlighter }                         from 'shiki'
import { CopyButton }                               from '@/components/docs/copy_button'

// - Shiki highlighter is a singleton across every editor instance + survives remounts. created lazily   - \\
// - on first mount; only the luau grammar + one theme are pulled in.                                    - \\
let __hl_promise: Promise<Highlighter> | null = null

function __get_highlighter(): Promise<Highlighter> {

  if (!__hl_promise) {
    __hl_promise = import('shiki').then(({ createHighlighter }) =>
      createHighlighter({ themes: ['github-dark-default'], langs: ['luau'] }),
    )
  }

  return __hl_promise

}

// - above this size we skip live highlighting and show plain text — keeps very large pastes responsive. - \\
const __highlight_cap = 60_000

const __theme = 'github-dark-default'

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
 *   wrapper stripped so it nests cleanly under our own pre). falls back to escaped plain text when the
 *   highlighter isn't ready yet or the input is too large.
 * @param {Highlighter | null} hl
 * @param {string} code
 * @returns {string}
 */
function __render_html(hl: Highlighter | null, code: string): string {

  if (!hl || code.length === 0 || code.length > __highlight_cap) {
    return `<code>${__escape_html(code)}</code>`
  }

  const html = hl.codeToHtml(code, { lang: 'luau', theme: __theme })
  return html.replace(/^<pre[^>]*>/, '').replace(/<\/pre>$/, '')

}

interface LoaderScriptEditorProps {
  value      : string
  onChange   : (value: string) => void
  placeholder?: string
}

/**
 * @description editable Luau loader editor with live syntax colors. controlled component — `value` /
 *   `onChange` mirror a textarea. highlighting is debounced so typing stays smooth.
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
  const __metrics = 'font-geist-mono text-[12px] leading-[1.6] px-3.5 py-3 whitespace-pre-wrap break-words'

  return (
    <div className="overflow-hidden rounded-lg border border-foreground/10 bg-[oklch(0.18_0_0)]">

      {/* header — luau chip + copy */}
      <div className="flex h-9 items-center justify-between border-b border-foreground/10 pl-3.5 pr-2">
        <div className="flex items-center gap-2 text-zinc-400">
          <span className="h-2 w-2 rounded-full bg-[#00a2ff]" />
          <span className="font-geist-mono text-[12px] tracking-tight">luau</span>
        </div>
        <CopyButton text={value} variant="dark" />
      </div>

      {/* edit area — pre (colors) behind, transparent textarea on top */}
      <div className="relative">
        <pre
          aria-hidden ="true"
          className   ={`absolute inset-0 m-0 overflow-hidden pointer-events-none text-zinc-200 [&_code]:bg-transparent ${__metrics}`}
          style       ={{ tabSize: 2 }}
          {...(value
            ? { dangerouslySetInnerHTML: { __html: html } }
            : { children: <span className="text-zinc-600">{placeholder ?? ''}</span> })}
        />
        <textarea
          ref         ={ta_ref}
          value       ={value}
          onChange    ={on_input}
          spellCheck  ={false}
          autoCorrect ="off"
          autoCapitalize="off"
          aria-label  ="Loader script"
          className   ={`relative block w-full min-h-[7rem] resize-none bg-transparent text-transparent caret-zinc-200 outline-none overflow-hidden selection:bg-sky-400/25 ${__metrics}`}
          style       ={{ tabSize: 2 }}
        />
      </div>

    </div>
  )

}
