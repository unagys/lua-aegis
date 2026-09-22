import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import * as s3 from '@aws-sdk/client-s3'
import * as storage from '@core/storage/a7mc_update'
import * as manifest from '@core/crypto/a7mc_update_manifest'

const __config={endpoint:`https://${'a'.repeat(32)}.r2.cloudflarestorage.com`,bucket:'private-a7mc',access_key_id:'fixture-access',secret_access_key:'fixture-secret'}

function fixture() {

  const bytes=Buffer.from('test artifact bytes'),release_id=randomUUID(),grant_id=randomUUID()
  const artifact={artifact_id:manifest.a7mc_update_artifact_id(release_id,'app_exe'),kind:'app_exe' as const,size:BigInt(bytes.length),sha256:createHash('sha256').update(bytes).digest()}
  return {bytes,input:{release_id,grant_id,artifact}}

}

test('upload grants bind private staging key, length, digest and a five minute expiry',async()=>{

  const f=fixture(),now=new Date('2026-09-22T12:00:00Z')
  const store=storage.a7mc_create_update_storage(__config,{now:()=>now})
  const grant=await store.grant(f.input),url=new URL(grant.upload_url)
  assert.equal(url.origin,__config.endpoint)
  assert.equal(url.pathname,`/${__config.bucket}/a7mc/staging/${f.input.release_id}/${f.input.grant_id}/${f.input.artifact.artifact_id}`)
  assert.equal(url.searchParams.get('X-Amz-Expires'),'300')
  for(const name of ['content-length','content-type','x-amz-meta-sha256']) assert.ok(url.searchParams.get('X-Amz-SignedHeaders')?.split(';').includes(name))
  assert.equal(grant.expires_at_s,now.getTime()/1000+300)
  assert.deepEqual(grant.required_headers,{'content-type':'application/octet-stream','x-amz-meta-sha256':f.input.artifact.sha256.toString('hex')})
  assert.throws(()=>storage.a7mc_create_update_storage({...__config,endpoint:'https://evil.example'}))

})

test('finalize publishes the verified spool even if staging changes after the read',async()=>{

  const f=fixture(),writes:Buffer[]=[]
  const client={async send(command:unknown) {
    if(command instanceof s3.GetObjectCommand) return {Body:Readable.from([f.bytes.subarray(0,4),f.bytes.subarray(4)]),ContentLength:f.bytes.length,ContentType:'application/octet-stream'}
    assert.ok(command instanceof s3.PutObjectCommand)
    assert.equal(command.input.IfNoneMatch,'*')
    assert.ok(command.input.Key?.includes('/final/'))
    for await(const chunk of command.input.Body as AsyncIterable<Uint8Array>) writes.push(Buffer.from(chunk))
    return {}
  }} as unknown as s3.S3Client
  const store=storage.a7mc_create_update_storage(__config,{client})
  const result=await store.finalize(f.input)
  assert.deepEqual(Buffer.concat(writes),f.bytes)
  assert.equal(result.object_key,`a7mc/final/${f.input.release_id}/${f.input.artifact.artifact_id}/${f.input.artifact.sha256.toString('hex')}`)

})

test('corrupt or truncated staging bytes never publish an artifact',async()=>{

  for(const mode of ['digest','short','large','type']) {
    const f=fixture();let puts=0
    const bytes=mode==='digest'?Buffer.alloc(f.bytes.length):mode==='short'?f.bytes.subarray(1):mode==='large'?Buffer.concat([f.bytes,Buffer.from('x')]):f.bytes
    const client={async send(command:unknown) {
      if(command instanceof s3.PutObjectCommand) {puts++;return {}}
      return {Body:Readable.from([bytes]),ContentLength:f.bytes.length,ContentType:mode==='type'?'text/plain':'application/octet-stream'}
    }} as unknown as s3.S3Client
    await assert.rejects(storage.a7mc_create_update_storage(__config,{client}).finalize(f.input))
    assert.equal(puts,0)
  }

})

test('an existing immutable object is rehashed instead of overwritten',async()=>{

  for(const corrupt of [false,true]) {
    const f=fixture();let puts=0,gets=0
    const client={async send(command:unknown) {
      if(command instanceof s3.PutObjectCommand) {puts++;throw {$metadata:{httpStatusCode:412}}}
      assert.ok(command instanceof s3.GetObjectCommand);gets++
      return {Body:Readable.from([gets===2&&corrupt?Buffer.alloc(f.bytes.length):f.bytes]),ContentLength:f.bytes.length,ContentType:'application/octet-stream'}
    }} as unknown as s3.S3Client
    const result=storage.a7mc_create_update_storage(__config,{client}).finalize(f.input)
    if(corrupt)await assert.rejects(result);else await result
    assert.equal(puts,1);assert.equal(gets,2)
  }

})

test('private downloads enforce exact resume headers and bounded byte counts',async()=>{

  for(const offset of [0n,4n]) {
    const f=fixture(),remaining=f.bytes.subarray(Number(offset))
    const object_key=`a7mc/final/${f.input.release_id}/${f.input.artifact.artifact_id}/${f.input.artifact.sha256.toString('hex')}`
    const client={async send(command:unknown){
      assert.ok(command instanceof s3.GetObjectCommand)
      assert.equal(command.input.Range,offset===0n?undefined:'bytes=4-')
      return {Body:Readable.from([remaining]),ContentLength:remaining.length,ContentType:'application/octet-stream',
        ...(offset>0n?{ContentRange:`bytes ${offset}-${f.bytes.length-1}/${f.bytes.length}`}:{})}
    }} as unknown as s3.S3Client
    const result=await storage.a7mc_create_update_storage(__config,{client}).download({release_id:f.input.release_id,artifact:f.input.artifact,object_key},offset)
    assert.equal(result.status,offset===0n?200:206)
    assert.deepEqual(Buffer.from(await new Response(result.body).arrayBuffer()),remaining)
  }
  const f=fixture(),object_key=`a7mc/final/${f.input.release_id}/${f.input.artifact.artifact_id}/${f.input.artifact.sha256.toString('hex')}`
  for(const mode of ['range','short','long']) {
    const client={async send(){return {Body:Readable.from([mode==='long'?Buffer.concat([f.bytes,Buffer.from('x')]):f.bytes.subarray(2)]),
      ContentLength:f.bytes.length-1,ContentType:'application/octet-stream',ContentRange:mode==='range'?'bytes 2-3/5':`bytes 1-${f.bytes.length-1}/${f.bytes.length}`}}} as unknown as s3.S3Client
    const pending=storage.a7mc_create_update_storage(__config,{client}).download({release_id:f.input.release_id,artifact:f.input.artifact,object_key},1n)
    if(mode==='range')await assert.rejects(pending)
    else await assert.rejects(async()=>{const result=await pending;await new Response(result.body).arrayBuffer()})
  }

})
