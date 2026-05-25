'use client'

// - shared inline error block for Lua syntax failures during script upload / update. consumes the - \\
// - `details` payload from the v3 422 SCRIPT_SYNTAX response (see err_response in                  - \\
// - models/idx/response.models.ts). renders a danger-tinted card with the validator message, the   - \\
// - position chip (Line N, Col M), and the ±2-line context window pre-formatted by                  - \\
// - core/loader/validate_wrapped.ts (`   N| ` gutter prefix included).                               - \\
import { DangerTriangle, CloseSquare } from '@solar-icons/react'

interface props {
  message      : string
  source_line ?: number
  column      ?: number
  /** - ±2-line context window from validate_wrapped, already line-numbered. omit to skip the code block. - */
  context     ?: string
  /** - optional dismiss handler; when present a close button shows in the header. - */
  on_dismiss  ?: () => void
}

/**
 * @description inline syntax-error block shown inside a script upload/update modal when the server
 *   rejects the file with HTTP 422 / code SCRIPT_SYNTAX. takes the place of a toast so the rich
 *   diagnostics (line, column, code context) actually reach the user.
 * @param   {props} p
 * @returns {JSX.Element}
 */
export function ScriptSyntaxError({ message, source_line, column, context, on_dismiss }: props) {

  const has_position = typeof source_line === 'number' && source_line > 0

  return (
    <div className="rounded-xl border border-danger/30 bg-danger/6 p-3 flex flex-col gap-2">

      <div className="flex items-start gap-2.5">
        <DangerTriangle size={14} color="currentColor" weight="Bold" className="shrink-0 mt-0.5 text-danger" />
        <p className="flex-1 text-[13px] font-medium text-foreground/85 leading-snug">
          {message}
        </p>
        {has_position && (
          <span className="shrink-0 text-[11px] text-foreground/40 whitespace-nowrap mt-0.5">
            Line {source_line}{typeof column === 'number' && column > 0 ? `, col ${column}` : ''}
          </span>
        )}
        {on_dismiss && (
          <button
            type      ="button"
            onClick   ={on_dismiss}
            aria-label="Dismiss"
            className ="shrink-0 -mt-0.5 -mr-1 w-6 h-6 rounded-md flex items-center justify-center text-foreground/30 hover:text-foreground/60 hover:bg-foreground/5 transition-colors"
          >
            <CloseSquare size={13} color="currentColor" weight="Linear" />
          </button>
        )}
      </div>

      {context && context.length > 0 && (
        <pre className="rounded-lg bg-foreground/6 border border-foreground/10 px-3 py-2 text-[12px] leading-relaxed font-mono text-foreground/70 overflow-x-auto whitespace-pre">
          {context}
        </pre>
      )}

    </div>
  )
}
