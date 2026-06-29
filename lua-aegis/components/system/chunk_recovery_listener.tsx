'use client'

import { useEffect }                    from 'react'
import { install_chunk_recovery_listener } from '@/lib/chunk_recovery'

/**
 * @description Headless mount that installs the global unhandledrejection listener for chunk
 *   failures escaping the error boundaries (rejected dynamic import() / stale <Link> prefetch).
 *   Drop one instance at the top of the root layout.
 * @returns {null} renders nothing
 */
export function ChunkRecoveryListener(): null {

  useEffect(() => install_chunk_recovery_listener(), [])

  return null

}
