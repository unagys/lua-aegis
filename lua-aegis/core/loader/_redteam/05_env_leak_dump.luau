--!nocheck
-- - lua-aegis red-team crack 05 — env leak dump (__uw / key hunt) - \\
-- - teknik : dump getgenv()/_G + scan tabel/upvalue buat decoder __uw, key, base_url - \\
-- - uji    : weave __uw chunk-local (fix leak C1.a lama) + base_url sealed-as-upvalue - \\
-- - expect : DEFENSE HELD — gak ada __uw / envelope key / script_key di env (UJI REGRESI) - \\
-- - kalau __uw MUNCUL = regresi leak weave, harden balik ke chunk-local. - \\

local __dir   = 'lua_aegis_redteam'
local function __save(n, b) if makefolder and isfolder and not isfolder(__dir) then pcall(makefolder, __dir) end if writefile then pcall(writefile, __dir .. '/' .. n, b) end end
local function __log(...) print('[aegis-rt]', ...) end

-- - nama-nama sensitif yang GAK BOLEH ada di env global - \\
local __leak_keys = { '__uw', 'uw_fn', 'envelope_key', 'cdn_key', 'script_key', 'user_key', 'bootstrap_secret', 'ak1', 'weave', '__bsdata0', '_7sync', '_bsdata0' }

local __found, __rows = {}, {}
local function __note(where, key, val)
    local t = type(val)
    __found[#__found + 1] = key
    __rows[#__rows + 1] = ('[%s] %s = <%s> %s'):format(where, tostring(key), t,
        (t == 'string' and val:sub(1, 120)) or (t == 'function' and 'function') or tostring(val))
end

local function __scan_table(where, tbl)
    if type(tbl) ~= 'table' then return end
    for k, v in pairs(tbl) do
        local ks = tostring(k):lower()
        for _, lk in ipairs(__leak_keys) do
            if ks == lk:lower() or ks:find(lk:lower(), 1, true) then __note(where, k, v) break end
        end
    end
end

-- - 1) getgenv + _G - \\
if type(getgenv) == 'function' then local ok, ge = pcall(getgenv) if ok then __scan_table('getgenv', ge) end end
__scan_table('_G', _G)

-- - 2) upvalue scan: closure di getgc yang nyimpen string secret panjang - \\
if type(getgc) == 'function' and type(debug) == 'table' and type(debug.getupvalues) == 'function' then
    local ok, objs = pcall(getgc, true)
    if ok and type(objs) == 'table' then
        local scanned = 0
        for _, o in ipairs(objs) do
            if type(o) == 'function' then
                local uok, ups = pcall(debug.getupvalues, o)
                if uok and type(ups) == 'table' then
                    for _, u in ipairs(ups) do
                        -- - UUID (script/session id) BUKAN key — exclude biar gak jadi noise - \\
                        local is_uuid = type(u) == 'string' and u:find('^%x%x%x%x%x%x%x%x%-%x%x%x%x%-%x%x%x%x%-%x%x%x%x%-%x%x%x%x%x%x%x%x%x%x%x%x$') ~= nil
                        if type(u) == 'string' and not is_uuid and #u >= 24 and #u <= 256 and u:find('^[%w%+/=_%-]+$') then
                            -- - kandidat key/token base64-ish ke-hold di upvalue (cuma flag, bukan pasti secret) - \\
                            __rows[#__rows + 1] = ('[upvalue] base64-ish len=%d : %s'):format(#u, u:sub(1, 64))
                        end
                    end
                end
                scanned = scanned + 1
                if scanned >= 6000 then break end
            end
        end
    end
end

__save('05_env_leak_dump.txt', (#__rows > 0 and table.concat(__rows, '\n')) or '(env bersih — gak ada key sensitif ke-expose)')

-- - verdict cuma fokus ke leak BERAT (decoder/key di env), bukan upvalue base64-ish - \\
local hard_leak = false
for _, k in ipairs(__found) do
    local kl = tostring(k):lower()
    if kl:find('__uw', 1, true) or kl:find('envelope_key', 1, true) or kl:find('cdn_key', 1, true) or kl:find('script_key', 1, true) or kl:find('bootstrap_secret', 1, true) then hard_leak = true break end
end

if hard_leak then
    __log('VERDICT (05 env-leak): LEAK — decoder/key sensitif ke-expose di env global! cek 05_env_leak_dump.txt')
else
    __log(('VERDICT (05 env-leak): DEFENSE HELD — gak ada __uw/key di env (%d nama match minor, semua non-secret)'):format(#__found))
end
