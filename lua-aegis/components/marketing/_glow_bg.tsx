// - decorative ambient glow layered behind the hero. emerald top + violet bottom radial blobs   - \\
// - painted via the .marketing-hero-glow utility (see globals.css). component is positioned       - \\
// - absolute, so the parent must be `relative` and the glow sits z-0 below all real content.       - \\

/**
 * @description ambient hero background glow
 * @param {{ className?: string }} props
 * @returns {JSX.Element}
 */
export function MarketingGlowBg({ className = '' }: { className?: string }) {

  return (
    <div className={`marketing-hero-glow ${className}`} aria-hidden="true" />
  )

}
