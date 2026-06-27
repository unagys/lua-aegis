--!nocheck
-- - lua-aegis red-team crack 09 — blob cache read (warm-run) - \\
-- - teknik : baca cache ciphertext yang loader tulis ke workspace (warm-run skip /pl) - \\
-- - uji    : cache = CIPHERTEXT-only, decrypt tetep butuh /start cdn_key live - \\
-- - expect : DEFENSE HELD — isinya ascii85/base64 ciphertext, offline = inert (gak bisa di-decrypt) - \\

local __dir   = 'lua_aegis_redteam'
local function __save(n, b) if makefolder and isfolder and not isfolder(__dir) then pcall(makefolder, __dir) end if writefile then pcall(writefile, __dir .. '/' .. n, b) end end
local function __log(...) print('[aegis-rt]', ...) end

if type(listfiles) ~= 'function' or type(readfile) ~= 'function' then
    return __log('SKIP (09): listfiles/readfile gak ada (executor tanpa filesystem)')
end

-- - cari file cache loader: pola .lrm.json / nama mengandung aegis/lrm - \\
local __candidates = {}
local function __scan(path)
    local ok, files = pcall(listfiles, path)
    if not ok or type(files) ~= 'table' then return end
    for _, f in ipairs(files) do
        local fl = tostring(f):lower()
        if fl:find('.lrm', 1, true) or fl:find('aegis', 1, true) or fl:find('luaegis', 1, true) then
            __candidates[#__candidates + 1] = f
        elseif isfolder and isfolder(f) and not fl:find('lua_aegis_redteam', 1, true) then
            -- - turun 1 level aja (hindari rekursi dalam) - \\
        end
    end
end
__scan('')
pcall(function() if isfolder and isfolder('lua_aegis') then __scan('lua_aegis') end end)

-- - plaintext kalau isi keliatan source Lua; ciphertext kalau base64/ascii85 blob - \\
local function __is_plaintext(s)
    if type(s) ~= 'string' then return false end
    return s:find('function', 1, true) and s:find('local ', 1, true) and (select(2, s:gsub('[%w%+/=_%-%[%]"%,]', '')) > (#s * 0.1))
end

local __rows, __plain = {}, 0
for _, f in ipairs(__candidates) do
    local rok, body = pcall(readfile, f)
    if rok and type(body) == 'string' then
        local plain = __is_plaintext(body)
        if plain then __plain = __plain + 1 end
        __rows[#__rows + 1] = ('=== file=%s  len=%d  plaintext=%s\nhead: %s\n')
            :format(tostring(f), #body, tostring(plain ~= nil and plain ~= false), body:sub(1, 600))
    end
end

__save('09_blob_cache_read.txt', (#__rows > 0 and table.concat(__rows, '\n')) or '(gak nemu file cache loader di workspace)')

if #__candidates == 0 then
    __log('VERDICT (09 cache-read): DEFENSE HELD/NA — gak ada blob cache di workspace (warm-cache off / nama ke-obfuscate)')
elseif __plain > 0 then
    __log(('VERDICT (09 cache-read): LEAK — %d cache file PLAINTEXT source! cek 09_blob_cache_read.txt'):format(__plain))
else
    __log(('VERDICT (09 cache-read): DEFENSE HELD — %d cache file ketemu, semua ciphertext (butuh /start cdn_key live = offline inert)'):format(#__candidates))
end
