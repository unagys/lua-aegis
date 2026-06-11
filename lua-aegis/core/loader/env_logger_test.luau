--!nocheck
-- - env-logger leak test harness (DEFENSIVE / authorized self-test) - \\
-- - tujuan: buktiin apakah loader sendiri bocorin decoder weave (__uw) atau secret lain - \\
-- - ke environment global setelah eksekusi. INI BUKAN tool ekstraksi untuk redistribusi — - \\
-- - dia cuma snapshot env sebelum/sesudah loader jalan, lalu lapor delta + probe __uw.    - \\
-- -                                                                                         - \\
-- - cara pakai: isi __loader_url + __test_key (key VALID milikmu di project test), taruh   - \\
-- - script ini di executor, execute. baca output di console. JANGAN deploy ke prod.        - \\

local __cfg = {

    -- - endpoint loader yang mau dites (woven script biar __uw_fn kebentuk) - \\
    loader_url = 'https://luaegis.net/scripts/v4/loaders/PUT_LOADER_ID_HERE.lua',

    -- - key valid di project test — perlu auth sukses biar sampai ke __execute_script - \\
    test_key   = 'PUT_VALID_TEST_KEY_HERE',

    -- - nama-nama global yang dianggap "secret bocor" kalau muncul - \\
    watch      = { '__uw', '__W', '__rk', '__bs_k', 'lua_aegis' },

}

-- - resolver fungsi UNC dgn fallback aman - \\
local __genv   = (type(getgenv)   == 'function') and getgenv   or function() return _G end
local __gc     = (type(getgc)     == 'function') and getgc     or function() return {} end
local __httpget = (type(httpget)  == 'function') and httpget
              or (syn and syn.request and function(u) return game:HttpGet(u) end)
              or function(u) return game:HttpGet(u) end

local function __log(tag, msg)

    print(string.format('[ - ENVLOG:%s - ] %s', tag, tostring(msg)))

end

-- - snapshot semua key di sebuah table jadi set - \\
local function __keyset(t)

    local set = {}
    pcall(function()
        for k in pairs(t) do
            if type(k) == 'string' then set[k] = true end
        end
    end)
    return set

end

-- - 1. BASELINE: foto env sebelum loader - \\
local __g_before  = __keyset(__genv())
local __G_before  = __keyset(_G)
__log('base', string.format('baseline genv=%d keys, _G=%d keys', (function() local n=0 for _ in pairs(__g_before) do n=n+1 end return n end)(), (function() local n=0 for _ in pairs(__G_before) do n=n+1 end return n end)()))

-- - 2. RUN LOADER - \\
__log('run', 'fetching + executing loader...')
local __src
local __ok_fetch = pcall(function() __src = __httpget(__cfg.loader_url) end)
if not __ok_fetch or type(__src) ~= 'string' or #__src < 64 then

    __log('run', 'FATAL: gagal fetch loader (cek url / UA gate). abort.')
    return

end

-- - inject key biar loader auth (getgenv().script_key pola umum; sesuaikan kalau loader beda) - \\
__genv().script_key = __cfg.test_key

local __ok_exec, __exec_err = pcall(function()
    local __fn = loadstring(__src)
    if __fn then __fn() end
end)
__log('run', 'exec selesai, ok=' .. tostring(__ok_exec) .. (__ok_exec and '' or (' err=' .. tostring(__exec_err))))

-- - kasih jeda biar task.spawn(__execute_script) sempat publish __uw - \\
task.wait(3)

-- - 3. DIFF: global baru yang muncul sesudah loader - \\
local __g_after = __keyset(__genv())
local __G_after = __keyset(_G)

local function __new_keys(before, after)

    local out = {}
    for k in pairs(after) do
        if not before[k] then out[#out + 1] = k end
    end
    table.sort(out)
    return out

end

local __leaked_genv = __new_keys(__g_before, __g_after)
local __leaked_G    = __new_keys(__G_before, __G_after)

__log('diff', string.format('global BARU di getgenv(): %d', #__leaked_genv))
for _, k in ipairs(__leaked_genv) do __log('diff', '  + getgenv().' .. k) end
__log('diff', string.format('global BARU di _G: %d', #__leaked_G))
for _, k in ipairs(__leaked_G) do __log('diff', '  + _G.' .. k) end

-- - 4. PROBE: cek tiap watch-name, kalau __uw → konfirmasi dia decoder LIVE - \\
local __verdict = { leaked = false }

for _, name in ipairs(__cfg.watch) do

    local v_genv = rawget(__genv(), name)
    local v_G    = rawget(_G, name)
    local hit    = v_genv ~= nil or v_G ~= nil

    if hit then

        __verdict.leaked = true
        local val = v_genv ~= nil and v_genv or v_G
        __log('probe', string.format('LEAK: %s = %s (genv=%s _G=%s)', name, type(val), tostring(v_genv ~= nil), tostring(v_G ~= nil)))

        -- - khusus __uw: buktiin dia callable decoder (bukan sekadar nama nyangkut) - \\
        if name == '__uw' and type(val) == 'function' then
            local __ok_call = pcall(function()
                -- - panggil dgn input dummy; kalau nggak error berarti decoder hidup & - \\
                -- - bisa dipakai env-logger buat resolve literal woven real-time.      - \\
                val('\0\0\0\0\0\0\0\0', 'AA')
            end)
            __log('probe', '  __uw callable sebagai decoder: ' .. tostring(__ok_call) .. '  → ' .. (__ok_call and 'WEAVE DEFEATED (leak nyata)' or 'panggilan gagal (mungkin guarded)'))
        end

    end

end

-- - 5. GC SCAN: cari closure __uw walau nggak dipublish ke global (sealed upvalue check) - \\
local __gc_uw = 0
pcall(function()
    for _, obj in ipairs(__gc()) do
        if type(obj) == 'function' then
            local ok, info = pcall(debug.getinfo, obj)
            if ok and info and type(info.name) == 'string' and info.name:find('uw') then
                __gc_uw = __gc_uw + 1
            end
        end
    end
end)
__log('gcscan', 'closure mirip __uw di getgc(): ' .. __gc_uw .. ' (sealed = harusnya nggak ke-resolve nama-nya)')

-- - 6. VERDICT - \\
__log('result', '════════════════════════════════════')
if __verdict.leaked then
    __log('result', 'STATUS: BOCOR — secret tereekspos ke environment.')
    __log('result', 'fix: pastikan script di-build sbg secure local-uw (weave_publish_legacy=false),')
    __log('result', 'atau matiin master publish (__sealed_weave_publish). lihat loader.template.lua:4377.')
else
    __log('result', 'STATUS: BERSIH — nggak ada watch-name bocor ke getgenv()/_G.')
    __log('result', '(catatan: bersih di sini = commodity env-logger gagal; bukan jaminan vs deobf penuh.)')
end
__log('result', '════════════════════════════════════')
