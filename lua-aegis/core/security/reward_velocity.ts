const __default_floor_per_checkpoint_s = 5
const __max_floor_per_checkpoint_s     = 5

/**
 * @description calculate the capture-replay velocity floor. the configured value may lower or
 *   disable the floor, but cannot raise it above the conservative impossible-speed threshold.
 * @param {number} trustonly_checkpoints
 * @param {string | undefined} configured_floor
 * @returns {number}
 */
export function reward_velocity_floor(

  trustonly_checkpoints: number,
  configured_floor     : string | undefined,

): number {

  const __parsed = Number.parseInt(configured_floor ?? '', 10)
  const __floor  = Number.isFinite(__parsed)
    ? Math.max(0, Math.min(__parsed, __max_floor_per_checkpoint_s))
    : __default_floor_per_checkpoint_s
  const __total  = Math.max(0, Math.floor(trustonly_checkpoints))

  return __total * __floor

}
