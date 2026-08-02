import assert                    from 'node:assert/strict'
import test                      from 'node:test'
import { readFileSync }          from 'node:fs'
import { resolve }               from 'node:path'

const __source = readFileSync(
  resolve(process.cwd(), 'core/loader/loader.template.lua'),
  'utf8',
)

test('loader WebSocket recovery rejects stale callbacks and closes silent sockets', () => {

  const __message_guard = __source.indexOf('if __my_gen ~= __ws_generation then return end')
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
