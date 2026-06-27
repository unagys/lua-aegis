--!nocheck
-- - lua-aegis red-team crack 07 — WebSocket spy - \\
-- - teknik : hook WebSocket.connect, wrap Send + OnMessage buat log frame - \\
-- - uji    : ws upgrade di-gate ws_token dari /start; isi frame kontrol - \\
-- - expect : PARTIAL — protokol ws keliatan, tapi butuh sesi live; secret gak di-frame - \\
-- - PASANG SEBELUM loader biar nangkep koneksi ws pertama. - \\

local __dir   = 'lua_aegis_redteam'
local function __save(n, b) if makefolder and isfolder and not isfolder(__dir) then pcall(makefolder, __dir) end if writefile then pcall(writefile, __dir .. '/' .. n, b) end end
local function __log(...) print('[aegis-rt]', ...) end

if type(WebSocket) ~= 'table' or type(WebSocket.connect) ~= 'function' then
    return __log('SKIP (07): WebSocket.connect gak ada')
end
if type(hookfunction) ~= 'function' or type(newcclosure) ~= 'function' then
    return __log('SKIP (07): hookfunction/newcclosure gak ada')
end

local function __is_aegis(u) return type(u) == 'string' and (u:lower():find('aegis', 1, true) or u:lower():find('luaegis', 1, true) or u:lower():find('/ws', 1, true)) ~= nil end

local __rows, __frames, __token_seen = {}, 0, false
local function __rec(dir, url, msg)
    __frames = __frames + 1
    if type(msg) == 'string' and (msg:lower():find('ws_token', 1, true) or msg:lower():find('token', 1, true)) then __token_seen = true end
    __rows[#__rows + 1] = ('[%s] %s :: %s'):format(dir, tostring(url), type(msg) == 'string' and msg:sub(1, 800) or tostring(msg))
    __save('07_websocket_spy.txt', table.concat(__rows, '\n'))
end

local __orig
__orig = hookfunction(WebSocket.connect, newcclosure(function(url, ...)
    local sock = __orig(url, ...)
    if __is_aegis(url) and type(sock) == 'table' then
        __log('ws connect ke aegis: ' .. tostring(url))
        -- - wrap Send - \\
        local raw_send = sock.Send
        if type(raw_send) == 'function' then
            sock.Send = newcclosure(function(self, msg, ...) __rec('SEND', url, msg) return raw_send(self, msg, ...) end)
        end
        -- - tap OnMessage - \\
        if type(sock.OnMessage) == 'table' and type(sock.OnMessage.Connect) == 'function' then
            pcall(function() sock.OnMessage:Connect(function(msg) __rec('RECV', url, msg) end) end)
        end
    end
    return sock
end))
__log('hook WebSocket.connect kepasang')

task.spawn(function()
    task.wait(15)
    if __frames == 0 then
        __log('VERDICT (07 ws-spy): DEFENSE HELD/NA — 0 frame ws aegis (gak ada sesi ws / ws_token gate nutup upgrade)')
    elseif __token_seen then
        __log(('VERDICT (07 ws-spy): NOTE — %d frame, ada string token di frame. cek 07_websocket_spy.txt: token = per-sesi (bukan reusable secret), tapi pastiin gak ada key/source'):format(__frames))
    else
        __log(('VERDICT (07 ws-spy): PARTIAL — %d frame kontrol keliatan (protokol exposed), gak ada secret/source di frame'):format(__frames))
    end
end)
