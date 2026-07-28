// - bare /project/[uuid] has no content of its own — bounce to the default section so the - \\
// - URL always reflects which tab is shown.                                                 - \\
import { redirect } from 'next/navigation'

// TODO: Cache Components adoption. Refactor this route so this opt-out can be removed.
// See: https://nextjs.org/docs/app/guides/migrating-to-cache-components
export const unstable_instant = false;

export default async function ProjectIndexPage({ params }: { params: Promise<{ uuid: string }> }) {
  const { uuid } = await params
  redirect(`/project/${uuid}/project_config`)
}
