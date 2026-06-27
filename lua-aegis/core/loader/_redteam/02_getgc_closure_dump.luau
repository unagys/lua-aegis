--!nocheck
-- - lua-aegis red-team crack 02 — getgc closure dump - \\
-- - teknik : getgc(true) scan → cari closure loader → getconstants/getupvalues/getproto + decompile - \\
-- - uji    : Luraph VM (konstanta divirtualisasi) + struktur anti-introspeksi - \\
-- - expect : DEFENSE HELD — dapet dispatcher VM + konstanta numerik, bukan string source kebaca - \\

local __dir   = 'lua_aegis_redteam'
local function __save(n, b) if makefolder and isfolder and not isfolder(__dir) then pcall(makefolder, __dir) end if writefile then pcall(writefile, __dir .. '/' .. n, b) end end
local function __log(...) print('[aegis-rt]', ...) end

if type(getgc) ~= 'function' then return __log('SKIP (02): getgc gak ada') end

-- - marker khas lua-aegis SAJA. SENGAJA spesifik: 'envelope'/'aegis'/'ak1' generik ke-collide - \\
-- - sama nama icon UI executor (mis. Opiumware: 'envelopeBadge...'), bikin false match. - \\
local __markers = { 'lua_aegis', 'luaegisinit', 'luaegis.net', '/api/v9/auth', 'Tampering Detected', '/scripts/v4/req' }
-- - source executor sendiri (bukan loader) — skip biar gak ke-flag konstanta UI executor - \\
local __exec_src = { 'opiumware', 'synapse', 'krampus', 'wave', 'delta', 'solara', 'executor' }
local function __is_exec_src(s) if type(s) ~= 'string' then return false end s = s:lower() for _, e in ipairs(__exec_src) do if s:find(e, 1, true) then return true end end return false end

local function __const_hits(fn)
    if type(debug) ~= 'table' or type(debug.getconstants) ~= 'function' then return nil end
    local ok, consts = pcall(debug.getconstants, fn)
    if not ok or type(consts) ~= 'table' then return nil end
    local hits = {}
    for _, c in ipairs(consts) do
        if type(c) == 'string' then
            for _, m in ipairs(__markers) do
                if c:find(m, 1, true) then hits[#hits + 1] = c break end
            end
        end
    end
    return hits, consts
end

local ok, objs = pcall(getgc, true)
if not ok or type(objs) ~= 'table' then return __log('SKIP (02): getgc gagal') end

local __matched, __readable_source, __dump = 0, 0, {}

for _, o in ipairs(objs) do
    if type(o) == 'function' then
        local info = {}
        if type(debug.getinfo) == 'function' then
            local iok, i = pcall(debug.getinfo, o)
            if iok and type(i) == 'table' then info = i end
        end
        -- - skip closure milik executor sendiri (source-nya executor) sebelum scan konstanta - \\
        local hits, consts = nil, nil
        if not __is_exec_src(info.short_src or info.source) then hits, consts = __const_hits(o) end
        if hits and #hits > 0 then
            __matched = __matched + 1
            local nconst = consts and #consts or 0
            local nup    = (debug.getupvalues and select(2, pcall(function() return #debug.getupvalues(o) end))) or 0

            -- - coba decompile closure: kalau balik source Luau beneran = leak - \\
            local decomp = ''
            if type(decompile) == 'function' then
                local dok, d = pcall(decompile, o)
                if dok and type(d) == 'string' then decomp = d end
            end
            -- - source kebaca = decompile panjang + ada keyword Lua, BUKAN cuma "VM"/garbage - \\
            local looks_source = (#decomp > 1200) and decomp:find('function', 1, true) and decomp:find('local', 1, true)
            if looks_source then __readable_source = __readable_source + 1 end

            __dump[#__dump + 1] = ('--- match #%d  src=%s  line=%s  nconst=%d  nup=%d  readable=%s\nmarker_consts: %s\n%s\n')
                :format(__matched, tostring(info.short_src or info.source), tostring(info.linedefined),
                        nconst, nup, tostring(looks_source),
                        table.concat(hits, ' | '):sub(1, 400),
                        looks_source and decomp:sub(1, 3000) or '(decompile = VM/garbage, di-skip)')
            if __matched >= 40 then break end       -- - cap biar gak ngebanjirin - \\
        end
    end
end

__save('02_getgc_closure_dump.txt', table.concat(__dump, '\n'))

if __matched == 0 then
    __log('VERDICT (02 getgc-dump): DEFENSE HELD — 0 closure loader keidentifikasi (konstanta gak ke-expose / ke-strip)')
elseif __readable_source > 0 then
    __log(('VERDICT (02 getgc-dump): LEAK — %d closure ke-decompile jadi SOURCE kebaca! cek 02_getgc_closure_dump.txt'):format(__readable_source))
else
    __log(('VERDICT (02 getgc-dump): DEFENSE HELD — %d closure ketemu tapi cuma VM/konstanta, gak ada source asli'):format(__matched))
end
