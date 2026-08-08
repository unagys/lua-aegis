import assert                          from 'node:assert/strict'
import test                            from 'node:test'
import { reward_velocity_floor }       from '@core/security/reward_velocity'

test('velocity floor only blocks impossible checkpoint speed', () => {
  assert.equal(reward_velocity_floor(1, '25'), 5)
  assert.equal(reward_velocity_floor(3, '25'), 15)
})

test('velocity floor can be lowered or disabled', () => {
  assert.equal(reward_velocity_floor(2, '3'), 6)
  assert.equal(reward_velocity_floor(2, '0'), 0)
  assert.equal(reward_velocity_floor(2, '-5'), 0)
})

test('verified checkpoints and invalid counts never add to the floor', () => {
  assert.equal(reward_velocity_floor(0, '25'), 0)
  assert.equal(reward_velocity_floor(-2, '25'), 0)
})

test('invalid configuration uses the conservative default', () => {
  assert.equal(reward_velocity_floor(2, undefined), 10)
  assert.equal(reward_velocity_floor(2, 'nope'), 10)
})
