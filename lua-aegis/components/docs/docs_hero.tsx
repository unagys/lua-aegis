// - shared docs hero. theme-aware via HeroUI tokens (foreground / muted). server component. - \\

interface base_props {
  eyebrow?: string
  title    : string
  subtitle?: string
  variant ?: 'landing' | 'section'
}

export function DocsHero({ eyebrow, title, subtitle, variant = 'section' }: base_props) {

  if (variant === 'landing') {
    return (
      <section className="pb-10 pt-2">
        {eyebrow && (
          <p className="docs-hero-meta mb-3 text-[12.5px] font-medium tracking-tight text-accent">
            {eyebrow}
          </p>
        )}
        <h1 className="docs-hero-title text-[44px] sm:text-[56px] lg:text-[64px] leading-[1.05] tracking-[-0.035em] font-semibold text-foreground">
          {title}
        </h1>
        {subtitle && (
          <p className="docs-hero-meta mt-5 max-w-2xl text-[17px] leading-[1.55] text-foreground/70">
            {subtitle}
          </p>
        )}
      </section>
    )
  }

  return (
    <header className="space-y-3 pb-8 docs-hero-meta">
      {eyebrow && (
        <p className="text-[12.5px] font-medium tracking-tight text-accent">
          {eyebrow}
        </p>
      )}
      <h1 className="text-[36px] sm:text-[40px] leading-[1.1] tracking-[-0.03em] font-semibold text-foreground">
        {title}
      </h1>
      {subtitle && (
        <p className="max-w-2xl text-[16px] leading-[1.6] text-foreground/70">{subtitle}</p>
      )}
    </header>
  )
}
