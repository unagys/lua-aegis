import assert from 'node:assert/strict'
import test from 'node:test'
import * as crypto from 'node:crypto'
import { NextRequest } from 'next/server'
import { a7mc_create_update_broker } from '@/controller/internal/a7mc_update.controller'
import * as manifest from '@core/crypto/a7mc_update_manifest'
import type * as database from '@core/database/dal/a7mc_update'
import type { a7mc_update_reservation_row, a7mc_update_result } from '@/models/db/a7mc_update.models'

const __script='11111111-1111-4111-8111-111111111111'
const __release='22222222-2222-4222-8222-222222222222'
const __auth='33333333-3333-4333-8333-333333333333'
const __deployment='44444444-4444-4444-8444-444444444444'
const __grant='55555555-5555-4555-8555-555555555555'
const __principal={repository_id:'1338450397',owner_id:'139134194',source_sha:'a'.repeat(40),workflow_sha:'b'.repeat(40),run_id:'1234',run_attempt:'1'}
const __key='bimoraa/a7omic-external:1234:1'

function request(op:'reserve'|'upload'|'finalize',value:unknown,key:string,headers:Record<string,string>={},url=`https://api.luaegis.net/api/internal/a7mc/update/${op}`) {

  return new NextRequest(url,{method:'POST',headers:{host:'api.luaegis.net',accept:'application/json','content-type':'application/json',authorization:'Bearer fixture.token.value','idempotency-key':key,...headers},body:JSON.stringify(value)})

}

function fixture() {

  const now=BigInt(Math.floor(Date.now()/1000)),root=crypto.generateKeyPairSync('ed25519'),leaf=crypto.generateKeyPairSync('ed25519')
  const root_spki=root.publicKey.export({type:'spki',format:'der'}),leaf_spki=leaf.publicKey.export({type:'spki',format:'der'})
  const raw=manifest.a7mc_encode_update_delegation({purpose:'bootstrapper',leaf_spki,minimum_sequence:1n,maximum_sequence:100n,issued_at_s:now-30n,not_before_s:now-10n,expires_at_s:now+3600n})
  const certificate={raw,root_kid:crypto.createHash('sha256').update(root_spki).digest('base64url'),signature:crypto.sign(null,raw,root.privateKey)}
  const reserve={schema:'a7mc-update-reserve/1',purpose:'bootstrapper',script_id:__script,semver:'1.0.0',version_label:`version-${__principal.source_sha.slice(0,16)}`,
    build_id:`a7mc-bootstrapper-${__principal.source_sha}-1234`,core_build_id_or_empty:'',source_sha:__principal.source_sha,min_bootstrap_semver:'1.0.0',publisher_policy:'free',runtime_auth_release_id_or_empty:'',runtime_auth_build_id_or_empty:''}
  const row={release_id:__release,auth_release_id:__auth,deployment_reservation_id:__deployment,project_id:__script,script_id:__script,purpose:'bootstrapper',
    semver:reserve.semver,version_label:reserve.version_label,build_id:reserve.build_id,auth_build_id:reserve.build_id,binding_hash:`\\x${'11'.repeat(32)}`,core_release_id:null,source_sha:__principal.source_sha,min_bootstrap_semver:'1.0.0',principal:__principal,status:'reserved',created_at:new Date().toISOString(),expires_at:new Date(Date.now()+3600000).toISOString()} satisfies a7mc_update_reservation_row
  const artifact={artifact_id:manifest.a7mc_update_artifact_id(__release,'bootstrapper_exe'),kind:'bootstrapper_exe' as const,size:1048576n,sha256:Buffer.alloc(32,5)}
  const grant={id:__grant,release_id:__release,artifact_id:artifact.artifact_id,kind:artifact.kind,size:artifact.size.toString(),sha256:`\\x${artifact.sha256.toString('hex')}`,staging_key:'fixture',expires_at:row.expires_at,created_at:row.created_at}
  const receipt={schema:'a7mc-update-reserve/1',status:'reserved',release_id:__release,auth_release_id_or_empty:__auth,deployment_reservation_id:__deployment,build_id:reserve.build_id}
  const calls={verify:0,reserve:0,commit:0,storage:0}
  const db={
    async a7mc_update_reservation(){return row},
    async a7mc_update_reserve(){calls.reserve++;return {decision:'allow',receipt} as a7mc_update_result},
    async a7mc_update_grant(input){return {decision:'allow',receipt:input.receipt}},
    async a7mc_update_finalize_prepare(){return {decision:'allow',reservation:row,deployment:{id:__deployment,release_id:__release,auth_release_id:__auth,script_id:__script,purpose:'bootstrapper',sequence:'1',created_at_s:now.toString(),state:'preparing',manifest_raw:null,manifest_hash:null,manifest_kid:null,manifest_sig:null,delegation_raw:null,delegation_root_kid:null,delegation_root_sig:null,revoked_at:null,created_at:row.created_at},grants:[grant]}},
    async a7mc_update_finalize_commit(input){calls.commit++;assert.equal(crypto.verify(null,input.manifest_raw,leaf.publicKey,input.manifest_sig),true);return {decision:'allow',receipt:input.receipt}},
  } satisfies typeof database
  const services={scripts:new Set([__script]),database:db,
    async verify(_token:string,identity:{source_sha:string;run_id:string;run_attempt:string}) {calls.verify++;assert.deepEqual(identity,{source_sha:__principal.source_sha,run_id:'1234',run_attempt:'1'});return {...__principal,token_id:'fixture',expires_at_s:Number(now+300n)}},
    storage:{async grant(){return {staging_key:'fixture',upload_url:'https://fixture.invalid/private',expires_at_s:Number(now+250n),required_headers:{'content-type':'application/octet-stream','x-amz-meta-sha256':artifact.sha256.toString('hex')}}},
      async finalize(){calls.storage++;return {object_key:`a7mc/final/${__release}/${artifact.artifact_id}/${artifact.sha256.toString('hex')}`,size:artifact.size,sha256:artifact.sha256}}},
    signing:{private_key:leaf.privateKey,roots:[root_spki],certificates:new Map([['bootstrapper' as const,certificate]])}}
  const finalize={schema:'a7mc-update-finalize/1',release_id:__release,deployment_reservation_id:__deployment,artifact_grant_ids:[__grant],fallback_deployment_id_or_empty:''}
  return {services,calls,reserve,receipt,finalize,artifact}

}

test('broker enforces the exact private host, route and non-browser request before authorization',async()=>{

  const f=fixture(),handler=a7mc_create_update_broker(f.services)
  const invalid_headers: Array<Record<string,string>> = [{host:'ext.luaegis.net'},{origin:'https://api.luaegis.net'},{cookie:'session=x'},{accept:'*/*'},{'content-type':'text/plain'},{authorization:'Bearer wrong token'},{'x-forwarded-proto':'https,http'},{'x-forwarded-host':'evil.example'}]
  for(const headers of invalid_headers) {
    const response=await handler(request('reserve',f.reserve,`${__key}:reserve:bootstrapper`,headers),'reserve')
    assert.equal(response.status,400)
  }
  for(const url of ['http://api.luaegis.net/api/internal/a7mc/update/reserve','https://api.luaegis.net/api/internal/a7mc/update/reserve?extra=1']) {
    assert.equal((await handler(request('reserve',f.reserve,`${__key}:reserve:bootstrapper`,{},url),'reserve')).status,400)
  }
  assert.equal(f.calls.verify,0);assert.equal(f.calls.reserve,0)

})

test('broker returns the client receipt shape only after OIDC and configured script policy',async()=>{

  const f=fixture(),handler=a7mc_create_update_broker(f.services)
  const response=await handler(request('reserve',f.reserve,`${__key}:reserve:bootstrapper`),'reserve')
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store')
  assert.deepEqual(await response.json(),f.receipt);assert.equal(f.calls.verify,1);assert.equal(f.calls.reserve,1)
  f.services.verify=async()=>{throw new Error('private upstream token detail')}
  const denied=await handler(request('reserve',f.reserve,`${__key}:reserve:bootstrapper`),'reserve')
  assert.equal(denied.status,403);assert.ok(!(await denied.text()).includes('upstream'));assert.equal(f.calls.reserve,1)
  f.services.scripts.clear()
  assert.equal((await handler(request('reserve',f.reserve,`${__key}:reserve:bootstrapper`),'reserve')).status,403)

})

test('broker accepts the proxy TLS identity when Next builds an internal request URL',async()=>{

  const f=fixture(),handler=a7mc_create_update_broker(f.services)
  const response=await handler(request('reserve',f.reserve,`${__key}:reserve:bootstrapper`,
    {'x-forwarded-proto':'https','x-forwarded-host':'api.luaegis.net'},'http://localhost:3000/api/internal/a7mc/update/reserve'),'reserve')
  assert.equal(response.status,200)

})

test('finalize signs an exact manifest, verifies storage and commits an owner-only receipt',async()=>{

  const f=fixture(),handler=a7mc_create_update_broker(f.services)
  const response=await handler(request('finalize',f.finalize,`${__key}:finalize:bootstrapper`),'finalize')
  assert.equal(response.status,200)
  const receipt=await response.json()
  assert.equal(receipt.status,'owner');assert.equal(receipt.deployment_seq_dec,'1');assert.equal(receipt.auth_release_id_or_empty,__auth)
  assert.equal(JSON.parse(Buffer.from(receipt.manifest_raw_b64,'base64url').toString()).length,14)
  assert.equal(f.calls.storage,1);assert.equal(f.calls.commit,1)

})

test('storage failure and expired delegation never reach activation',async()=>{

  for(const mode of ['storage','delegation']) {
    const f=fixture()
    if(mode==='storage') f.services.storage.finalize=async()=>{throw new Error('private storage details')}
    else f.services.signing.certificates.clear()
    const response=await a7mc_create_update_broker(f.services)(request('finalize',f.finalize,`${__key}:finalize:bootstrapper`),'finalize')
    assert.equal(response.status,503);assert.equal(f.calls.commit,0);assert.ok(!(await response.text()).includes('private storage'))
  }

})

test('oversized and malformed JSON fail before OIDC',async()=>{

  const f=fixture(),handler=a7mc_create_update_broker(f.services)
  assert.equal((await handler(request('reserve',{...f.reserve,extra:'a'.repeat(17000)},`${__key}:reserve:bootstrapper`),'reserve')).status,400)
  assert.equal((await handler(request('reserve',{...f.reserve,publisher_policy:'strict'},`${__key}:reserve:bootstrapper`),'reserve')).status,400)
  assert.equal(f.calls.verify,0)

})
