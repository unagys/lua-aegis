// - minimal ambient declaration for luaparse (no @types package). we only use parse() to validate. - \\
declare module 'luaparse' {
  export function parse(input: string, options?: Record<string, unknown>): unknown
  const _default: { parse: typeof parse }
  export default _default
}
