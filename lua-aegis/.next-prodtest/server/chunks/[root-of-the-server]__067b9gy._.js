module.exports=[581531,(e,t,n)=>{t.exports=e.x("@aws-sdk/client-s3-ecbef8e33fd0b8f0",()=>require("@aws-sdk/client-s3-ecbef8e33fd0b8f0"))},902157,(e,t,n)=>{t.exports=e.x("node:fs",()=>require("node:fs"))},750227,(e,t,n)=>{t.exports=e.x("node:path",()=>require("node:path"))},768574,e=>{"use strict";var t=e.i(194517),n=e.i(846592),r=e.i(706060),a=e.i(761003),i=e.i(997685);function o(){return"1"===process.env.LUA_AEGIS_FMT1_REKEY}async function c(e,i,c,l){let s;if(!e||!e.obfuscated_file_path)return null;if((e.obf_format??1)>=2){let r;if(!e.obf_build)return null;try{r=await (0,a.get_script_file_cached)(e.obfuscated_file_path)}catch{return null}s=t.ak1_decrypt_b64(r,(0,n.derive_inner_key)(e.id,e.obf_build,l))}else{if(!o())return null;try{s=await (0,a.get_script_file_cached)(e.obfuscated_file_path)}catch{return null}}if(!s)return null;let _=(0,r.derive_envelope_key)(l,i,"session"),u=(0,n.derive_rekey_key)(_,c);return t.ak1_encrypt_b64(s,u)}e.s(["is_cache_enabled",0,function(){return"1"!==process.env.LUA_AEGIS_CACHE_DISABLE},"loader_delivery_block",0,function(e,t,n){let r=e>=2||o();if(!r&&!t)return{outdated:!1,weave_only:!1};let a=Math.max(r?i.__FORMAT2_MIN_LOADER_VERSION:0,t?i.__WEAVE_MIN_LOADER_VERSION:0);return{outdated:("number"==typeof n?.loader_version?n.loader_version:0)<a,weave_only:t&&!r}},"rekey_core",0,c,"weave_field",0,function(e,a,i,o){if(!e?.obf_weave||!e.weave_id)return null;let c=(0,n.derive_weave_key)(e.weave_id,o),l=(0,n.derive_rekey_key)((0,r.derive_envelope_key)(o,a,"session"),i);return t.ak1_encrypt_b64(c,l)}])},846592,e=>{"use strict";var t=e.i(666680);e.s(["derive_cdn_key",0,function(e,n,r,a){let i=`${e>>>0}:${n>>>0}:${r>>>0}`;return(0,t.createHmac)("sha256",a).update(i).digest("hex").slice(0,32)},"derive_ffa_cdn_key",0,function(e,n,r){let a=r?`ffa:${e}:${r}`:`ffa:${e}`;return(0,t.createHmac)("sha256",n).update(a).digest("hex").slice(0,32)},"derive_inner_key",0,function(e,n,r){return(0,t.createHmac)("sha256",r).update("ikv1:"+e+":"+n).digest("hex").slice(0,32)},"derive_rekey_key",0,function(e,n){let r=64===e.length&&/^[0-9a-fA-F]+$/.test(e)?Buffer.from(e,"hex"):Buffer.from(e,"utf8");return(0,t.createHmac)("sha256",r).update("rkv1:"+n).digest("hex").slice(0,32)},"derive_weave_key",0,function(e,n){return(0,t.createHmac)("sha256",n).update("weavev1:"+e).digest("hex")}])},701271,e=>{"use strict";var t=e.i(902157);let n=(0,e.i(750227).join)(process.cwd(),"core","loader","branding.lua"),r=(0,t.readFileSync)(n,"utf-8");if(!/^--\[\[[\s\S]*?\]\]\s*$/.test(r.trimEnd()))throw Error("branding.lua must be a single Lua block comment (--[[ ... ]])");let a=r.indexOf("--[[")+4,i=r.lastIndexOf("]]");if(r.slice(a,i).includes("]]"))throw Error("branding.lua body must not contain `]]` (would close comment early and allow code injection)");let o=r.endsWith("\n")?r:r+"\n",c=o.split("\n").length-1;e.s(["__branding",0,o,"__branding_lines",0,c])},997685,e=>{"use strict";var t=e.i(902157),n=e.i(750227);let r=(0,n.join)(process.cwd(),"core","loader",".min_loader_version"),a=(0,n.join)(process.cwd(),"core","loader",".format2_min_loader_version"),i=(0,n.join)(process.cwd(),"core","loader",".body_trailer_min_loader_version"),o=null,c=(()=>{try{if(!(0,t.existsSync)(a))return Number.MAX_SAFE_INTEGER;let e=(0,t.readFileSync)(a,"utf-8").trim(),n=parseInt(e,10);return isNaN(n)?Number.MAX_SAFE_INTEGER:n}catch{return Number.MAX_SAFE_INTEGER}})(),l=(0,n.join)(process.cwd(),"core","loader",".weave_min_loader_version"),s=(()=>{try{if(!(0,t.existsSync)(l))return Number.MAX_SAFE_INTEGER;let e=(0,t.readFileSync)(l,"utf-8").trim(),n=parseInt(e,10);return isNaN(n)?Number.MAX_SAFE_INTEGER:n}catch{return Number.MAX_SAFE_INTEGER}})(),_=(()=>{try{if(!(0,t.existsSync)(i))return Number.MAX_SAFE_INTEGER;let e=(0,t.readFileSync)(i,"utf-8").trim(),n=parseInt(e,10);return isNaN(n)?Number.MAX_SAFE_INTEGER:n}catch{return Number.MAX_SAFE_INTEGER}})();e.s(["__BODY_TRAILER_MIN_LOADER_VERSION",0,_,"__FORMAT2_MIN_LOADER_VERSION",0,c,"__WEAVE_MIN_LOADER_VERSION",0,s,"read_min_loader_version",0,function(){let e=Date.now();if(o&&e-o.at<5e3)return o.value;let n=0;try{if((0,t.existsSync)(r)){let e=parseInt((0,t.readFileSync)(r,"utf-8").trim(),10);n=isNaN(e)?0:e}}catch{n=0}return o={value:n,at:e},n}])},435747,e=>{"use strict";e.s(["__weave_required_reject_message",0,"This script could not be secured and was not published. Please check the script for syntax errors, then upload it again.","bootstrap_v2_enabled",0,function(){return"1"===process.env.LUA_AEGIS_BOOTSTRAP_V2},"preinit_enabled",0,function(){return"1"===process.env.LUA_AEGIS_PREINIT},"weave_enabled",0,function(){return"1"===process.env.LUA_AEGIS_WEAVE},"weave_local_uw_enabled",0,function(){return"1"===process.env.LUA_AEGIS_WEAVE_LOCAL_UW},"weave_required",0,function(){return"1"===process.env.LUA_AEGIS_WEAVE_REQUIRED},"wrap_l85_enabled",0,function(){return"1"===process.env.LUA_AEGIS_WRAP_L85},"wrap_poly_enabled",0,function(){return"1"===process.env.LUA_AEGIS_WRAP_POLY}])},798519,e=>{"use strict";var t=e.i(666680),n=e.i(701271),r=e.i(435747);let a="abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ",i=a+"0123456789";function o(e){return String(e).replace(/\\/g,"\\\\").replace(/'/g,"\\'").replace(/\r/g,"\\r").replace(/\n/g,"\\n").replace(/--/g,"-\\045")}n.__branding_lines,e.s(["_derive_cdn_marker",0,function(e,n,r){return(0,t.createHmac)("sha256",r).update("wrap:"+e+":"+n).digest("hex")},"wrap_script_static",0,function(e,c,l,s){let[_,u,d,f,$,p,m,h,b,y,v,w,g,E,k,A,S,I,C,N,B]=s&&s.length>=21?s:function(){let e=new Set,n=[];for(;n.length<21;){let r=function(){let e=(0,t.randomBytes)(16),n=8+e[0]%7,r=a[e[1]%a.length];for(let t=2;t<n;t++)r+=i[e[t]%i.length];return r}();e.has(r)||(e.add(r),n.push(r))}return n}(),R=`${C}();(nil)()`,x=!!c,O=x&&(l??(0,r.weave_local_uw_enabled)()),L=x?`local _arg, ${B} = ...`:"local _arg = ...",T=x&&!O?`, ['__uw'] = ${B}`:"",P=x?`
  if ${_}(${B}) ~= 'function' or ${B}('${o(c.salt)}', '${o(c.ct)}') ~= '${o(c.plaintext)}' then ${R} end`:"",G=O?`
  __uw = ${B}`:"",j=(e,t)=>[`${e} ~= ${t}`,`not (${e} == ${t})`,`${t} ~= ${e}`],K=e=>({forms:e.map(e=>`  if ${e} then ${R} end`)}),M=[K(j(`${_}(${_})`,"'function'")),K(j(`${_}(nil)`,"'nil'")),K(j(`${_}({})`,"'table'")),K(j(`${_}(0)`,"'number'")),{forms:[`  local _ok_b, _v_b = ${u}(function() return 42 end)
  if not _ok_b or _v_b ~= 42 then ${R} end`]},K(j(`${w}('#', ${u}(function() return 1, 2 end))`,"3")),{forms:[`  local _ok_t = ${u}(function() return true end)
  if not _ok_t then ${R} end`]},{forms:[`  local _ok_e = ${u}(${d}, 'test')
  if _ok_e then ${R} end`]},K(j(`${h}(42)`,"'42'")),K(j(`${b}('%d', 42)`,"'42'")),K(j(`${y}('A')`,"65")),K(j(`${_}(_G)`,"'table'")),{forms:[`  if ${_}(${v}) == 'function' then
    local _ok_ls, _f_ls = ${u}(${v}, 'return 42')
    if not _ok_ls or ${_}(_f_ls) ~= 'function' then ${R} end
  end`]},{forms:[`  if ${_}(${g}) == 'function' then
    if ${g}(${_}) then ${R} end
    if ${g}(${u}) then ${R} end
    if ${g}(${d}) then ${R} end
    if ${g}(${f}) then ${R} end
    if ${g}(${p}) then ${R} end
    if ${g}(${m}) then ${R} end
    if ${g}(${g}) then ${R} end
  end`]},{forms:[`  if ${_}(${E}) == 'function' then
    if not ${E}(${_}) then ${R} end
    if not ${E}(${u}) then ${R} end
    if not ${E}(${d}) then ${R} end
    if not ${E}(${f}) then ${R} end
    if not ${E}(${p}) then ${R} end
    if not ${E}(${m}) then ${R} end
  end`]},{forms:[`  if ${_}(${k}) == 'function' then
    if ${k}(${_}) then ${R} end
    if ${k}(${u}) then ${R} end
    if ${k}(${f}) then ${R} end
  end`]},{forms:[`  if 1 + 1 ~= 2 or 'a' .. 'b' ~= 'ab' or (false or 2) ~= 2 then ${R} end`,`  if (false or 2) ~= 2 or 1 + 1 ~= 2 or 'a' .. 'b' ~= 'ab' then ${R} end`,`  if 'a' .. 'b' ~= 'ab' or (false or 2) ~= 2 or 1 + 1 ~= 2 then ${R} end`]},{forms:[`  if type ~= ${_} or pcall ~= ${u} or error ~= ${d} or setfenv ~= ${f} or setmetatable ~= ${p} or string.match ~= ${m} then ${R} end`,`  if string.match ~= ${m} or setmetatable ~= ${p} or setfenv ~= ${f} or error ~= ${d} or pcall ~= ${u} or type ~= ${_} then ${R} end`]},{forms:[`  if ${_}(game) ~= 'userdata' or ${_}(workspace) ~= 'userdata' or ${_}(task) ~= 'table' then ${R} end`,`  if ${_}(task) ~= 'table' or ${_}(workspace) ~= 'userdata' or ${_}(game) ~= 'userdata' then ${R} end`]}],F={forms:[`  if ${y}('A') ~= 65 or ${m}('abc', 'b') ~= 'b' then ${R} end`]},D={forms:[`  if ${_}(getrawmetatable) == 'function' and ${_}(rawget) == 'function' then local _m = getrawmetatable(_G) if _m ~= nil and ${_}(rawget(_m, '__index')) == 'function' then ${R} end end`]},U=e=>(0,t.randomBytes)(1)[0]%e,V=["7 * 3 == 21","10 + 5 == 15","100 - 1 == 99","8 % 3 == 2","6 * 7 == 42","12 + 12 == 24","#('abcde') == 5","('a' .. 'b') == 'ab'","#('') == 0","#('xy') == 2"],W=()=>({forms:[`  if not (${V[U(V.length)]}) then ${R} end`]}),X=(()=>{if(!(0,r.wrap_poly_enabled)())return M.map(e=>e.forms[0]).join("\n");let e=[...M,F];(0,r.wrap_l85_enabled)()&&e.push(D);let n=3+U(5);for(let t=0;t<n;t++)e.push(W());return(function(e){let n=e.slice();for(let e=n.length-1;e>0;e--){let r=(0,t.randomBytes)(1)[0]%(e+1),a=n[e];n[e]=n[r],n[r]=a}return n})(e).map(e=>e.forms.length>1?e.forms[U(e.forms.length)]:e.forms[0]).join("\n")})(),H=`
${O?"local __uw\n":""}do
  ${L}
  local ${_} = type
  local ${u} = pcall
  local ${d} = error
  local ${f} = setfenv
  local ${$} = getfenv
  local ${p} = setmetatable
  local ${m} = string.match
  local ${h} = tostring
  local ${b} = string.format
  local ${y} = string.byte
  local ${v} = loadstring or load
  local ${w} = select
  local ${g} = isfunctionhooked
  local ${E} = iscclosure
  local ${k} = islclosure
  local ${A} = newcclosure
  local ${S} = setstackhidden
  local _LP = nil
  local _Kick = nil
  ${u}(function()
    local _Players = game:GetService('Players')
    if _Players then _LP = _Players.LocalPlayer end
    if _LP then _Kick = _LP.Kick end
  end)
  local ${I} = '${o("[ Luaegis ] - Session not found/outdated. Please re-run the script !")}'
  local function ${C}()
    ${u}(function() if _LP and _Kick then _Kick(_LP, ${I}) end end)
    ${u}(function() ${f}(0, {}) end)
    ${u}(${d}, ${I}, 0)
    local _n
    _n()
  end
  if ${_}(${S}) == 'function' then ${u}(${S}, ${C}, true) end
  if ${_}(${C}) ~= 'function' then ${R} end
  if ${w}('#', ...) ~= ${x?"2":"1"} then ${R} end
${X}
  if ${_}(_arg) ~= 'string' or #_arg ~= 32 then ${R} end
  if not ${m}(_arg, '^[0-9a-f]+$') then ${R} end
  ${u}(function()
    ${f}(1, ${p}({ ['${N}'] = _arg${T} }, { __index = ${$}(0) }))
  end)
  if _G['${N}'] ~= nil then ${R} end
  if ${_}(_arg) ~= 'string' or #_arg ~= 32 or not ${m}(_arg, '^[0-9a-f]+$') then ${R} end${P}${G}
end
`.split("\n").map(e=>e.replace(/\s*--[^\n]*$/,"")).map(e=>e.replace(/^\s+/,"").replace(/\s+$/,"")).map(e=>e.replace(/[ \t]+/g," ")).filter(e=>e.length>0).join("\n"),q=H.split("\n").length;if(q<85)throw Error(`wrap_script_static: minified wrapper has ${q} lines, below the 85 floor — template/minifier bug.`);let Y=n.__branding_lines+q;return{wrapped:n.__branding+H+"\n"+e,injection_id:N,header_lines:Y}}])},761003,e=>{"use strict";var t=e.i(581531),n=e.i(812892);let r=null;function a(){if(r)return r;let e=[];if(n.env.s3_access_key_id||e.push("R2_ACCESS_KEY_ID"),n.env.s3_secret_access_key||e.push("R2_SECRET_ACCESS_KEY"),n.env.s3_endpoint||e.push("R2_ENDPOINT"),n.env.s3_bucket||e.push("R2_BUCKET"),e.length>0)throw Error(`[ - R2 - ] storage requested but not configured — set ${e.join(", ")} in your env`);return r=new t.S3Client({region:n.env.s3_region,endpoint:n.env.s3_endpoint||void 0,credentials:{accessKeyId:n.env.s3_access_key_id,secretAccessKey:n.env.s3_secret_access_key},forcePathStyle:!0})}async function i(e,r,i,o){let c=`scripts/${e}/${r}.lua`;return await a().send(new t.PutObjectCommand({Bucket:n.env.s3_bucket,Key:c,Body:i,ContentType:o})),c}async function o(e,r,i){let o=`scripts/wrapped/${e}/${r}.lua`;return await a().send(new t.PutObjectCommand({Bucket:n.env.s3_bucket,Key:o,Body:i,ContentType:"text/plain; charset=utf-8"})),o}async function c(e,r,i){let o=`scripts/obfuscated/${e}/${r}.lua`;return await a().send(new t.PutObjectCommand({Bucket:n.env.s3_bucket,Key:o,Body:i,ContentType:"text/plain; charset=utf-8"})),o}function l(e){return`avatars/${e}`}function s(){return n.env.r2_public_bucket||n.env.s3_bucket}async function _(e,n,r){let i=l(e);return await a().send(new t.PutObjectCommand({Bucket:s(),Key:i,Body:n,ContentType:r,CacheControl:"public, max-age=31536000, immutable"})),i}async function u(e,n,r){return await a().send(new t.PutObjectCommand({Bucket:s(),Key:e,Body:n,ContentType:r,CacheControl:"public, max-age=31536000, immutable"})),e}async function d(e){try{let n=await a().send(new t.GetObjectCommand({Bucket:s(),Key:l(e)}));if(!n.Body)return null;let r=[];for await(let e of n.Body)r.push(e);return{body:Buffer.concat(r),mime:n.ContentType??"image/webp"}}catch{return null}}async function f(e){await a().send(new t.DeleteObjectCommand({Bucket:s(),Key:l(e)}))}function $(e){return`avatars/membership/${e}`}async function p(e,n,r){let i=$(e);return await a().send(new t.PutObjectCommand({Bucket:s(),Key:i,Body:n,ContentType:r,CacheControl:"public, max-age=31536000, immutable"})),i}async function m(e){try{let n=await a().send(new t.GetObjectCommand({Bucket:s(),Key:$(e)}));if(!n.Body)return null;let r=[];for await(let e of n.Body)r.push(e);return{body:Buffer.concat(r),mime:n.ContentType??"image/webp"}}catch{return null}}async function h(e){await a().send(new t.DeleteObjectCommand({Bucket:s(),Key:$(e)}))}async function b(e,r){await a().send(new t.CopyObjectCommand({Bucket:n.env.s3_bucket,CopySource:`${n.env.s3_bucket}/${e}`,Key:r}))}async function y(e){await a().send(new t.DeleteObjectCommand({Bucket:n.env.s3_bucket,Key:e}))}async function v(e){let r=await a().send(new t.GetObjectCommand({Bucket:n.env.s3_bucket,Key:e}));if(!r.Body)throw Error("R2: empty body for key: "+e);let i=[];for await(let e of r.Body)i.push(e);return Buffer.concat(i).toString("utf-8")}let w=new Map;async function g(e){let t=Date.now(),n=w.get(e);if(n&&n.expires>t)return w.delete(e),w.set(e,n),n.content;let r=await v(e);for(w.set(e,{content:r,expires:t+3e5});w.size>512;){let e=w.keys().next().value;if(void 0===e)break;w.delete(e)}return r}e.s(["delete_avatar",0,f,"delete_membership_avatar",0,h,"delete_script_file",0,y,"get_avatar",0,d,"get_membership_avatar",0,m,"get_script_file",0,v,"get_script_file_cached",0,g,"invalidate_script_file",0,function(e){w.delete(e)},"r2_copy",0,b,"script_version_key",0,function(e,t,n){return`scripts/versions/${e}/${t}/${n}.lua`},"upload_avatar",0,_,"upload_membership_avatar",0,p,"upload_obfuscated_file",0,c,"upload_public_asset",0,u,"upload_script_file",0,i,"upload_wrapped_file",0,o])}];

//# sourceMappingURL=%5Broot-of-the-server%5D__067b9gy._.js.map