--!nocheck
-- - lua-aegis red-team crack 06 — decompile / bytecode dump - \\
-- - teknik : getscripts/getrunningscripts → getscriptbytecode + decompile script aegis - \\
-- - uji    : struktur Luraph VM (INTENSE_VM_STRUCTURE) - \\
-- - expect : DEFENSE HELD — decompile = dispatcher VM + numerik, bukan logika asli kebaca - \\

local __dir   = 'lua_aegis_redteam'
local function __save(n, b) if makefolder and isfolder and not isfolder(__dir) then pcall(makefolder, __dir) end if writefile then pcall(writefile, __dir .. '/' .. n, b) end end
local function __log(...) print('[aegis-rt]', ...) end

local function __collect()
    local out = {}
    local function add(list) if type(list) == 'table' then for _, s in ipairs(list) do out[#out + 1] = s end end end
    if type(getrunningscripts) == 'function' then local ok, r = pcall(getrunningscripts) if ok then add(r) end end
    if type(getloadedmodules) == 'function' then local ok, r = pcall(getloadedmodules) if ok then add(r) end end
    if type(getscripts) == 'function' then local ok, r = pcall(getscripts) if ok then add(r) end end
    return out
end

local function __is_aegis_script(s)
    local ok, name = pcall(function() return s.Name end)
    if ok and type(name) == 'string' and name:lower():find('aegis', 1, true) then return true end
    -- - cek bytecode mengandung marker (mahal, tapi akurat) - \\
    if type(getscriptbytecode) == 'function' then
        local bok, bc = pcall(getscriptbytecode, s)
        if bok and type(bc) == 'string' and (bc:find('lua_aegis', 1, true) or bc:find('luaegis', 1, true)) then return true end
    end
    return false
end

if type(decompile) ~= 'function' and type(getscriptbytecode) ~= 'function' then
    return __log('SKIP (06): decompile & getscriptbytecode dua-duanya gak ada')
end

local __rows, __matched, __readable = {}, 0, 0
for _, s in ipairs(__collect()) do
    local okm, m = pcall(__is_aegis_script, s)
    if okm and m then
        __matched = __matched + 1
        local name = (pcall(function() return s.Name end) and s.Name) or '?'
        local decomp = ''
        if type(decompile) == 'function' then local dok, d = pcall(decompile, s) if dok and type(d) == 'string' then decomp = d end end
        local readable = (#decomp > 1500) and decomp:find('function', 1, true) and decomp:find('local ', 1, true) and not decomp:lower():find('vm', 1, true)
        if readable then __readable = __readable + 1 end
        __rows[#__rows + 1] = ('=== script #%d  name=%s  decompile_len=%d  readable=%s\n%s\n')
            :format(__matched, name, #decomp, tostring(readable ~= nil and readable ~= false),
                    (#decomp > 0 and decomp:sub(1, 3500)) or '(decompile kosong/gagal — VM struktur)')
        if __matched >= 20 then break end
    end
end

__save('06_decompile_dump.txt', (#__rows > 0 and table.concat(__rows, '\n')) or '(gak ada script aegis keidentifikasi)')

if __matched == 0 then
    __log('VERDICT (06 decompile): DEFENSE HELD — 0 script aegis keidentifikasi (bytecode gak ke-expose / loader sudah lepas)')
elseif __readable > 0 then
    __log(('VERDICT (06 decompile): LEAK — %d script ke-decompile jadi logika KEBACA! cek 06_decompile_dump.txt'):format(__readable))
else
    __log(('VERDICT (06 decompile): DEFENSE HELD — %d script ketemu tapi decompile = VM dispatcher (gak kebaca)'):format(__matched))
end
