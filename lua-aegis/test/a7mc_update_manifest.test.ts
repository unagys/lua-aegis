import assert from 'node:assert/strict'
import test from 'node:test'
import * as crypto from 'node:crypto'
import * as manifest from '@core/crypto/a7mc_update_manifest'

const __now = 1800000000n
const __release = '11111111-1111-4111-8111-111111111111'
const __auth = '22222222-2222-4222-8222-222222222222'

function fixture(purpose: 'app' | 'bootstrapper' = 'app') {

  const root = crypto.generateKeyPairSync('ed25519'), leaf = crypto.generateKeyPairSync('ed25519')
  const root_spki = root.publicKey.export({format:'der',type:'spki'}), leaf_spki = leaf.publicKey.export({format:'der',type:'spki'})
  const delegation = {purpose,leaf_spki,minimum_sequence:1n,maximum_sequence:20n,issued_at_s:__now-60n,not_before_s:__now-30n,expires_at_s:__now+3600n}
  const raw = manifest.a7mc_encode_update_delegation(delegation)
  const certificate = {raw,root_kid:crypto.createHash('sha256').update(root_spki).digest('base64url'),signature:crypto.sign(null,raw,root.privateKey)}
  const kinds = purpose === 'app' ? ['app_exe','app_core'] as const : ['bootstrapper_exe'] as const
  const input = {purpose,release_id:__release,semver:'1.0.0',source_sha:'a'.repeat(40),run_id:'1234',min_bootstrap_semver:'1.0.0',created_at_s:__now,
    artifacts:kinds.map(kind=>({artifact_id:manifest.a7mc_update_artifact_id(__release,kind),kind,size:1048576n,sha256:Buffer.alloc(32,1)})),
    ...(purpose==='app'?{core_build_id:'core-1',runtime_auth_release_id:__auth,runtime_auth_build_id:'core-1'}:{})}
  const signing={private_key:leaf.privateKey,certificate,roots:[root_spki],sequence:1n,now_s:__now}
  return {root,leaf,root_spki,delegation,certificate,input,signing}

}

test('app and bootstrapper manifests verify only under their delegated public leaf',()=>{

  for(const purpose of ['app','bootstrapper'] as const) {
    const f=fixture(purpose),signed=manifest.a7mc_sign_update_manifest(f.input,f.signing)
    assert.equal(crypto.verify(null,signed.raw,f.leaf.publicKey,signed.signature),true)
    assert.equal(crypto.verify(null,Buffer.concat([signed.raw,Buffer.from(' ')]),f.leaf.publicKey,signed.signature),false)
    const tuple=JSON.parse(signed.raw.toString())
    assert.equal(tuple.length,purpose==='app'?17:14)
    assert.equal(tuple[2],__release)
    assert.deepEqual(signed.sha256,crypto.createHash('sha256').update(signed.raw).digest())
    assert.throws(()=>manifest.a7mc_sign_update_manifest(f.input,{...f.signing,private_key:f.root.privateKey}))
  }

})

test('delegation enforces purpose, inclusive sequence bounds and exclusive expiry',()=>{

  const f=fixture()
  for(const scope of [{purpose:'bootstrapper' as const,sequence:1n,now_s:__now},{purpose:'app' as const,sequence:21n,now_s:__now},
    {purpose:'app' as const,sequence:0n,now_s:__now},{purpose:'app' as const,sequence:1n,now_s:__now+3600n},
    {purpose:'app' as const,sequence:1n,now_s:__now-31n}]) assert.throws(()=>manifest.a7mc_verify_update_delegation(f.certificate,[f.root_spki],scope))
  assert.ok(manifest.a7mc_verify_update_delegation(f.certificate,[f.root_spki],{purpose:'app',sequence:20n,now_s:__now}))
  assert.throws(()=>manifest.a7mc_encode_update_delegation({...f.delegation,expires_at_s:__now+90n*86400n}))
  assert.throws(()=>manifest.a7mc_verify_update_delegation({...f.certificate,raw:Buffer.concat([f.certificate.raw,Buffer.from(' ')])},[f.root_spki],{purpose:'app',sequence:1n,now_s:__now}))

})

test('manifest rejects mismatched core binding, duplicate roles, future times and forged artifact identity',()=>{

  const f=fixture()
  for(const input of [{...f.input,runtime_auth_build_id:'other'},{...f.input,runtime_auth_release_id:__release},
    {...f.input,created_at_s:__now+301n},{...f.input,artifacts:[f.input.artifacts[0],f.input.artifacts[0]]},
    {...f.input,artifacts:[{...f.input.artifacts[0],artifact_id:__auth},f.input.artifacts[1]]}]) assert.throws(()=>manifest.a7mc_sign_update_manifest(input,f.signing))
  const boot=fixture('bootstrapper')
  assert.throws(()=>manifest.a7mc_encode_update_manifest({...boot.input,core_build_id:'unexpected'}))
  assert.throws(()=>manifest.a7mc_encode_update_manifest({...boot.input,artifacts:[{...boot.input.artifacts[0],size:1n}]}))

})
