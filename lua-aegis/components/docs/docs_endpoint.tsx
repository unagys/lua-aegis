// - HTTP endpoint card — HeroUI Card + Chip for the method badge. theme-aware automatically. - \\
import { Card } from '@hui-component/card'
import { Chip } from '@hui-component/chip'

type method = 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT' | 'OPTIONS'

const __chip_color: Record<method, 'accent' | 'success' | 'warning' | 'danger' | 'default'> = {
  GET    : 'accent',
  POST   : 'success',
  PATCH  : 'warning',
  DELETE : 'danger',
  PUT    : 'success',
  OPTIONS: 'default',
}

export function DocsEndpoint({
  method,
  path,
  summary,
  auth,
}: {
  method  : method
  path    : string
  summary?: string
  /** - short auth hint shown to the right; e.g. "Bearer", "Session", "Public", "Bearer · Max plan" - */
  auth   ?: string
}) {
  return (
    <Card className="my-4">
      <div className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <Chip color={__chip_color[method]} variant="soft" size="sm">
            <span className="font-bold tracking-wide text-[10.5px]">{method}</span>
          </Chip>
          <code className="break-all text-[13px] font-mono text-foreground">
            {path}
          </code>
          {auth && (
            <span className="ml-auto text-[11.5px] text-muted">
              {auth}
            </span>
          )}
        </div>
        {summary && (
          <p className="mt-2 text-[13.5px] leading-relaxed text-foreground/70">
            {summary}
          </p>
        )}
      </div>
    </Card>
  )
}
