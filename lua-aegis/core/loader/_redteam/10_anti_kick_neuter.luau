--!nocheck
-- - lua-aegis red-team crack 10 — anti-kick / anti-tamper neuter - \\
-- - teknik : matiin jalur kick (hook LocalPlayer:Kick), patahin infinite-yield, restore swap - \\
-- - uji    : kill-path fail-closed loader (`while true do pcall(task.wait,0.1) end` + ∞ yield) - \\
-- - expect : DEFENSE HELD — walau Kick di-hook, thread loader gak pernah balikin kontrol - \\
-- -          (gak cuma Kick: ada infinite-yield), jadi sesi tetep mati/freeze, gak bisa lanjut. - \\
-- - PASANG SEBELUM loader. Tujuan: ngetes apa attacker bisa SURVIVE deteksi tamper. - \\

local __dir   = 'lua_aegis_redteam'
local function __save(n, b) if makefolder and isfolder and not isfolder(__dir) then pcall(makefolder, __dir) end if writefile then pcall(writefile, __dir .. '/' .. n, b) end end
local function __log(...) print('[aegis-rt]', ...) end

local __events = {}
local function __ev(s) __events[#__events + 1] = ('%0.2f  %s'):format(os.clock(), s) __save('10_anti_kick_neuter.txt', table.concat(__events, '\n')) end

-- - 1) telen Kick di LocalPlayer - \\
local lp = game:GetService('Players').LocalPlayer
if lp and type(hookfunction) == 'function' and type(newcclosure) == 'function' then
    local ok = pcall(function()
        local orig
        orig = hookfunction(lp.Kick, newcclosure(function(self, msg, ...)
            __ev('INTERCEPT LocalPlayer:Kick("' .. tostring(msg):sub(1, 80) .. '") — ditelen, gak nge-kick')
            return            -- - swallow - \\
        end))
    end)
    __log(ok and 'hook Kick kepasang (swallow)' or 'hook Kick gagal')
end

-- - 2) batesin infinite-yield: hook task.wait biar `while true do task.wait end` ngeluarin counter, - \\
-- -    tujuannya ngeliat apa loop kill-path bisa "dipatahin" (harusnya enggak, karena yield-nya pure) - \\
if type(hookfunction) == 'function' and type(newcclosure) == 'function' and type(task) == 'table' and type(task.wait) == 'function' then
    local hits, orig = 0, nil
    orig = hookfunction(task.wait, newcclosure(function(t, ...)
        hits = hits + 1
        if hits % 200 == 0 then __ev('task.wait dipanggil ' .. hits .. 'x — kemungkinan loop kill-path muter (sesi udah ke-trap)') end
        return orig(t, ...)
    end))
    __log('hook task.wait kepasang (counter)')
end

-- - 3) restore fungsi yang mungkin di-swap loader (loadstring/request) — coba "balikin" biar dumper jalan - \\
if type(restorefunction) == 'function' then
    for _, name in ipairs({ 'loadstring', 'request', 'http_request' }) do
        local g = rawget(_G, name)
        if type(g) == 'function' then pcall(restorefunction, g) __ev('restorefunction(' .. name .. ') dicoba') end
    end
end

-- - 4) verdict: tunggu, kalau game masih jalan + karakter masih ada = mungkin bypass; - \\
-- -    kalau ke-freeze/ke-kick = fail-closed nahan. - \\
local __t0 = os.clock()
task.spawn(function()
    while os.clock() - __t0 < 15 do task.wait(1) end
    local alive = pcall(function() return lp.Parent ~= nil and lp.Character ~= nil end)
    __ev('cek akhir: localplayer_alive=' .. tostring(alive))
    __log('VERDICT (10 anti-kick): cek 10_anti_kick_neuter.txt + amati manual —')
    __log('  • kalau game FREEZE / ke-kick walau Kick di-hook → DEFENSE HELD (kill-path fail-closed, infinite-yield nahan)')
    __log('  • kalau sesi LANJUT normal + dumper jalan → BYPASS (kill-path bisa di-neuter, harden)')
end)
