// - leveled console logger. always emits (even in production) so warnings + errors stay visible —    - \\
// - replaces the old `console.log = () => {}` prod-silence hack. format: `<iso> [ - LABEL - ] msg`.   - \\

type log_level = 'info' | 'warn' | 'error'

/**
 * @description write one log line at the given level
 * @param {log_level} level
 * @param {string} label
 * @param {string} message
 * @param {unknown} [extra]
 * @returns {void}
 */
function __emit(level: log_level, label: string, message: string, extra?: unknown): void {

  const line = `${new Date().toISOString()} [ - ${label} - ] ${message}`
  const sink = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log
  if (extra === undefined) sink(line)
  else                     sink(line, extra)

}

export const logger = {
  /**
   * @description info-level log
   * @param {string} label
   * @param {string} message
   * @param {unknown} [extra]
   * @returns {void}
   */
  info : (label: string, message: string, extra?: unknown): void => __emit('info', label, message, extra),

  /**
   * @description warn-level log
   * @param {string} label
   * @param {string} message
   * @param {unknown} [extra]
   * @returns {void}
   */
  warn : (label: string, message: string, extra?: unknown): void => __emit('warn', label, message, extra),

  /**
   * @description error-level log
   * @param {string} label
   * @param {string} message
   * @param {unknown} [extra]
   * @returns {void}
   */
  error: (label: string, message: string, extra?: unknown): void => __emit('error', label, message, extra),
}
