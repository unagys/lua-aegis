import assert from 'node:assert/strict'
import test from 'node:test'
import * as contract from '@core/auth/a7mc_update_contract'
import * as lease from '@core/crypto/a7mc_update_lease'
import * as protocol from '@core/crypto/a7mc_protocol'

const __id='11111111-1111-4111-8111-111111111111'
const __release='22222222-2222-4222-8222-222222222222'
const __state=['','0','0','','','']
const __hash=Buffer.alloc(32,1).toString('base64url')

function resolve(app=__state,bootstrapper=__state) {

  const value=contract.a7mc_parse_update_body('update_resolve',protocol.a7mc_encode_body([2,'stable','windows','x86_64','1.0.0',app,bootstrapper,__hash]))
  assert.equal(value.op,'update_resolve')
  return value as Extract<contract.a7mc_update_request,{op:'update_resolve'}>

}

test('resolve keeps purpose watermarks separate and prioritizes compatible bootstrapper updates',()=>{

  const app={id:__id,release_id:__release,purpose:'app' as const,sequence:'5',min_bootstrap_semver:'1.0.0'}
  const boot={...app,purpose:'bootstrapper' as const,sequence:'2'}
  assert.equal(contract.a7mc_select_update(resolve(),[app,boot]),boot)
  assert.equal(contract.a7mc_select_update(resolve(),[{...boot,min_bootstrap_semver:'2.0.0'},app]),app)
  assert.equal(contract.a7mc_select_update(resolve(['','0','6','','','']),[app]),null)
  assert.equal(contract.a7mc_select_update(resolve([__id,'5','5',__release,'','']),[app]),null)
  assert.equal(contract.a7mc_select_update(resolve(['','0','5','',__id,__release]),[app]),null)
  assert.equal(contract.a7mc_select_update(resolve(['','0','5','','','']),[app]),app)

})

test('update bodies reject partial identities, rollback state, noncanonical hashes and wrong UUID roles',()=>{

  for(const state of [[__id,'0','0','','',''],[__id,'5','4',__release,'',''],['','0','0','',__id,'']]) assert.throws(()=>resolve(state))
  const artifact='aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa'
  assert.equal(contract.a7mc_parse_update_body('update_ticket',protocol.a7mc_encode_body([1,__id,artifact,'0',__hash])).op,'update_ticket')
  for(const body of [[1,__id,__release,'0',__hash],[1,__id,artifact,'01',__hash],[1,__id,artifact,'18446744073709551616',__hash],
    [1,__id,artifact,'0',__hash+'=']]) assert.throws(()=>contract.a7mc_parse_update_body('update_ticket',protocol.a7mc_encode_body(body)))
  assert.throws(()=>contract.a7mc_parse_update_body('update_telemetry',protocol.a7mc_encode_body([1,__id,__release,'verify_failed',__id,__release,'HASH_MISMATCH','0','0',__hash])))

})

test('update lease bounds expiry and ticket counts while signing typed bytes',()=>{

  const input={lease_id:__id,session_id:__id,device_id:__id,generation:1n,deployment_id:__id,deployment_sequence:3n,release_id:__release,
    manifest_hash:Buffer.alloc(32,3),purpose:'app' as const,issued_at:1800000000n,not_before:1800000000n,expires_at:1800000090n,max_tickets:8n}
  const raw=lease.a7mc_encode_update_lease(input)
  assert.equal(JSON.parse(raw.toString()).length,18)
  const transcript=lease.a7mc_update_lease_transcript(input)
  assert.equal(transcript.readUInt32BE(0),20)
  assert.equal(transcript.subarray(4,24).toString(),'A7MC-UPDATE-LEASE-V2')
  for(const change of [{expires_at:1800000121n},{purpose:'bootstrapper' as const},{max_tickets:9n},{generation:0n},{manifest_hash:Buffer.alloc(31)}]) {
    assert.throws(()=>lease.a7mc_encode_update_lease({...input,...change}))
    assert.throws(()=>lease.a7mc_update_lease_transcript({...input,...change}))
  }

})
