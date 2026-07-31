'use client'

// - /scripts/[script_uuid]/analytics — the script analytics route, nested under the script it belongs - \\
// - to. thin: the container owns every fetch and all rendering, this only lifts the uuid out of the    - \\
// - path.                                                                                             - \\
import { useParams }                  from 'next/navigation'
import { ScriptAnalyticsContainer }   from './_container'

/**
 * @description script analytics for one script, addressed by its uuid path segment.
 * @returns {JSX.Element}
 */
export default function ScriptAnalyticsByIdPage() {

  const params = useParams<{ script_uuid: string }>()
  const uuid   = typeof params?.script_uuid === 'string' ? params.script_uuid : ''

  return <ScriptAnalyticsContainer script_uuid={uuid} />

}
