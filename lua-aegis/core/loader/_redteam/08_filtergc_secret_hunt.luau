--!nocheck
-- - lua-aegis red-team crack 08 — GC secret hunt - \\
-- - teknik : scan getgc(true) tabel/upvalue buat string secret (key/envelope/base_url) - \\
-- - uji    : secret = upvalue sealed (base_url, dev_mode) + key derived per-sesi - \\
-- - expect : DEFENSE HELD — paling cuma host (non-secret); envelope/cdn key gak ke-hold plaintext - \\

local __dir   = 'lua_aegis_redteam'
local function __save(n, b) if makefolder and isfolder and not isfolder(__dir) then pcall(makefolder, __dir) end if writefile then pcall(writefile, __dir .. '/' .. n, b) end end
local function __log(...) print('[aegis-rt]', ...) end

if type(getgc) ~= 'function' then return __log('SKIP (08): getgc gak ada') end

-- - pola string menarik. SECRET cuma kalau ada VALUE-nya — nama field doang (mis. 'script_key' - \\
-- - sbg key tabel / konstanta) itu identifier, BUKAN secret bocor. - \\
local function __classify(s)
    if type(s) ~= 'string' or #s < 12 then return nil end
    local l = s:lower()
    -- - bearer <token panjang> = SECRET beneran - \\
    local tok = s:match('[Bb]earer%s+([%w%._%-]+)')
    if tok and #tok >= 20 then return 'bearer-token(SECRET?)' end
    -- - key = "value" / key: value dgn value 16+ char - \\
    for _, kn in ipairs({ 'envelope_key', 'cdn_key', 'script_key', 'user_key' }) do
        local v = s:match(kn .. '["\']?%s*[=:]%s*["\']?([%w%+/=_%-]+)')
        if v and #v >= 16 then return kn .. '-VALUE(SECRET?)' end
    end
    if l:find('https://', 1, true) and (l:find('aegis', 1, true) or l:find('luaegis', 1, true)) then return 'base_url(host — non-secret)' end
    return nil
end

local __rows, __secret_hits = {}, 0
local function __take(where, s, cls)
    if cls:find('SECRET', 1, true) then __secret_hits = __secret_hits + 1 end
    __rows[#__rows + 1] = ('[%s] %s :: %s'):format(where, cls, s:sub(1, 120))
end

local ok, objs = pcall(getgc, true)
if not ok or type(objs) ~= 'table' then return __log('SKIP (08): getgc gagal') end

local scanned = 0
for _, o in ipairs(objs) do
    if type(o) == 'table' then
        local pok = pcall(function()
            for _, v in pairs(o) do local c = __classify(v) if c then __take('table', v, c) end end
        end)
        _ = pok
    elseif type(o) == 'function' and type(debug) == 'table' and type(debug.getupvalues) == 'function' then
        local uok, ups = pcall(debug.getupvalues, o)
        if uok and type(ups) == 'table' then for _, u in ipairs(ups) do local c = __classify(u) if c then __take('upvalue', u, c) end end end
    end
    scanned = scanned + 1
    if scanned >= 8000 then break end       -- - cap scan biar gak freeze - \\
end

__save('08_filtergc_secret_hunt.txt', (#__rows > 0 and table.concat(__rows, '\n')) or '(gak ada string menarik di GC)')

if __secret_hits > 0 then
    __log(('VERDICT (08 secret-hunt): LEAK? — %d kandidat SECRET (bearer/envelope/key) di GC! cek 08_filtergc_secret_hunt.txt manual'):format(__secret_hits))
else
    __log(('VERDICT (08 secret-hunt): DEFENSE HELD — %d string menarik tapi semua non-secret (host/ciphertext), key sesi gak ke-hold plaintext'):format(#__rows))
end
