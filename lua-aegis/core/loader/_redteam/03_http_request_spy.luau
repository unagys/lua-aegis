--!nocheck
-- - lua-aegis red-team crack 03 — http request spy - \\
-- - teknik : hook request / http_request (global + getgenv), log url+headers+body - \\
-- - uji    : clonefunction reflexive trick (loader pake clone privat) + envelope AK1 - \\
-- - expect : DEFENSE HELD — call loader gak keliatan (lewat clone), atau body = ciphertext - \\
-- - PASANG SEBELUM loader (autoexec) biar hook lebih awal dari clone-capture loader. - \\

local __dir   = 'lua_aegis_redteam'
local function __save(n, b) if makefolder and isfolder and not isfolder(__dir) then pcall(makefolder, __dir) end if writefile then pcall(writefile, __dir .. '/' .. n, b) end end
local function __log(...) print('[aegis-rt]', ...) end

if type(hookfunction) ~= 'function' or type(newcclosure) ~= 'function' then
    return __log('SKIP (03): hookfunction/newcclosure gak ada')
end

-- - cuma log call ke host lua-aegis (scope "untuk luaegis doang"). edit kalau domain lo beda. - \\
local __host_match = { 'luaegis', 'aegis', '/api/v9', '/start', '/init', '/pl', '/rs' }
local function __is_aegis(url) if type(url) ~= 'string' then return false end for _, h in ipairs(__host_match) do if url:lower():find(h, 1, true) then return true end end return false end

-- - body dianggep PLAINTEXT (bocor) kalau keliatan kayak Luau source, bukan base64/ascii85/json-blob - \\
local function __looks_plaintext_script(body)
    if type(body) ~= 'string' or #body < 256 then return false end
    local has_lua = body:find('function', 1, true) and (body:find('local ', 1, true) or body:find('end', 1, true))
    local b64ish  = select(2, body:gsub('[A-Za-z0-9+/=_%-]', '')) < (#body * 0.08)   -- - <8% non-b64 char = blob - \\
    return has_lua and not b64ish
end

local __log_rows, __plain_leak, __calls = {}, 0, 0

local function __record(tag, url, method, headers, body)
    if not __is_aegis(url) then return end
    __calls = __calls + 1
    local leak = __looks_plaintext_script(body)
    if leak then __plain_leak = __plain_leak + 1 end
    local hdr = ''
    if type(headers) == 'table' then for k, v in pairs(headers) do hdr = hdr .. ('  %s: %s\n'):format(tostring(k), tostring(v):sub(1, 200)) end end
    __log_rows[#__log_rows + 1] = ('=== call #%d [%s] %s %s  plaintext_leak=%s\nheaders:\n%sbody(%d):\n%s\n')
        :format(__calls, tag, tostring(method), tostring(url), tostring(leak), hdr, type(body) == 'string' and #body or -1,
                type(body) == 'string' and body:sub(1, 2000) or '(none)')
    __save('03_http_request_spy.txt', table.concat(__log_rows, '\n'))
end

-- - hook `request` style (opts table) - \\
local function __hook_request(name, ref)
    local orig
    orig = hookfunction(ref, newcclosure(function(opts)
        if type(opts) == 'table' then __record(name, opts.Url or opts.url, opts.Method or opts.method, opts.Headers or opts.headers, opts.Body or opts.body) end
        return orig(opts)
    end))
    __log('hook request(' .. name .. ') kepasang')
end

if type(request) == 'function' then __hook_request('request', request) end
if type(http_request) == 'function' then __hook_request('http_request', http_request) end
if type(getgenv) == 'function' then
    local ok, ge = pcall(getgenv)
    if ok and type(ge) == 'table' then
        if type(rawget(ge, 'request')) == 'function' and rawget(ge, 'request') ~= request then __hook_request('getgenv.request', rawget(ge, 'request')) end
        if type(rawget(ge, 'http_request')) == 'function' and rawget(ge, 'http_request') ~= http_request then __hook_request('getgenv.http_request', rawget(ge, 'http_request')) end
    end
end

task.spawn(function()
    task.wait(12)
    if __calls == 0 then
        __log('VERDICT (03 http-spy): DEFENSE HELD — 0 call loader ketangkep (clonefunction reflexive trick jalan, traffic lewat clone privat)')
    elseif __plain_leak > 0 then
        __log(('VERDICT (03 http-spy): LEAK — %d body PLAINTEXT script ketangkep! cek 03_http_request_spy.txt'):format(__plain_leak))
    else
        __log(('VERDICT (03 http-spy): DEFENSE HELD — %d call ketangkep tapi body ciphertext/blob (envelope AK1 nahan)'):format(__calls))
    end
end)
