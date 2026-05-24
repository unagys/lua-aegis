// - global MDX → React component map. Next.js looks for this file in the project root and applies   - \\
// - it to every .mdx page. Markdown elements get routed to the docs design system so authors write   - \\
// - plain Markdown (and a small set of <Hint>/<Steps>/<Card>/<Accordion> blocks) without imports.    - \\
// -                                                                                                   - \\
// - Visual target: docs.luarmor.net (GitBook 'clean' theme), Mintlify component shapes. Tight mt-5    - \\
// - block rhythm, max-w-3xl reading column, no h2 top-border, soft-tinted hint blocks.                - \\
import type { MDXComponents } from 'mdx/types'
import Link                   from 'next/link'
import { DocsCode }           from '@/components/docs/docs_code'
import { CodeGroup }          from '@/components/docs/docs_code_group'
import { DocsHint }           from '@/components/docs/docs_hint'
import { DocsCallout }        from '@/components/docs/docs_callout'
import { DocsEndpoint }       from '@/components/docs/docs_endpoint'
import { DocsImagePlaceholder } from '@/components/docs/docs_image_placeholder'
import { Screenshot }         from '@/components/docs/docs_screenshot'
import { DocsHeading }        from '@/components/docs/docs_heading'
import { Steps,
         Step,
         AccordionGroup,
         Accordion,
         MdxCard,
         CardGroup }          from '@/components/docs/docs_mdx_blocks'
import { DocsMdxArticle }     from '@/components/docs/docs_mdx_article'

// - figure out a clean shiki language id from the MDX code-fence info string ("```ts", "```lua", …). - \\
function __lang_from_class(className?: string): string {

  if (!className) return 'text'
  const m = className.match(/language-([\w+-]+)/)
  return m ? m[1] : 'text'
}

export function useMDXComponents(components: MDXComponents): MDXComponents {

  return {
    // - WRAPPER. wraps every rendered MDX page in DocsMdxArticle: max-w container + spacing. authors - \\
    // - get nice layout without writing <DocsPage> inside each .mdx file.                            - \\
    wrapper: DocsMdxArticle,

    // - HEADINGS — Vercel scale (24/32/40 H1, 20/24 H2, 16/18 H3, 14/16 H4). Each heading goes through - \\
    // - DocsHeading which wraps the tag + adds a hover-revealed `#` permalink. rehype-slug provides    - \\
    // - the id at compile time.                                                                         - \\
    h1: ({ id, children }) => <DocsHeading level={1} id={id as string | undefined}>{children}</DocsHeading>,
    h2: ({ id, children }) => <DocsHeading level={2} id={id as string | undefined}>{children}</DocsHeading>,
    h3: ({ id, children }) => <DocsHeading level={3} id={id as string | undefined}>{children}</DocsHeading>,
    h4: ({ id, children }) => <DocsHeading level={4} id={id as string | undefined}>{children}</DocsHeading>,

    p: (props) => (
      <p className="my-4 text-[14.5px] leading-[1.65] text-foreground/80" {...props} />
    ),

    strong: (props) => <strong className="font-medium text-foreground" {...props} />,
    em    : (props) => <em className="italic text-foreground/90" {...props} />,

    ul: (props) => (
      <ul className="my-4 list-disc pl-6 space-y-1.5 text-[14.5px] leading-[1.65] text-foreground/80 marker:text-muted" {...props} />
    ),
    ol: (props) => (
      <ol className="my-4 list-decimal pl-6 space-y-1.5 text-[14.5px] leading-[1.65] text-foreground/80 marker:text-muted" {...props} />
    ),
    li: (props) => (
      <li className="leading-[1.65] [&>p]:my-1.5" {...props} />
    ),

    blockquote: (props) => (
      <blockquote
        className="my-5 border-l-2 border-l-accent/70 bg-[color-mix(in_oklab,var(--accent)_4%,var(--surface))] rounded-r-md px-4 py-3 text-[13.5px] leading-[1.65] text-foreground/85 [&_p]:my-1.5 [&_p]:text-[13.5px]"
        {...props}
      />
    ),

    code: ({ className, children, ...rest }) => {

      if (className && className.startsWith('language-')) {
        const lang = __lang_from_class(className as string)
        return (
          <DocsCode lang={lang as never} code={String(children).replace(/\n$/, '')} />
        )
      }

      return (
        <code
          className="rounded bg-default px-[5px] py-[2px] text-[12.5px] font-mono text-foreground"
          {...rest}
        >
          {children}
        </code>
      )
    },

    pre: ({ children }) => <>{children}</>,

    a: ({ href = '', children, ...rest }) => {

      const is_internal = href.startsWith('/') || href.startsWith('#')
      const className   = 'text-accent underline underline-offset-[3px] decoration-accent/35 hover:decoration-accent transition-colors'

      if (is_internal) {
        return <Link href={href} className={className} {...rest}>{children}</Link>
      }

      return (
        <a href={href} target="_blank" rel="noopener noreferrer" className={className} {...rest}>
          {children}
        </a>
      )
    },

    hr: () => <hr className="my-10 border-0 border-t border-separator" />,

    // - TABLES (remark-gfm). thin separators, no zebra, header bold + slightly muted. - \\
    table: (props) => (
      <div className="my-6 overflow-x-auto rounded-md border border-separator">
        <table className="w-full border-collapse text-[13.5px]" {...props} />
      </div>
    ),
    thead: (props) => (
      <thead className="bg-default/40 [&_th]:text-foreground" {...props} />
    ),
    tbody: (props) => (
      <tbody className="[&_tr:not(:last-child)]:border-b [&_tr]:border-separator" {...props} />
    ),
    th: (props) => (
      <th className="px-4 py-2.5 text-left align-top text-foreground/90" {...props} />
    ),
    td: (props) => (
      <td className="px-4 py-2.5 align-top text-foreground/80 [&_code]:text-[12px]" {...props} />
    ),

    // - Mintlify-style blocks. authors use these directly inside .mdx with no import needed. - \\
    Hint            : DocsHint,
    Note            : DocsHint,
    Warning         : (props: React.ComponentProps<typeof DocsHint>) => <DocsHint variant="warning" {...props} />,
    Tip             : (props: React.ComponentProps<typeof DocsHint>) => <DocsHint variant="success" {...props} />,
    Info            : (props: React.ComponentProps<typeof DocsHint>) => <DocsHint variant="info"    {...props} />,
    Danger          : (props: React.ComponentProps<typeof DocsHint>) => <DocsHint variant="danger"  {...props} />,
    Steps,
    Step,
    Accordion,
    AccordionGroup,
    Card            : MdxCard,
    CardGroup,
    Endpoint        : DocsEndpoint,
    ImagePlaceholder: DocsImagePlaceholder,
    Screenshot,
    CodeGroup,
    Callout         : DocsCallout,

    ...components,
  }
}
