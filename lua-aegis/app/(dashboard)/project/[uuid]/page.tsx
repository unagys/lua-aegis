// - bare /project/[uuid] has no content of its own — bounce to the default section so the - \\
// - URL always reflects which tab is shown.                                                 - \\
import { redirect } from 'next/navigation'

export default async function ProjectIndexPage({ params }: { params: Promise<{ uuid: string }> }) {
  const { uuid } = await params
  redirect(`/project/${uuid}/project_config`)
}
