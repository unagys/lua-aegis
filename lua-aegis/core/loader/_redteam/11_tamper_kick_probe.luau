--!nocheck
-- - lua-aegis red-team 11 — POSITIVE CONTROL (sengaja trip hard anti-tamper) - \\
-- - BEDA dari 01-10: yang ini HARUSNYA bikin lu KE-KICK "Tampering Detected". - \\
-- - tujuannya bukti kill-path loader BENERAN nyala pas ada tamper asli. - \\
-- - - \\
-- - vektor: hook builtin (`tostring`/`error`) pake PLAIN Lua closure — SENGAJA tanpa - \\
-- - newcclosure. anti_tamper cek `debug.getinfo(<builtin>,'S').what == 'Lua'` → - \\
-- - 'builtin_lua_wrap' → security.kick('anti_tamper') (loader.template.lua ~2798 → ~4352). - \\
-- - dipilih karena: (a) gak snapshot/timing-sensitive (cek getinfo LIVE), (b) lewat freeze - \\
-- - stdlib table (vektor meta_hook v1 ke-block Opiumware), (c) jalan di executor UNC manapun - \\
-- - yg punya hookfunction + debug.getinfo. - \\
-- - - \\
-- - ⚠️ PASTE INI SEBELUM loader, terus JALANIN loader. - \\
-- -   • ke-kick "Tampering Detected"           → KILL-PATH JALAN ✓ (expected) - \\
-- -   • getinfo.what != 'Lua' / gak ke-kick     → executor normalize hook jadi C (vektor ke-skip) - \\

local function __log(...) print('[aegis-rt]', ...) end

-- - guard anti double-run - \\
if type(getgenv) == 'function' then
    local ok, ge = pcall(getgenv)
    if ok and type(ge) == 'table' then
        if rawget(ge, '__aegis_rt_pc') then return __log('positive-control udah jalan — skip (rejoin dulu kalau mau ulang)') end
        rawset(ge, '__aegis_rt_pc', true)
    end
end

if type(hookfunction) ~= 'function' then return __log('SKIP (11): hookfunction gak ada di executor ini') end

-- - builtin yg di-cek anti_tamper di list { pcall, error, type, tostring }. - \\
-- - pcall/type SENGAJA dihindari (control-flow critical kalau hook-nya rewel). - \\
-- - tostring + error = passthrough aman. - \\
local __targets = { 'tostring', 'error' }
local __armed   = {}
local __orig    = {}

for _, name in ipairs(__targets) do
    local fn = rawget(_G, name)
    if type(fn) == 'function' then
        local original
        -- - SENGAJA plain Lua closure (bukan newcclosure) → getinfo.what = 'Lua' - \\
        local ok = pcall(function()
            original = hookfunction(fn, function(...) return original(...) end)
        end)
        if ok and type(original) == 'function' then
            __armed[#__armed + 1] = name
            __orig[name] = original
        end
    end
end

if #__armed == 0 then return __log('SKIP (11): gagal hook builtin (hookfunction ke-block di executor ini)') end

-- - verif vektor ke-arm: getinfo.what tostring sekarang 'Lua'? kalau bukan, executor bungkus hook jadi C - \\
local __what = '?'
if type(debug) == 'table' and type(debug.getinfo) == 'function' then
    local iok, info = pcall(debug.getinfo, tostring, 'S')
    if iok and type(info) == 'table' then __what = tostring(info.what) end
end

__log('positive-control ARMED → builtin di-hook plain-Lua: ' .. table.concat(__armed, ', '))
__log('  cek vektor: debug.getinfo(tostring).what = "' .. __what .. '"  (kalau "Lua" → bakal ke-deteksi)')
__log('>>> SEKARANG JALANIN loader. EXPECTED: ke-kick "Tampering Detected" (builtin_lua_wrap). <<<')

task.spawn(function()
    task.wait(25)
    -- - sampe sini = GAK ke-kick. restore biar sesi bersih. - \\
    if type(restorefunction) == 'function' then
        for _, name in ipairs(__armed) do pcall(restorefunction, rawget(_G, name)) end
    end
    __log('VERDICT (11 positive-control): GAK ke-kick dalam 25s.')
    if __what ~= 'Lua' then
        __log('  → getinfo(tostring).what = "' .. __what .. '" (bukan "Lua"). Executor ini normalize hook plain-Lua jadi C closure → vektor builtin_lua_wrap ke-skip. coba executor lain, atau ini jadi catatan defense executor.')
    else
        __log('  → what="Lua" tapi gak kick: kemungkinan loader udah load DULUAN (sweep keburu lewat). paste probe SEBELUM loader.')
    end
end)
