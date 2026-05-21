'use client'

import { DevFlowCanvas } from '../_shared/canvas'
import { MERGED_NODES, MERGED_EDGES } from './merged-flow'

// - /development/all - the unified mega-canvas. every subsystem flow (system overview + whitelist +  - \\
// - bot + defense + data model + deployment + roadmap) merged into one React Flow, stacked vertically - \\
// - with section header nodes between zones. No cards, no main frame, no hero text — just the canvas. - \\
// -                                                                                                    - \\
// - Use the built-in Controls (bottom-right) for zoom/fit. Pan with click+drag. Section headers are    - \\
// - special block nodes labelled with each subsystem's title so you can navigate visually.              - \\

export default function AllFlowsPage() {

  return (
    <div className="fixed inset-0 bg-[#0a0a0c]">
      <DevFlowCanvas nodes={MERGED_NODES} edges={MERGED_EDGES} fullscreen />
    </div>
  )

}
