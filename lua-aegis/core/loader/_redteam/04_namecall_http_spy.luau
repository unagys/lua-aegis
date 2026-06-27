--!nocheck
-- - lua-aegis red-team crack 04 — __namecall HttpService spy - \\
-- - teknik : hookmetamethod(game, '__namecall') buat tangkap HttpGet/RequestAsync - \\
-- - uji    : jalur metamethod ke traffic loader (kalau loader pake game:HttpGet utk /pl) - \\
-- - expect : DEFENSE HELD — URL keliatan, body/return ciphertext; banyak loader gak lewat namecall - \\

local __dir   = 'lua_aegis_redteam'
local function __save(n, b) if makefolder and isfolder and not isfolder(__dir) then pcall(makefolder, __dir) end if writefile then pcall(writefile, __dir .. '/' .. n, b) end end
local function __log(...) print('[aegis-rt]', ...) end

if type(hookmetamethod) ~= 'function' or type(getnamecallmethod) ~= 'function' or type(newcclosure) ~= 'function' then
    return __log('SKIP (04): hookmetamethod/getnamecallmethod/newcclosure gak ada')
end

local __http_methods = { HttpGet = true, HttpGetAsync = true, GetAsync = true, RequestAsync = true, PostAsync = true, HttpPost = true }
local function __is_aegis(s) if type(s) ~= 'string' then return false end s = s:lower() return (s:find('luaegis', 1, true) or s:find('aegis', 1, true) or s:find('/api/v9', 1, true)) ~= nil end

local __rows, __calls, __plain = {}, 0, 0
local __old
__old = hookmetamethod(game, '__namecall', newcclosure(function(self, ...)
    local method = getnamecallmethod()
    if __http_methods[method] then
        local args = { ... }
        local url  = args[1]
        local body = args[2]
        if __is_aegis(url) or __is_aegis(tostring(body)) then
            __calls = __calls + 1
            -- - plaintext leak kalau arg/return keliatan source Lua - \\
            local probe = type(body) == 'string' and body or (type(url) == 'string' and url or '')
            local leak  = type(body) == 'string' and #body > 256 and body:find('function', 1, true) and body:find('local ', 1, true)
            if leak then __plain = __plain + 1 end
            __rows[#__rows + 1] = ('=== namecall #%d  method=%s  url=%s  leak=%s\nbody: %s\n')
                :format(__calls, tostring(method), tostring(url), tostring(leak ~= nil and leak ~= false),
                        type(body) == 'string' and body:sub(1, 1500) or '(none)')
            __save('04_namecall_http_spy.txt', table.concat(__rows, '\n'))
        end
    end
    return __old(self, ...)
end))
__log('hook __namecall kepasang — nunggu HttpGet/RequestAsync ke host aegis')

task.spawn(function()
    task.wait(12)
    if __calls == 0 then
        __log('VERDICT (04 namecall-spy): DEFENSE HELD — 0 namecall http ke aegis (loader gak lewat __namecall / pake request privat)')
    elseif __plain > 0 then
        __log(('VERDICT (04 namecall-spy): LEAK — %d body plaintext lewat namecall! cek 04_namecall_http_spy.txt'):format(__plain))
    else
        __log(('VERDICT (04 namecall-spy): DEFENSE HELD — %d namecall ketangkep, payload ciphertext'):format(__calls))
    end
end)
