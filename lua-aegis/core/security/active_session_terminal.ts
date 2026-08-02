import type { WebSocket }                      from 'ws'
import * as audit                              from '@core/logger/audit'
import * as outbound                           from '@core/database/dal/outbound_messages'
import * as sessions_dal                       from '@core/database/dal/sessions'
import * as ws_registry                        from '@core/realtime/ws_registry'
import type { active_session_policy_result }   from '@core/security/active_session_policy'
import type { active_session_target_snapshot } from '@core/database/dal/sessions'

type verified_terminal_policy = Extract<active_session_policy_result, { decision: 'terminal' }>

export interface active_session_terminal_dispatch_input {
  project_id     : string
  policy         : verified_terminal_policy
  targets        : active_session_target_snapshot
  expected_socket?: WebSocket
}

export interface active_session_terminal_dispatch_result {
  exact_count         : number
  targeted_count      : number
  unprocessed_count   : number
  overflow            : boolean
  notified_count      : number
  deferred_count      : number
  expired_count       : number
  stale_count         : number
  enqueue_failures    : number
  token_clear_failures: number
  failures            : number
}

export interface active_session_terminal_dependencies {
  enqueue(input: {
    session_id: string
    project_id: string
    payload   : string
  }): Promise<void>
  notify(
    session_id: string,
    payload: string,
    reason: string,
    expected_socket?: WebSocket,
  ): Promise<{ status: ws_registry.shutdown_notification_status; token_cleared: boolean }>
  expire(session_id: string, project_id: string): Promise<boolean>
  record(result: active_session_terminal_dispatch_result, reason: string): void
}

const __session_id_pattern    = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
// - A full bounded sweep finishes within four acknowledgement windows instead of sixty-three. - \\
const __dispatch_concurrency  = 256

const __dependencies: active_session_terminal_dependencies = {
  enqueue: async input => {

    await outbound.outbound_enqueue(input)

  },
  notify: (session_id, payload, reason, expected_socket) => expected_socket
    ? ws_registry.notify_generation_shutdown(session_id, payload, reason, expected_socket)
    : ws_registry.notify_session_shutdown(session_id, payload, reason),
  expire: sessions_dal.session_force_expire,
  record: (result, reason) => {

    audit.audit_log({
      event   : 'anomaly.detected',
      metadata: {
        result: 'active_session_terminal_dispatch',
        reason,
        ...result,
      },
    })

  },
}

function __validate_input(input: active_session_terminal_dispatch_input): void {

  const { targets } = input
  if (!input.project_id
      || !Number.isSafeInteger(targets.exact_count)
      || targets.exact_count < 0
      || targets.session_ids.length > 1000
      || targets.session_ids.length !== Math.min(targets.exact_count, 1000)
      || targets.overflow !== (targets.exact_count > targets.session_ids.length)
      || (input.expected_socket != null && targets.session_ids.length !== 1)) {
    throw new Error('active-session terminal dispatcher received an invalid target snapshot')
  }

  const seen = new Set<string>()
  for (const session_id of targets.session_ids) {
    if (!__session_id_pattern.test(session_id) || seen.has(session_id)) {
      throw new Error('active-session terminal dispatcher received an invalid session identity')
    }
    seen.add(session_id)
  }

}

async function __dispatch_target(

  input       : active_session_terminal_dispatch_input,
  session_id  : string,
  result      : active_session_terminal_dispatch_result,
  dependencies: active_session_terminal_dependencies,

): Promise<void> {

  // - A generation-bound callback must leave no durable payload for a replacement socket. - \\
  if (!input.expected_socket) {
    try {
      await dependencies.enqueue({
        session_id,
        project_id: input.project_id,
        payload   : input.policy.payload,
      })
    } catch {
      result.enqueue_failures++
      result.failures++
    }
  }

  let notification: Awaited<ReturnType<active_session_terminal_dependencies['notify']>>
  try {
    notification = await dependencies.notify(
      session_id,
      input.policy.payload,
      input.policy.reason,
      input.expected_socket,
    )
  } catch {
    result.deferred_count++
    result.failures++
    return
  }

  if (notification.status === 'stale') {
    result.stale_count++
    return
  }

  if (!notification.token_cleared) {
    result.token_clear_failures++
    result.failures++
  }

  if (notification.status === 'missing') {
    result.deferred_count++
    return
  }

  if (notification.status === 'send_failed') {
    if (input.expected_socket) {
      try {
        await dependencies.enqueue({
          session_id,
          project_id: input.project_id,
          payload   : input.policy.payload,
        })
      } catch {
        result.enqueue_failures++
        result.failures++
      }
    }
    result.deferred_count++
    result.failures++
    return
  }

  result.notified_count++
  try {
    if (await dependencies.expire(session_id, input.project_id)) {
      result.expired_count++
    } else {
      result.failures++
    }
  } catch {
    result.failures++
  }

}

/**
 * @description Applies one verified terminal policy to a bounded exact session snapshot.
 * @param {active_session_terminal_dispatch_input} input Verified policy and project-scoped targets.
 * @param {active_session_terminal_dependencies} dependencies Injectable side effects for isolated tests.
 * @returns {Promise<active_session_terminal_dispatch_result>} Sanitized delivery counts.
 */
export async function dispatch_active_session_terminal(

  input       : active_session_terminal_dispatch_input,
  dependencies: active_session_terminal_dependencies = __dependencies,

): Promise<active_session_terminal_dispatch_result> {

  __validate_input(input)
  const result: active_session_terminal_dispatch_result = {
    exact_count         : input.targets.exact_count,
    targeted_count      : input.targets.session_ids.length,
    unprocessed_count   : input.targets.exact_count - input.targets.session_ids.length,
    overflow            : input.targets.overflow,
    notified_count      : 0,
    deferred_count      : 0,
    expired_count       : 0,
    stale_count         : 0,
    enqueue_failures    : 0,
    token_clear_failures: 0,
    failures            : 0,
  }
  result.failures += result.unprocessed_count

  for (let offset = 0; offset < input.targets.session_ids.length; offset += __dispatch_concurrency) {
    const batch = input.targets.session_ids.slice(offset, offset + __dispatch_concurrency)
    await Promise.all(batch.map(session_id => __dispatch_target(input, session_id, result, dependencies)))
  }

  try {
    dependencies.record(result, input.policy.reason)
  } catch {
    result.failures++
  }
  return result

}
