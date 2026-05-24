// - global MDX → React component map. Next.js looks for this file in the project root and applies it - \\
// - to every .mdx file. Markdown elements get routed to the docs design system so authors write       - \\
// - plain Markdown and the design takes care of itself.                                                - \\
import type { MDXComponents } from 'mdx/types'
import Link                   from 'next/link'
import { Card }               from '@hui-component/card'
import { DocsCode }           from '@/components/docs/docs_code'

// - figure out a clean shiki language id from the MDX code-fence info string ("```ts", "```lua", …) - \\
function __lang_from_class(className?: string): string {
  if (!className) return 'text'
  const m = className.match(/language-([\w+-]+)/)
  return m ? m[1] : 'text'
}

export function useMDXComponents(components: MDXComponents): MDXComponents {
  return {
    h1: (props) => <h1 className="text-[36px] sm:text-[40px] leading-[1.1] tracking-[-0.03em] font-semibold text-foreground mt-2 mb-6" {...props} />,
    h2: (props) => <h2 className="text-[24px] tracking-[-0.025em] font-semibold text-foreground mt-12 mb-3 pt-8 border-t border-separator first:border-t-0 first:pt-0 first:mt-0" {...props} />,
    h3: (props) => <h3 className="text-[17px] font-semibold text-foreground tracking-[-0.01em] mt-8 mb-2" {...props} />,

    p:  (props) => <p  className="text-[15px] leading-[1.7] text-foreground/80 my-4" {...props} />,

    strong: (props) => <strong className="font-semibold text-foreground" {...props} />,

    ul: (props) => <ul className="list-disc pl-5 space-y-2 text-[15px] text-foreground/80 my-4 marker:text-muted" {...props} />,
    ol: (props) => <ol className="list-decimal pl-5 space-y-2 text-[15px] text-foreground/80 my-4 marker:text-muted" {...props} />,
    li: (props) => <li className="leading-[1.65]" {...props} />,

    blockquote: (props) => (
      <blockquote className="my-5 border-l-2 border-l-accent bg-default/50 px-4 py-3.5 text-[13.5px] leading-[1.7] text-foreground/80 rounded-r-md" {...props} />
    ),

    // - inline code chip + fenced code blocks. fenced go through Shiki via DocsCode; inline get the - \\
    // - default theme'd chip.                                                                       - \\
    code: ({ className, children, ...rest }) => {
      if (className && className.startsWith('language-')) {
        const lang = __lang_from_class(className as string)
        return (
          <DocsCode lang={lang as never} code={String(children).replace(/\n$/, '')} />
        )
      }
      return (
        <code className="rounded bg-default px-[5px] py-[2px] text-[12.5px] font-mono text-foreground" {...rest}>
          {children}
        </code>
      )
    },

    // - <pre> wrapper is swallowed by our DocsCode component; render children straight through. - \\
    pre: ({ children }) => <>{children}</>,

    // - links use Next Link when internal, plain anchor when external. - \\
    a: ({ href = '', children, ...rest }) => {
      const is_internal = href.startsWith('/') || href.startsWith('#')
      const className = 'text-accent underline underline-offset-[3px] decoration-accent/35 hover:decoration-accent transition-colors'
      if (is_internal) return <Link href={href} className={className} {...rest}>{children}</Link>
      return <a href={href} target="_blank" rel="noopener noreferrer" className={className} {...rest}>{children}</a>
    },

    hr: () => <hr className="my-10 border-0 border-t border-separator" />,

    Card,

    ...components,
  }
}
