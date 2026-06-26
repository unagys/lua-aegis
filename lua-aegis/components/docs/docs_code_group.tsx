// - server-side <CodeGroup>: tokenises each tab's source with Shiki at build time, then hands the - \\
// - pre-rendered bodies to the client switcher (which owns tab state).                            - \\
// - Author syntax in MDX:                                                                          - \\
// -   <CodeGroup tabs={[                                                                            - \\
// -     { title: '200 OK', lang: 'json', code: `{...}` },                                            - \\
// -     { title: '401',    lang: 'json', code: `{...}` },                                            - \\
// -   ]} />                                                                                          - \\
import { codeToTokens,
         type BundledLanguage,
         type ThemedToken }    from 'shiki'
import { CodeGroupSwitcher,
         type tab_data }       from './docs_code_group_client'

interface tab_def {
  title : string
  lang ?: BundledLanguage
  code  : string
}

interface props {
  tabs : tab_def[]
}

export async function CodeGroup({ tabs }: props) {
  'use cache'

  // - shiki tokenises deterministically per (code, theme). caching keeps the build's static  - \\
  // - prerender from tripping on Date.now() inside shiki's engine (Cache Components).         - \\
  const items: tab_data[] = await Promise.all(
    tabs.map(async ({ title, lang = 'ts', code }) => {

      const { tokens } = await codeToTokens(code, {
        lang,
        theme: 'github-dark-default',
      })

      return {
        title,
        lang,
        code,
        body: (
          <pre className="docs-code-pre overflow-x-auto px-4 py-3.5 font-mono text-[12.75px] leading-[1.65] text-zinc-200">
            <code className="bg-transparent! p-0!">
              {tokens.map((line: ThemedToken[], i: number) => (
                <span key={i} className="block bg-transparent!">
                  {line.length === 0 ? ' ' : line.map((tok, j) => (
                    <span key={j} className="bg-transparent!" style={{ color: tok.color }}>{tok.content}</span>
                  ))}
                </span>
              ))}
            </code>
          </pre>
        ),
      }
    }),
  )

  return <CodeGroupSwitcher tabs={items} />
}
