import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'

function artifact_id(release, kind) {

  const bytes = createHash('sha1').update(Buffer.from(release.replaceAll('-', ''), 'hex')).update(kind).digest().subarray(0, 16)
  bytes[6] = (bytes[6] & 15) | 80
  bytes[8] = (bytes[8] & 63) | 128
  const hex = bytes.toString('hex')
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`

}

/**
 * @description Exercise release transactions in the auth suite's isolated PostgreSQL instance.
 * @param t Parent test context.
 * @param services Isolated database connections and fixture builders.
 * @returns Completion after all release transaction assertions.
 */
export async function update_database_tests(t, { admin, client, connect, rpc, fixture }) {

  async function call(name, input, connection = client) {
    return (await rpc(name, input, connection))[0][name]
  }
  let run_counter = BigInt(Date.now()) * 1000n
  async function release(purpose = 'bootstrapper', shared_fixture) {
    const f = shared_fixture ?? await fixture()
    const principal = { repository_id:'1338450397', owner_id:'139134194', source_sha:'2'.repeat(40), workflow_sha:'3'.repeat(40), run_id:String(++run_counter), run_attempt:'1' }
    const prefix = `bimoraa/a7omic-external:${principal.run_id}:1:`
    const request = { schema:'a7mc-update-reserve/1', purpose, script_id:f.ids.script, semver:'1.2.0', version_label:`version-${principal.source_sha.slice(0,16)}`,
      build_id:`a7mc-${purpose}-${principal.source_sha}-${principal.run_id}`, source_sha:principal.source_sha, min_bootstrap_semver:'1.0.0', publisher_policy:'free',
      runtime_auth_release_id_or_empty:'', core_build_id_or_empty:purpose==='app'?'core-test':'', runtime_auth_build_id_or_empty:purpose==='app'?'core-test':'' }
    const reserve = { principal,key:prefix+`reserve:${purpose}`,hash:randomBytes(32),request }
    const result = await call('a7mc_update_reserve', reserve)
    assert.equal(result.decision, 'allow')
    const row = result.reservation
    const grants = []
    for (const kind of purpose==='app'?['app_exe','app_core']:['bootstrapper_exe']) {
      const grant_id=randomUUID(), expires=new Date(Math.floor(Date.now()/1000)*1000+250000)
      const size=kind==='app_core'?'16':'1048576', hash=kind==='app_core'?f.binding:randomBytes(32)
      const receipt={schema:'a7mc-update-upload/1',status:'granted',grant_id,method:'PUT',upload_url:'https://fixture.invalid/upload',required_headers:{'content-type':'application/octet-stream','x-amz-meta-sha256':hash.toString('hex')},expires_at_dec:String(expires.getTime()/1000)}
      const input={principal,key:prefix+`grant:${kind}`,hash:randomBytes(32),release_id:row.release_id,grant_id,artifact_id:artifact_id(row.release_id,kind),kind,size,sha256:hash,expires_at:expires.toISOString(),receipt}
      grants.push(input)
    }
    async function prepare() {
      for(const grant of grants) assert.equal((await call('a7mc_update_grant',grant)).decision,'allow')
      const input={principal,key:prefix+`finalize:${purpose}`,hash:randomBytes(32),release_id:row.release_id,reservation_id:row.deployment_reservation_id,grant_ids:grants.map(g=>g.grant_id)}
      const prepared=await call('a7mc_update_finalize_prepare',input)
      assert.equal(prepared.decision,'allow')
      const tuples=grants.map(g=>[g.artifact_id,g.kind,g.size,g.sha256.toString('base64url'),''])
      const manifest=[1,purpose==='app'?'a7mc-update-manifest/2':'a7mc-bootstrapper-manifest/1',row.release_id,'stable','windows','x86_64',request.semver,request.version_label,request.build_id]
      manifest.push(...purpose==='app'?['core-test',principal.source_sha,row.auth_release_id,'core-test','1.0.0','free',prepared.deployment.created_at_s,tuples]:[principal.source_sha,'1.0.0','free',prepared.deployment.created_at_s,tuples[0]])
      const raw=Buffer.from(JSON.stringify(manifest)), hash=createHash('sha256').update(raw).digest(), signature=randomBytes(64), delegation=Buffer.from('[1,"fixture"]'), root_signature=randomBytes(64), kid=randomBytes(32).toString('base64url'), root_kid=randomBytes(32).toString('base64url')
      const receipt={schema:'a7mc-update-finalize/1',status:'owner',purpose,release_id:row.release_id,auth_release_id_or_empty:row.auth_release_id,deployment_id:row.deployment_reservation_id,deployment_seq_dec:prepared.deployment.sequence,
        manifest_raw_b64:raw.toString('base64url'),manifest_sha256_b64:hash.toString('base64url'),manifest_kid:kid,manifest_sig_b64:signature.toString('base64url'),delegation_raw_b64:delegation.toString('base64url'),delegation_root_kid:root_kid,delegation_root_sig_b64:root_signature.toString('base64url')}
      return { input, prepared, commit:{...input,artifacts:JSON.stringify(grants.map(g=>({grant_id:g.grant_id,size:g.size,sha256:`\\x${g.sha256.toString('hex')}`,final_key:`a7mc/final/${row.release_id}/${g.artifact_id}/${g.sha256.toString('hex')}`}))),
        manifest_raw:raw,manifest_hash:hash,manifest_kid:kid,manifest_sig:signature,delegation_raw:delegation,root_kid,root_sig:root_signature,receipt} }
    }
    return { f, principal, prefix, reserve, result, row, grants, prepare }
  }
  await t.test('release reservations preserve identities and reject changed retries',async()=>{
    for(const purpose of ['app','bootstrapper']) {
      const r=await release(purpose), retry=await call('a7mc_update_reserve',r.reserve)
      assert.equal(retry.decision,'receipt');assert.deepEqual(retry.receipt,r.result.receipt)
      assert.equal(new Set([r.row.release_id,r.row.auth_release_id,r.row.deployment_reservation_id]).size,3)
      assert.equal((await call('a7mc_update_reserve',{...r.reserve,hash:randomBytes(32)})).decision,'conflict')
      assert.equal((await admin.query('select count(*)::int n from public.a7mc_releases where script_id=$1',[r.f.ids.script])).rows[0].n,1)
      if(purpose==='app')assert.equal(r.row.auth_release_id,r.f.ids.core)
      else assert.equal(r.row.core_release_id,null)
    }
  })
  await t.test('concurrent reserve requests produce one identity',async()=>{
    const r=await release(), input={...r.reserve,key:r.prefix.replace(':1:',':2:')+'reserve:bootstrapper',principal:{...r.principal,run_attempt:'2'},request:{...r.reserve.request,build_id:r.reserve.request.build_id+'-invalid'}}
    await assert.rejects(call('a7mc_update_reserve',input),/invalid update reservation/)
    const other=await connect(true),run_id=r.principal.run_id+'1'
    const fresh={...r.reserve,principal:{...r.principal,run_id},key:`bimoraa/a7omic-external:${run_id}:1:reserve:bootstrapper`,
      hash:randomBytes(32),request:{...r.reserve.request,build_id:`a7mc-bootstrapper-${r.principal.source_sha}-${run_id}`}}
    const responses=await Promise.all([call('a7mc_update_reserve',fresh),call('a7mc_update_reserve',fresh,other)])
    assert.deepEqual(responses.map(x=>x.decision).sort(),['allow','receipt'])
    assert.deepEqual(responses[0].receipt,responses[1].receipt)
  })
  await t.test('grant rejects another principal, wrong artifact, and changed core bytes',async()=>{
    const r=await release('app')
    const wrong={...r.grants[0],principal:{...r.principal,source_sha:'4'.repeat(40)}}
    assert.equal((await call('a7mc_update_grant',wrong)).decision,'denied')
    await assert.rejects(call('a7mc_update_grant',{...r.grants[0],artifact_id:randomUUID()}),/invalid artifact identity/)
    assert.equal((await call('a7mc_update_grant',{...r.grants[1],sha256:randomBytes(32)})).decision,'release_revoked')
    const first=await call('a7mc_update_grant',r.grants[0]), retry=await call('a7mc_update_grant',r.grants[0])
    assert.equal(first.decision,'allow');assert.deepEqual(retry.receipt,first.receipt)
    assert.equal((await call('a7mc_update_grant',{...r.grants[0],hash:randomBytes(32)})).decision,'conflict')
  })
  await t.test('finalize only activates complete verified owner deployments',async()=>{
    for(const purpose of ['app','bootstrapper']) {
      const r=await release(purpose), p=await r.prepare()
      assert.equal(typeof p.prepared.deployment.sequence,'string')
      assert.equal(typeof p.prepared.grants[0].size,'string')
      const repeated=await call('a7mc_update_finalize_prepare',p.input)
      assert.deepEqual(repeated.deployment,p.prepared.deployment)
      assert.equal((await call('a7mc_update_finalize_prepare',{...p.input,hash:randomBytes(32)})).decision,'conflict')
      const first=await call('a7mc_update_finalize_commit',p.commit)
      assert.equal(first.decision,'allow')
      const retry=await call('a7mc_update_finalize_commit',p.commit)
      assert.equal(retry.decision,'receipt');assert.deepEqual(retry.receipt,first.receipt)
      assert.equal((await admin.query('select state from public.a7mc_update_deployments where id=$1',[r.row.deployment_reservation_id])).rows[0].state,'owner')
      assert.equal((await admin.query('select status from public.a7mc_client_releases where id=$1',[r.row.release_id])).rows[0].status,'active')
    }
  })
  await t.test('parallel finalize commits preserve a single deployment receipt',async()=>{
    const r=await release('app'),p=await r.prepare(),other=await connect(true)
    const responses=await Promise.all([call('a7mc_update_finalize_commit',p.commit),call('a7mc_update_finalize_commit',p.commit,other)])
    assert.deepEqual(responses.map(x=>x.decision).sort(),['allow','receipt'])
    assert.deepEqual(responses[0].receipt,responses[1].receipt)
  })
  await t.test('tampered manifest and receipts cannot activate staged clients',async()=>{
    const r=await release(), p=await r.prepare(), tuple=JSON.parse(p.commit.manifest_raw)
    tuple[9]='f'.repeat(40)
    const raw=Buffer.from(JSON.stringify(tuple))
    await assert.rejects(call('a7mc_update_finalize_commit',{...p.commit,manifest_raw:raw,manifest_hash:createHash('sha256').update(raw).digest()}),/manifest content mismatch/)
    await assert.rejects(call('a7mc_update_finalize_commit',{...p.commit,receipt:{...p.commit.receipt,manifest_sig_b64:'wrong'}}),/invalid finalization receipt/)
    assert.equal((await admin.query('select status from public.a7mc_client_releases where id=$1',[r.row.release_id])).rows[0].status,'staged')
    assert.equal((await admin.query('select count(*)::int n from public.a7mc_update_artifacts where release_id=$1',[r.row.release_id])).rows[0].n,0)
  })
  await t.test('revocation between prepare and commit prevents activation',async()=>{
    const r=await release('app'), p=await r.prepare()
    await admin.query("update public.a7mc_releases set status='revoked' where id=$1",[r.f.ids.core])
    assert.equal((await call('a7mc_update_finalize_commit',p.commit)).decision,'release_revoked')
    assert.equal((await admin.query('select status from public.a7mc_client_releases where id=$1',[r.row.release_id])).rows[0].status,'staged')
  })
  await t.test('expired reservations and duplicate grants fail closed',async()=>{
    const r=await release('app')
    await admin.query("update public.a7mc_update_reservations set expires_at=clock_timestamp()-interval '1 second' where release_id=$1",[r.row.release_id])
    assert.equal((await call('a7mc_update_grant',r.grants[0])).decision,'expired')
    const r2=await release('app'),p=await r2.prepare()
    assert.equal((await call('a7mc_update_finalize_prepare',{...p.input,grant_ids:[p.input.grant_ids[0],p.input.grant_ids[0]]})).decision,'denied')
  })
  async function delivery(purpose='bootstrapper') {
    const r=await release(purpose),p=await r.prepare()
    assert.equal((await call('a7mc_update_finalize_commit',p.commit)).decision,'allow')
    const active=await r.f.active('bootstrapper')
    function control(op,sequence,prior_hash,action) {
      return {session_id:active.started.session_id,device_id:r.f.ids.device,generation:'1',sequence:String(sequence),prior_hash,
        lease_hash:randomBytes(32),expires_at:new Date(Date.now()+75000).toISOString(),op,hash:randomBytes(32),response:randomBytes(64),action}
    }
    async function authorize() {
      await admin.query('insert into public.a7mc_update_canary_users(script_id,user_id) values($1,$2)',[r.f.ids.script,r.f.ids.user])
      const lease_id=randomUUID(),resolve=control('update_resolve',2,active.started.lease_hash,
        {kind:'update',lease_id,deployment_id:r.row.deployment_reservation_id,expires_at:new Date(Date.now()+70000).toISOString(),max_tickets:purpose==='app'?8:4})
      assert.equal((await call('a7mc_update_delivery_commit',resolve)).decision,'allow')
      return {lease_id,resolve}
    }
    return {...r,active,control,authorize}
  }
  await t.test('owner deployment discovery requires an explicit canary license',async()=>{
    const r=await delivery()
    assert.deepEqual((await call('a7mc_update_candidates',{session_id:r.active.started.session_id})).deployments,[])
    const rejected=r.control('update_resolve',2,r.active.started.lease_hash,{kind:'update',lease_id:randomUUID(),deployment_id:r.row.deployment_reservation_id,expires_at:new Date(Date.now()+70000).toISOString(),max_tickets:4})
    assert.equal((await call('a7mc_update_delivery_commit',rejected)).decision,'auth_denied')
    const {resolve}=await r.authorize()
    const candidates=await call('a7mc_update_candidates',{session_id:r.active.started.session_id})
    assert.equal(candidates.deployments.length,1)
    assert.equal(candidates.deployments[0].id,r.row.deployment_reservation_id)
    const retry=await call('a7mc_update_delivery_commit',resolve)
    assert.equal(retry.decision,'receipt');assert.equal(retry.response_bytes,`\\x${resolve.response.toString('hex')}`.replace('\\\\','\\'))
    assert.equal((await call('a7mc_update_delivery_commit',{...resolve,hash:randomBytes(32)})).decision,'sequence_conflict')
  })
  await t.test('frequent app releases cannot hide the latest bootstrapper',async()=>{
    const r=await delivery()
    await r.authorize()
    for(let index=0;index<65;index++) {
      const app=await release('app',r.f),prepared=await app.prepare()
      assert.equal((await call('a7mc_update_finalize_commit',prepared.commit)).decision,'allow')
    }
    const candidates=await call('a7mc_update_candidates',{session_id:r.active.started.session_id})
    assert.deepEqual(candidates.deployments.map(row=>row.purpose).sort(),['app','bootstrapper'])
    assert.equal(candidates.deployments.find(row=>row.purpose==='bootstrapper').id,r.row.deployment_reservation_id)
  })
  await t.test('tickets bind artifact, offset, generation and current sequence, and consume once',async()=>{
    const r=await delivery(),{lease_id,resolve}=await r.authorize(),token_hash=randomBytes(32)
    const ticket=r.control('update_ticket',3,resolve.lease_hash,{kind:'ticket',update_lease_id:lease_id,artifact_id:r.grants[0].artifact_id,offset:'17',ticket_hash:`\\x${token_hash.toString('hex')}`.replace('\\\\','\\'),expires_at:new Date(Date.now()+50000).toISOString()})
    const other=await connect(true)
    const issued=await Promise.all([call('a7mc_update_delivery_commit',ticket),call('a7mc_update_delivery_commit',ticket,other)])
    assert.deepEqual(issued.map(x=>x.decision).sort(),['allow','receipt'])
    const claim={session_id:r.active.started.session_id,device_id:r.f.ids.device,generation:'1',sequence:'3',token_hash,artifact_id:r.grants[0].artifact_id,offset:'17'}
    for(const changed of [{artifact_id:randomUUID()},{offset:'0'},{generation:'2'},{sequence:'4'}]) assert.notEqual((await call('a7mc_update_download_claim',{...claim,...changed})).decision,'allow')
    const downloaded=await call('a7mc_update_download_claim',claim)
    assert.equal(downloaded.decision,'allow');assert.equal(downloaded.artifact.size,r.grants[0].size)
    assert.equal((await call('a7mc_update_download_claim',claim)).decision,'auth_denied')
    assert.equal((await admin.query('select issued_tickets from public.a7mc_update_leases where id=$1',[lease_id])).rows[0].issued_tickets,1)
    await admin.query('update public.a7mc_update_leases set issued_tickets=max_tickets where id=$1',[lease_id])
    assert.equal((await call('a7mc_update_delivery_commit',{...ticket,sequence:'4',prior_hash:ticket.lease_hash,hash:randomBytes(32)})).decision,'auth_denied')
  })
  await t.test('newer auth refresh invalidates old update receipts',async()=>{
    const r=await delivery(),{resolve}=await r.authorize()
    assert.equal((await rpc('a7mc_v3_refresh_session',r.f.refresh(r.active.started,{sequence:'3',prior_lease_hash:resolve.lease_hash})))[0].decision,'allow')
    assert.equal((await call('a7mc_update_delivery_receipt',{session_id:r.active.started.session_id,op:'update_resolve',hash:resolve.hash})).decision,'missing')
  })
  await t.test('revocation blocks existing tickets and cached update responses',async()=>{
    const r=await delivery(),{lease_id,resolve}=await r.authorize(),token_hash=randomBytes(32)
    const ticket=r.control('update_ticket',3,resolve.lease_hash,{kind:'ticket',update_lease_id:lease_id,artifact_id:r.grants[0].artifact_id,offset:'0',ticket_hash:`\\x${token_hash.toString('hex')}`.replace('\\\\','\\'),expires_at:new Date(Date.now()+50000).toISOString()})
    assert.equal((await call('a7mc_update_delivery_commit',ticket)).decision,'allow')
    await admin.query("update public.a7mc_update_deployments set state='revoked' where id=$1",[r.row.deployment_reservation_id])
    assert.equal((await call('a7mc_update_download_claim',{session_id:r.active.started.session_id,device_id:r.f.ids.device,generation:'1',sequence:'3',token_hash,artifact_id:r.grants[0].artifact_id,offset:'0'})).decision,'release_revoked')
    assert.equal((await call('a7mc_update_delivery_receipt',{session_id:r.active.started.session_id,op:'update_ticket',hash:ticket.hash})).decision,'release_revoked')
  })
  await t.test('telemetry deduplicates exact events and rejects changed reuse',async()=>{
    const r=await delivery(),{resolve}=await r.authorize()
    const action={kind:'telemetry',event_id:randomUUID(),attempt_id:randomUUID(),event_name:'verify_ok',deployment_id:r.row.deployment_reservation_id,release_id:r.row.release_id,error_code:'',bytes:'1048576',duration_ms:'100'}
    const first=r.control('update_telemetry',3,resolve.lease_hash,action)
    assert.equal((await call('a7mc_update_delivery_commit',first)).decision,'allow')
    const second=r.control('update_telemetry',4,first.lease_hash,action)
    assert.equal((await call('a7mc_update_delivery_commit',second)).decision,'allow')
    assert.equal((await admin.query('select count(*)::int n from public.a7mc_update_events where event_id=$1',[action.event_id])).rows[0].n,1)
    assert.equal((await call('a7mc_update_delivery_commit',r.control('update_telemetry',5,second.lease_hash,{...action,bytes:'2'}))).decision,'replayed_request')
  })
  await t.test('release tables and functions reject public roles',async()=>{
    for(const role of ['anon','authenticated']) {
      assert.equal((await admin.query("select has_table_privilege($1,'public.a7mc_update_reservations','SELECT') ok",[role])).rows[0].ok,false)
      assert.equal((await admin.query("select has_function_privilege($1,'public.a7mc_update_reserve(jsonb,text,bytea,jsonb)','EXECUTE') ok",[role])).rows[0].ok,false)
    }
    assert.equal((await admin.query("select bool_and(not prosecdef and proconfig @> array['search_path=\"\"']) ok from pg_proc where proname like 'a7mc_update_%'")).rows[0].ok,true)
  })

}
