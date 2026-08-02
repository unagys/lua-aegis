import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { readFileSync }          from 'node:fs'
import { resolve }               from 'node:path'

const __source = readFileSync(
  resolve(process.cwd(), 'core/loader/loader.template.lua'),
  'utf8',
)

test('loader WebSocket recovery rejects stale callbacks and closes silent sockets', () => {

  const __message_guard = __source.indexOf('if __my_gen ~= __ws_generation or __ws ~= __ws_obj then return end')
  const __frame_update  = __source.indexOf('__ws_last_frame_at = tick()', __message_guard)
  const __watchdog_log  = __source.indexOf('dropping socket for reconnect')
  const __watchdog_close = __source.indexOf('pcall(__close_fn, __ws_obj)', __watchdog_log)

  assert.ok(__message_guard >= 0, 'WebSocket message callbacks must carry a generation guard')
  assert.ok(__frame_update > __message_guard, 'stale callbacks must not refresh current liveness')
  assert.ok(__watchdog_close > __watchdog_log, 'the silence watchdog must close its stale socket')
  assert.match(__source, /__send_fn\(__ws_obj, __pong_frame\)/)

})

test('loader WebSocket retries only reset after a stable liveness window', () => {

  const __supervisor = __source.indexOf('local __attempt = 0')
  const __connect    = __source.indexOf('local __ok = __ws_connect_and_wire()', __supervisor)
  const __stable     = __source.indexOf(
    'if tick() - __connected_at >= __ws_silence_threshold then __attempt = 0 end',
    __connect,
  )
  const __increment  = __source.indexOf('__attempt = __attempt + 1', __stable)

  assert.ok(__supervisor >= 0)
  assert.ok(__connect > __supervisor)
  assert.ok(__stable > __connect, 'a successful TCP accept alone must not reset retry exhaustion')
  assert.ok(__increment > __stable)
  assert.equal(
    __source.slice(__connect, __stable).includes('__attempt = 0'),
    false,
    'short-lived accepted sockets must still consume the retry budget',
  )

})

test('loader WebSocket ownership starts only after an authenticated frame', () => {

  const __connect       = __source.indexOf('local function __ws_connect_and_wire()')
  const __wire_message  = __source.indexOf("lua_aegis.dev.log('ws', 'OnMessage signal wired')", __connect)
  const __authenticated = __source.indexOf('local __frame_authenticated =', __wire_message)
  const __activate      = __source.indexOf('__ws_active = true', __authenticated)
  const __return        = __source.indexOf('return true', __wire_message)

  assert.ok(__connect >= 0)
  assert.ok(__wire_message > __connect)
  assert.ok(__authenticated > __wire_message)
  assert.ok(__activate > __authenticated)
  assert.ok(__return > __activate)
  assert.equal(
    __source.slice(__connect, __wire_message).includes('__ws_active = true'),
    false,
    'a returned socket object must not suppress HTTP before an authenticated frame arrives',
  )

})

test('loader returns to WebSocket probing after a bounded HTTP-only cooldown', () => {

  const __exhausted = __source.indexOf('WS reconnect exhausted')
  const __cooldown  = __source.indexOf('__ws_reprobe_cooldown_s', __exhausted)
  const __reset     = __source.indexOf('__attempt = 0', __cooldown)
  const __loop_end  = __source.indexOf('end\n            end))', __reset)

  assert.ok(__exhausted >= 0)
  assert.ok(__cooldown > __exhausted)
  assert.ok(__reset > __cooldown)
  assert.ok(__loop_end > __reset)
  assert.equal(__source.includes('staying on HTTP heartbeat'), false)

})

test('loader transport failures retain authorization until the authenticated lease expires', () => {

  const __transport = __source.indexOf("elseif heartbeat_response == nil then")
  const __lease     = __source.indexOf('__lease_expired()', __transport)
  const __kick      = __source.indexOf("__sealed_kick_by_key('client_error')", __lease)
  const __success   = __source.indexOf("lua_aegis.dev.log('heartbeat', 'authenticated lease renewed')", __kick)

  assert.ok(__transport >= 0)
  assert.ok(__lease > __transport)
  assert.ok(__kick > __lease)
  assert.ok(__success > __kick)
  assert.match(__source, /heartbeat_response\.__lease_until/)

})

test('rejoin continuation resolves executor aliases in compatibility order', () => {

  const __macro  = __source.indexOf('__m.LGS_ExecOnRejoin =')
  const __legacy = __source.indexOf('local __qot = queue_on_teleport', __macro)
  const __unc    = __source.indexOf('__qot = queueonteleport', __legacy)
  const __syn    = __source.indexOf('__qot = syn.queue_on_teleport', __unc)

  assert.ok(__macro >= 0)
  assert.ok(__legacy > __macro)
  assert.ok(__unc > __legacy)
  assert.ok(__syn > __unc)

})
