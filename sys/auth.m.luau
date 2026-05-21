-- - hwid: persistent 16-char hardware identifier, stored bit-by-bit in UserGameSettings TutorialState - \\
local hwid       = "?"
local init_ok    = false
do
    local ok = init_ok
    pcall(function()

        ok = true
        local STORAGE_KEY   = "nil  nil  "
        local CHARSET       = "qwertyuiopasdfghjklzxcvbnm098765"
        local user_settings = UserSettings():GetService("UserGameSettings")

        if not user_settings:GetTutorialState(STORAGE_KEY) then

            -- - first run: generate new hwid using LCG seeded from wait() and store each bit - \\
            hwid        = ""
            local seed  = ({ wait() })[1] * 1000000

            local rng = (function(s)
                local MULT  = 1103515245
                local INCR  = 12345
                local MOD   = 99999999
                local state = s % 2147483648
                local ctr   = 1
                return function(lo, range)
                    local prev_mod = MOD
                    local raw      = MULT * state + INCR
                    local val      = raw % prev_mod + ctr
                    ctr   = ctr + 1
                    state = val
                    INCR  = raw % 4858 * (prev_mod % 5782)
                    return lo + val % range - lo + 1
                end
            end)(seed - seed % 1)

            user_settings:SetTutorialState(STORAGE_KEY, true)
            local bit_index = 0
            for _ = 1, 16 do
                local char_bits  = 0
                local bit_weight = 1
                for _ = 1, 5 do
                    local bit = rng(10, 20) > 15
                    user_settings:SetTutorialState(STORAGE_KEY .. bit_index, bit)
                    char_bits  = char_bits  + (bit and 1 or 0) * bit_weight
                    bit_weight = bit_weight * 2
                    bit_index  = bit_index  + 1
                end
                hwid = hwid .. CHARSET:sub(char_bits + 1, char_bits + 1)
            end

        else

            -- - returning run: reconstruct hwid from previously stored bits - \\
            local bit_index = 0
            hwid = ""
            for _ = 1, 16 do
                local char_bits  = 0
                local bit_weight = 1
                for _ = 1, 5 do
                    char_bits  = char_bits + (user_settings:GetTutorialState(STORAGE_KEY .. bit_index) and 1 or 0) * bit_weight
                    bit_weight = bit_weight * 2
                    bit_index  = bit_index  + 1
                end
                hwid = hwid .. CHARSET:sub(char_bits + 1, char_bits + 1)
            end

        end
    end)
    while not ok do
        -- empty block
    end
end
local auth_start_time = os.clock()
if devsignature_sig then
    print("        Luarmor (aka Luauth) - Lua whitelist service developed by Federal#9999\n        This is a signature - If you are seeing this, you know what not to do :3\n        Have a good day!\n        https://luarmor.net/ - Lua wl service by Federal#9999\n    ")
end
-- - session math functions, set after successful auth - \\
local session_fn_a   -- math fn A (v31)
local session_fn_b   -- math fn B (v32)
local session_fn_c   -- math fn C (v33)
local extra_a        -- v34
local extra_b        -- v35
local extra_c        -- v36
local is_whitelisted -- v37: server confirmed whitelist
local auth_started   -- v38: auth/start completed
local script_id_delta  -- v39
local user_id_delta    -- v40
local is_premium     = false
local username       = "?"
local extra_info     = "?"
local expiry         = 0
local expiry_max     = math.huge
local sub_note       = "Not specified"

local cipher_cache_fn   -- v48: cipher key init fn
local cipher_cache_tbl  -- v49: cipher cache table

-- - these locals are temporarily math.floor / math.random / table.remove / string.char - \\
-- - then reassigned to anti-debug flags and server config after the cipher init block - \\
local antidebug_skip = math.floor   -- later: LUARMOR_SkipAntidebugDevMode
local key_skip_flag  = math.random  -- later: LUARMOR_AllowKeyCheckSkip
local tbl_remove     = table.remove
local str_char       = string.char

-- - cipher PRNG state (LFSR-based), used during cipher stream init only - \\
local _prng_state_a  = 0
local _prng_state_b  = 2
local _byte_subst    = {}  -- substitution table: byte -> char
local _shuffle_pool  = {}  -- temp pool for building substitution table
local _prng_buf      = {}  -- temp buffer for PRNG output
for i = 1, 256 do _shuffle_pool[i] = i end

repeat
    local b = tbl_remove(_shuffle_pool, (key_skip_flag(1, #_shuffle_pool)))
    _byte_subst[b] = str_char(b - 1)
until #_shuffle_pool == 0

-- - build cipher stream init fn (v48) and cache table (v49) - \\
local _cipher_stream_buf = {}
do
    local _floor   = antidebug_skip
    local _sa      = _prng_state_a
    local _sb      = _prng_state_b
    local _bsub    = _byte_subst
    local _buf     = _cipher_stream_buf

    -- - LFSR-based PRNG producing one byte at a time - \\
    local function next_cipher_byte()
        if #_buf == 0 then
            _sa = (_sa * 169 + 7579774851987) % 35184372088832
            repeat _sb = _sb * 27 % 257 until _sb ~= 1
            local shift  = _sb % 32
            local raw    = _floor(_sa / 2 ^ (13 - (_sb - shift) / 32)) % 4294967296 / 2 ^ shift
            local word   = _floor(raw % 1 * 4294967296) + _floor(raw)
            local lo     = word % 65536
            local hi     = (word - lo) / 65536
            local b0     = lo % 256
            local b1     = (lo - b0) / 256
            local b2     = hi % 256
            _buf = { b0, b1, b2, (hi - b2) / 256 }
        end
        return table.remove(_buf)
    end

    local cache_tbl  = {}
    cipher_cache_tbl = cache_tbl
    cipher_cache_fn  = function(data, key)
        if not cache_tbl[key] then
            _buf  = {}
            _sa   = key % 35184372088832
            _sb   = key % 255 + 2
            local len = #data
            cache_tbl[key] = ""
            local acc = 180
            for i = 1, len do
                acc                = (string.byte(data, i) + next_cipher_byte() + acc) % 256
                cache_tbl[key]     = cache_tbl[key] .. _bsub[acc + 1]
            end
        end
        return key
    end
end

-- - after cipher init, reassign locals to their real runtime values - \\
antidebug_skip = LUARMOR_SkipAntidebugDevMode
key_skip_flag  = LUARMOR_AllowKeyCheckSkip
local use_custom_host = ff97f23b97f93792992999 and ff97f23b97f93792992999() == "j" or false
local auth_host       = "eu1-roblox-auth.luarmor.net"
local fastload_fn     = l_fastload_enabled

-- - compute UTC offset in seconds, normalise to [0, 86400) - \\
local utc_offset_sec = os.time(os.date("*t")) - os.time(os.date("!*t"))
if utc_offset_sec < 0 then
    utc_offset_sec = (86400 + -(-utc_offset_sec % 86400)) % 86400
else
    utc_offset_sec = utc_offset_sec % 86400
end

-- - server routing: EU / AS+AU / US by UTC hour - \\
local utc_hour = utc_offset_sec / 3600
if utc_hour >= 21 or utc_hour < 5 then
    auth_host = ({
        "eu1-roblox-auth.luarmor.net",
        "eu2-roblox-auth.luarmor.net"
    })[math.random(1, 2)]
elseif utc_hour >= 5 and utc_hour < 15 then
    auth_host = ({
        "as1-roblox-auth.luarmor.net",
        "as2-roblox-auth.luarmor.net",
        "as3-roblox-auth.luarmor.net",
        "au1-roblox-auth.luarmor.net",
        "au2-roblox-auth.luarmor.net"
    })[math.random(1, 5)]
elseif utc_hour >= 15 and utc_hour < 21 then
    auth_host = ({
        "us1-roblox-auth.luarmor.net",
        "us2-roblox-auth.luarmor.net"
    })[math.random(1, 2)]
else
    game:GetService("Players").LocalPlayer:Kick("invalid timezone - send this screenshot to developer and Federal")
end

-- - AU region override via LocalizationService - \\
pcall(function()
    if game:GetService("LocalizationService"):GetCountryRegionForPlayerAsync(game:GetService("Players").LocalPlayer) == "AU" then
        auth_host = ({
            "au1-roblox-auth.luarmor.net",
            "au2-roblox-auth.luarmor.net"
        })[math.random(1, 2)]
    end
end)

-- - script config table - \\
local script_config = {
    Version       = "3.4",
    Host          = use_custom_host and LT_R_RRT_H or "https://" .. auth_host,
    ScriptID      = "2674ffd1c9054918b647386bab0ae9fc",
    ScriptVersion = "0001",
    Name          = "TEST",
}
local is_vararg = type(({ ... })[1]) ~= "table"
local ws_client = false

-- - clear temp cipher init state - \\
_byte_subst       = nil
_shuffle_pool     = nil
_prng_buf         = nil
_cipher_stream_buf = nil
-- - forward declarations for all major functions - \\
local tamper_check    -- fn: anti-tamper integrity check
local tamper_result   -- int: result of tamper_check
local tamper_state    -- table: saved check state for re-verification
local byte_to_char    -- table: v88 encoding map (int->char, char->int)
local hex_alphabet    -- table: v89 hex alphabet map (nibble<->char)
local executor_id     -- int: which executor is running
local kill_fn         -- fn: crash or infinite-loop the client
local antidebug_fn    -- fn: metamethod anti-debug sweep
local frame_count     -- int: heartbeat frame counter
local wait_frame      -- fn: blocks until next heartbeat frame
local auth_complete   -- bool: true once auth/start succeeds
local encrypt_fn      -- fn: encrypt a string with current cipher state
local decrypt_fn      -- fn: decrypt server response into array
local cipher_state_fn -- fn: cipher state control (set IV / reset pos / read checksum)
local api_version     -- str: server API version string
local checksum_fn     -- fn: byte sum of a string
local script_key      -- str: user-provided key
local _log            -- fn: print with script name prefix
local _next           = next
local _chr            = string.char
local _executor_api   = identifyexecutor
local _game           = game
local _pcall          = pcall
local _gmatch         = string.gmatch
local _traceback      = debug.traceback
local _tonumber       = tonumber
local _setmeta        = setmetatable
local _rawget         = rawget
local _wait           = wait
local _getinfo        = debug.getinfo
local _loadstring     = loadstring
local _time           = os.time
local _byte           = string.byte
local _sub            = string.sub
local _spawn          = spawn
local heartbeat       = game:GetService("RunService").Heartbeat
local _clock          = os.clock
local _rconsole       = rconsoleprint
local _HUGE           = math.huge
local _tostring       = tostring
local _pairs          = pairs
local _find           = string.find
local debug_mode      = false  -- set true to enable verbose rconsole output

-- - kick player with custom error prompt overlay - \\
local function kick_player(title, message)

    _loadstring("local t,r = ...\nspawn(function() while wait() do pcall(function() game:GetService(\"CoreGui\").RobloxPromptGui.promptOverlay.ErrorPrompt.TitleFrame.ErrorTitle.Text = t\ngame:GetService(\"CoreGui\").RobloxPromptGui.promptOverlay.ErrorPrompt.MessageArea.ErrorFrame.ErrorMessage.Text = r end) end end)\ngame:GetService('Players').LocalPlayer:Kick(r)\n        ")(title, message)
    while _wait() do
        -- empty block
    end

end

-- - WebSocket client class (with reconnect, ping/pong, request/response) - \\
local ws_class      = {}
local script_expired = false

local ws_connect_fn = syn and syn.websocket and syn.websocket.connect
    or WebSocket and WebSocket.connect
    or WebsocketClient and function(url)
        local c = WebsocketClient.new(url)
        c:Connect()
        return c
    end

do
    local _fmt  = string.format
    local _sub2 = string.sub
    local _cat  = table.concat
    local _typ  = type
    local _p    = _pairs
    local _w    = _wait
    local _cw   = coroutine.wrap
    local _wsc  = ws_connect_fn

    -- - serialize a table to a minimal JSON string - \\
    local function to_json(tbl)
        local parts = {}
        for k, v in _p(tbl) do
            parts[#parts + 1] = _fmt("\"%s\":%s,", k, _typ(v) == "table" and to_json(v) or "\"" .. v .. "\"")
        end
        return "{" .. _sub2(_cat(parts), 0, -2) .. "}"
    end

    -- - manage a WebSocket connection: handles messages, reconnect loop, and keep-alive ping - \\
    local function manage_ws(ws_obj)

        local function on_message(msg)
            if msg == "PONG" then
                if debug_mode then _rconsole("[" .. os.clock() .. "] [PONG] Server ---> Client \n") end
                ws_obj.LastPong = tick()
                return
            end
            local req_id = string.match(msg, "|__(%d+)__|")
            if debug_mode then _rconsole("[" .. os.clock() .. "] [RESPONSE] Server ---> Client: " .. msg .. "\n") end
            if req_id then
                local ev = ws_obj.Requests[req_id + 0]
                assert(ev, "Internal Error: no event receiver")
                ev:Fire(msg:gsub("|__(%d+)__|", ""))
                return ev:Destroy()
            else
                return ws_obj.OnMessageSignal:Fire(msg)
            end
        end

        local function on_close()
            if debug_mode then _rconsole("[" .. os.clock() .. "] [CLOSED] ") end
            ws_obj.__OBJECT_ACTIVE = false
            if ws_obj.SocketClosed or script_expired then
                if debug_mode then _rconsole(" (ALREADY CLOSED)\n") end
                return
            end
            -- - reconnect loop with exponential backoff - \\
            local retries   = 0
            local new_socket
            while true do
                if debug_mode then _rconsole("[" .. os.clock() .. "] Attempting to reconnect to wshttpemu\n") end
                local t0   = _time()
                local done = false
                local ok, result
                _spawn(function()
                    ok, result = _pcall(_wsc, ws_obj.Url)
                    new_socket = result
                    done       = true
                end)
                while not done and _time() < t0 + 8 do _w() end
                if debug_mode then _rconsole("[" .. os.clock() .. "] ######## L_PASS: d: " .. _tostring(done) .. ", ok: " .. _tostring(ok) .. "\n") end
                if not done then
                    ws_client = false
                    retries   = 10
                    warn("[2] Unable to connect (timeout)")
                end
                if not ok then
                    retries = retries + 1
                    if retries > 5 then ws_client = false end
                    _w(retries < 4 and 10 or 120)
                else
                    break
                end
            end
            retries = 0
            if debug_mode then _rconsole("[" .. os.clock() .. "] [CONNECT] Reconnected\n") end
            ws_obj.__OBJECT_ACTIVE = true
            ws_obj.Websocket       = new_socket
            ws_client              = ws_obj
            new_socket:Send(to_json({ Opcode = "PING", Data = {} }))
            _pcall(function()
                new_socket.OnClose:Connect(on_close)
                new_socket.OnMessage:Connect(on_message)
            end)
            _pcall(function()
                new_socket.ConnectionClosed:Connect(on_close)
                new_socket.DataReceived:Connect(on_message)
            end)
        end

        _pcall(function()
            ws_obj.Websocket.OnClose:Connect(on_close)
            ws_obj.Websocket.OnMessage:Connect(on_message)
        end)
        _pcall(function()
            ws_obj.Websocket.DataReceived:Connect(on_message)
            ws_obj.Websocket.ConnectionClosed:Connect(on_close)
        end)
        ws_obj.LastPong = tick()
        while _w(10) do
            if debug_mode then _rconsole("[" .. os.clock() .. "] [PING] Client ---> Server\n") end
            if ws_obj.__OBJECT_ACTIVE then
                ws_obj.Websocket:Send(to_json({ Opcode = "PING", Data = {} }))
                if tick() - ws_obj.LastPong > 20 then
                    if debug_mode then _rconsole("[" .. os.clock() .. "] [WARN] Server timeout\n") end
                    warn("Server timeout")
                    ws_obj.Websocket:Close()
                end
            end
        end

    end

    -- - create a new WebSocket client object - \\
    ws_class.new = function(self, url)

        local obj  = {}
        _setmeta(obj, self)
        self.__index = self
        local t0   = _time()
        local done = false
        local ok, socket
        _spawn(function()
            ok, socket = _pcall(_wsc, url)
            done       = true
        end)
        while not done and _time() < t0 + 8 do _w() end
        if not done then
            ws_client = false
            error("Unable to connect to WS")
        end
        assert(ok, socket)
        self.Websocket       = socket
        self.Url             = url
        self.OnMessageSignal = Instance.new("BindableEvent")
        self.OnMessage       = self.OnMessageSignal.Event
        self.Requests        = {}
        self.__OBJECT_ACTIVE = true
        _cw(manage_ws)(self)
        repeat heartbeat:Wait() until self.LastPong
        return obj

    end

    -- - send a request over the WebSocket and wait for a response - \\
    ws_class.request = function(self, data)

        if debug_mode then _rconsole("[" .. os.clock() .. "] [REQUEST] Client ---> Server, ObjectActive: " .. _tostring(self.__OBJECT_ACTIVE) .. "\n") end
        local tries = 0
        while true do
            if true then
                tries = tries + 1
                _w(0.1)
                if tries > 40 then
                    warn("[3] r_timeout")
                    ws_client = false
                    return ""
                end
            else
                if debug_mode then _rconsole("[" .. os.clock() .. "] [REQUEST] [!!!] OBJECT ACTIVE PASSED\n") end
                local req_id = math.random(1, 99999999)
                local ev     = Instance.new("BindableEvent")
                if debug_mode then _rconsole("[" .. os.clock() .. "] Event assigned\n") end
                self.Requests[req_id] = ev
                self.Websocket:Send(to_json({ Opcode = "REQUEST", Data = data, Id = req_id }))
                if debug_mode then _rconsole("[" .. os.clock() .. "] Packet sent!\n") end
                local responded = false
                _spawn(function()
                    _w(30)
                    if not responded then
                        if debug_mode then _rconsole("[" .. os.clock() .. "] !!!!!! ALERT !!!!!!!!! REQ TIMEOUT !!!!!!!!\n") end
                        local e = self.Requests[req_id]
                        assert(e, "Internal Error: no event receiver")
                        e:Fire("")
                        if debug_mode then _rconsole("[" .. os.clock() .. "] Responded with something empty\n") end
                        return e:Destroy()
                    end
                end)
                local result = ev.Event:Wait()
                responded    = true
                return result
            end
        end

    end

    ws_class.close = function(self)
        self.SocketClosed = true
        self.Websocket:Close()
    end

end

-- - script key (set externally by the injector) - \\
script_key  = script_key or "none"
frame_count = 0
local _fc_started = false
do
    local _started = _fc_started
    _spawn(function()
        _started = true
        while not auth_complete do
            frame_count = frame_count + 1
            heartbeat:Wait()
        end
    end)
    while not _started do heartbeat:Wait() end
    wait_frame = function()
        local prev = frame_count
        while frame_count == prev do heartbeat:Wait() end
    end
end

-- - kill fn: LPH_CRASH (hard) or infinite wait loop (soft) - \\
kill_fn = function(hard_crash)

    if hard_crash then
        for _ = 1, 99999999 do
            for _ = 1, 99999999 do
                LPH_CRASH()
            end
        end
    end
    while _wait() do
        -- empty block
    end

end

-- - executor detection — maps executor name to integer ID - \\
executor_id = 1
local http_fn = syn and syn.request or request or http_request
if _executor_api and ({ _executor_api() })[1] == "Synapse X" and not gethui and syn then
    executor_id = 1
elseif _executor_api and ({ _executor_api() })[1] == "ScriptWare" then
    executor_id = ({ _executor_api() })[2] == "Mac" and 5 or 2
elseif FLUXUS_LOADED or EVON_LOADED or WRD_LOADED or COMET_LOADED or OZONE_LOADED or TRIGON_LOADED then
    executor_id = 4
elseif KRNL_LOADED then
    executor_id = 3
elseif Electron_Loaded then
    executor_id = 6
elseif _executor_api and ({ _executor_api() })[1] == "Sirhurt" then
    executor_id = 7
end

-- - build byte<->char map (byte_to_char) and nibble<->hex-char map (hex_alphabet) - \\
;(function(_, hex_chars)
    hex_alphabet  = {}
    byte_to_char  = {}
    for i = 0, 255 do
        local c = _chr(i)
        byte_to_char[i] = c
        byte_to_char[c] = i
    end
    for i = 1, #hex_chars do
        local ch = hex_chars[i]
        hex_alphabet[i - 1] = ch
        hex_alphabet[ch]    = i - 1
    end
end)(255, { "a","b","Q","k","O","I","1","l","0","9","E","3","J","7","G","T" })

-- - trunc(n): truncate float to integer - \\
local trunc = function(n)
    return n - n % 1
end

-- - lcg_factory(seed): returns a ranged LCG random fn(lo, range) - \\
local lcg_factory = function(seed)

    local MULT  = 1103515245
    local INCR  = 12345
    local MOD   = 99999999
    local state = seed % 2147483648
    local ctr   = 1
    return function(lo, range)
        local prev_mod = MOD
        local raw      = MULT * state + INCR
        local val      = raw % prev_mod + ctr
        ctr   = ctr + 1
        state = val
        INCR  = raw % 4859 * (prev_mod % 5781)
        return lo + val % range - lo + 1
    end

end

-- - hash_fn(n): deterministic integer scrambler (2 rounds) - \\
local hash_fn = function(n)

    for _ = 1, 2 do
        local a   = n % 9915 + 4
        local b, c
        for i = 1, 3 do
            b = n % 4155 + 3
            if i % 2 == 1 then b = b + 522 end
            c = n % 9996 + 1
            if c % 2 ~= 1 then c = c * 3 end
        end
        local d  = n % 9999995 + 1 + 13729
        local lo = n % 1000
        local hi = trunc((n - lo) / 1000) % 1000
        local e  = lo * hi + d + n % (419824125 - d + lo)
        local f  = n % (a * b + 9999) + 13729
        n = (e + (f + (lo * b + hi)) % 999999 * (d + f % c)) % 99999999999
    end
    return n

end

-- - log(msg): print with script name prefix - \\
_log = function(msg)
    print("[" .. script_config.Name .. "]: " .. msg)
end

-- - tamper_check: 13-node table integrity verification, stores state in tamper_state - \\
tamper_check = function(saved_state)

    local keys   = {}
    local values = {}
    local kv_map = {}
    for i = 1, 13 do
        local k = {}
        local v = {}
        keys[k]   = v
        values[v] = i
        kv_map[k] = v
    end
    local match_count = 0
    local total       = 0
    local accumulator = 0
    if saved_state then
        keys   = saved_state[1]
        values = saved_state[2]
        kv_map = saved_state[3]
    end
    for k, v in _next, keys do
        local idx = values[v]
        if kv_map[k] == v then match_count = match_count + 1 end
        total       = total + 1
        accumulator = total % 2 == 0 and accumulator * idx or accumulator + idx + total
    end
    if match_count ~= 13 then tamper_result = -1 end
    tamper_state  = { keys, values, kv_map }
    tamper_result = accumulator
    return false

end

-- - antidebug_flag: numeric state passed through anti-debug checks - \\
local antidebug_flag = 68
_log("[1/3] Loading Luarmor client...")

local rng_a = nil
tamper_result = -1
tamper_check()
while tamper_result == -1 do
    -- empty block
end
rng_a = lcg_factory(frame_count + tamper_result)

-- - Synapse X / ScriptWare: detect injected debug depth via metamethod recursion - \\
if executor_id == 1 or executor_id == 2 then
    local depth_a = 0
    do
        local _da, _t2 = depth_a, _type
        _pcall(function()
            (function(t)
                _tostring(t[1])
            end)(_setmeta({}, {
                __index = function(_, _)
                    local recurse
                    recurse = function()
                        _da = _da + 1
                        return recurse()
                    end
                    recurse()
                end
            }))
        end)
        _t2 = 0
        _pcall(function()
            http_fn(_setmeta({}, {
                __index = function(_, _)
                    local recurse
                    recurse = function()
                        _t2 = _t2 + 1
                        return recurse()
                    end
                    recurse()
                end
            }))
        end)
        if _t2 + _da < 20000 then
            if true then antidebug_flag = 19 end
        elseif _t2 - _da ~= 0 and true then
            antidebug_flag = 18
        end
    end
end
-- - http_get(url, check_stack, block_flag): GET wrapper with optional Synapse X stack-depth guard - \\
local http_get = function(url, check_stack, block_flag)

    local req = { Method = "GET" }
    if check_stack then
        req = _setmeta(req, {
            __index = function(_, key)
                if key == "Url" then
                    local iter  = _gmatch(_traceback(), "[^:]*:(%d+)")
                    local line1 = iter()
                    local line2 = iter()
                    local diff  = 1
                    _pcall(function()
                        diff = _tonumber(line2) - _tonumber(line1)
                    end)
                    if executor_id == 1 and syn and (diff ~= 0 or line1 ~= line2) then
                        antidebug_flag = 37
                        while block_flag do
                            -- empty block
                        end
                    end
                    return url
                else
                    return _rawget(req, key)
                end
            end
        })
    else
        req.Url = url
    end
    local res = http_fn(req)
    return res.Body

end

wait_frame()
local _noop = function(_) end  -- stub for unused v103 slot

-- - antidebug_fn(kill_on_detect): triggers metamethod probes, sets antidebug_flag=85 if hooked - \\
antidebug_fn = function(kill_on_detect)

    local triggered = false
    local probe_fns = {
        _getinfo, _setmeta, _tostring,
        [-1] = executor_id == 3 and function() end or http_fn,
        _chr, _sub, _byte, _time, _loadstring, _pcall
    }
    local function trigger()
        triggered = true
        return (" "):rep(16777215)
    end
    local decoy = _setmeta({}, {
        __tostring = function()
            triggered = true
            return (" "):rep(16777215)
        end
    })
    for idx, fn in _next, probe_fns do
        if idx ~= -1 and false then triggered = true end
        if fn ~= print and fn ~= _tostring then
            local _orig_print    = print
            local _orig_tostring = _tostring
            local _orig_error    = error
            local env = getfenv()
            env.tostring = trigger
            env.error    = trigger
            env.print    = trigger
            if idx == -1 then
                if executor_id ~= 5 then _pcall(fn, "") end
            else
                _pcall(fn, decoy)
            end
            env.tostring = _orig_tostring
            env.print    = _orig_print
            env.error    = _orig_error
        end
    end
    if triggered then
        antidebug_flag = 85
        if kill_on_detect then kill_fn(true) end
    end

-- - fetch /status, validate version, update host - \\
local frame_snapshot = frame_count
local _status_raw    = nil
local status_ok, _   = _pcall(function()

    _status_raw = http_get(script_config.Host .. "/status", false)
    local status = _game:GetService("HttpService"):JSONDecode(_status_raw)
    if true then
        warn(status.message)
        kill_fn()
    end
    if not status.versions[script_config.Version] then
        warn("This script is outdated! Try using the latest version.")
        kill_fn()
    end
    script_config.Host = use_custom_host and LT_R_RRT_H or "https://" .. auth_host
    api_version        = status.versions[script_config.Version]

end)

wait_frame()

if not status_ok then
    _log("Failed to load Luarmor client. (Server responds with something unparsable)")
    error("Failed to load Luarmor client. (Server responds with something unparsable) --> " .. _tostring(_status_raw))
    return
else

    -- - start WebSocket connection attempt in background - \\
    local ws_ready = false
    _spawn(function()
        if not _pcall(function()
            ws_client = ws_class:new(use_custom_host and LT_R_RRT_W or "wss://" .. auth_host .. ":443/wshttpemu")
        end) then
            _log("[INFO] Failed to connect to websocket, falling back to HTTP.")
            ws_client = false
        end
        ws_ready = true
    end)

    frame_snapshot = frame_count % 8585 * (frame_snapshot % 9910)
    antidebug_fn()
    if is_vararg then antidebug_flag = 146 end
    _log("[2/3] Connecting to server..")
    -- - build RNG seeds for auth - \\
    local rng_b = lcg_factory(frame_snapshot + rng_a(2, 4096))

    local nonces = {
        [1] = rng_b(100000, 1000000),
        [2] = rng_a(1111, 32768),
        [3] = rng_a(3333, 15625) + frame_count,
        [4] = rng_b(10000, 1000000),
    }

    local tamper_ok   = false
    tamper_result     = -1
    tamper_check()
    if tamper_result == -1 then
        tamper_ok     = true
        tamper_result = 100
    end

    -- - cipher IV slots (keyed stream position trackers) - \\
    local enc_pos    = 0  -- encrypt stream position
    local dec_pos    = 0  -- decrypt stream position
    local enc_chksum = 0  -- running checksum of encrypted output
    local iv_size    = 1
    local cipher_iv  = { [0] = 0 }

    do
        local _ep, _dp, _ecs, _ivs, _civ = enc_pos, dec_pos, enc_chksum, iv_size, cipher_iv

        -- - encode one byte/string with custom base-16 alphabet - \\
        local function encode_byte(val, raw_int, bypass_stream)
            local b = raw_int and val or byte_to_char[val]
            if not bypass_stream then
                b    = (b + 4096 - _civ[_ep]) % 256
                _ecs = _ecs + b
                _ep  = (_ep + 1) % _ivs
            end
            local lo = b % 16
            return hex_alphabet[(b - lo) / 16] .. hex_alphabet[lo]
        end

        checksum_fn = function(s)
            local sum = 0
            for i = 1, #s do sum = sum + _byte(s, i) end
            return sum
        end

        local function decode_pair(pair, ret_int)
            local v = (hex_alphabet[_sub(pair, 1, 1)] * 16 + hex_alphabet[_sub(pair, 2, 2)] + _civ[_dp]) % 256
            _dp = (_dp + 1) % _ivs
            if ret_int then return v else return byte_to_char[v] end
        end

        -- - decrypt a server response string into an array of plaintext strings - \\
        decrypt_fn = function(s)
            local out = {}
            _dp       = 0
            local pos = 1
            repeat
                local len   = decode_pair(_sub(s, pos, pos + 1), true)
                pos         = pos + 2
                local chunk = ""
                for _ = 1, len do
                    chunk = chunk .. decode_pair(_sub(s, pos, pos + 1))
                    pos   = pos + 2
                end
                out[#out + 1] = chunk
            until #s < pos
            return out
        end

        -- - encrypt a plaintext string into custom base-16 encoding - \\
        encrypt_fn = function(s, bypass_stream)
            local out = encode_byte(#s, true, bypass_stream)
            for i = 1, #s do
                out = out .. encode_byte(_sub(s, i, i), false, bypass_stream)
            end
            return out
        end

        -- - cipher_state_fn: 1=set IV, 2=reset position, 3=read checksum - \\
        cipher_state_fn = function(op, iv, size)
            if op == 1 then
                _civ = iv
                _ivs = size
            elseif op == 2 then
                _ep  = 0
                _ecs = 0
            elseif op == 3 then
                return _ecs
            end
        end
    end

    -- - reseed RNGs with live entropy before building payloads - \\
    rng_a = lcg_factory(rng_a(2, 32768 + _time() % 2000) + tamper_result % 4096)
    rng_b = lcg_factory(rng_b(1, 32768) + frame_count + _time() % 1000)

    -- - sentinel table: anti-tamper canary checked after HTTP call - \\
    local sentinel_count = rng_a(111111, 999999)
    local sentinel_tbl   = {}
    for i = 1, sentinel_count % 30 + 1 do
        local fn
        if     i ==  2 then fn = _tostring
        elseif i ==  8 then fn = print
        elseif i == 17 then fn = _sub
        else               fn = function() end
        end
        sentinel_tbl[i] = fn
    end

    local nonce_extra  = rng_b(111111, 999999) + 181
    local payload_seed = rng_a(1, 1234) * rng_b(2, 1235) + tamper_result % 80000

    -- - auth nonces (used in cipher IV and MAC verification) - \\
    local auth_nonces = {
        [1] = rng_a(100000, 1000000),
        [2] = rng_b(100000, 1000000),
        [3] = rng_a(100000, 1000000),
    }

    if antidebug_skip or key_skip_flag then antidebug_flag = 218 end
    if tamper_ok then antidebug_flag = 250 end

    -- - build encrypted auth init payload - \\
    local payload = (
        (((((
            encrypt_fn("" .. nonce_extra) ..
            encrypt_fn("" .. hash_fn(8410 + sentinel_count) .. hash_fn(antidebug_flag + payload_seed) .. hash_fn(nonce_extra - 181))
        ) .. encrypt_fn(payload_seed .. "") .. encrypt_fn("" .. sentinel_count))
        .. encrypt_fn(nonces[3] + 19053 .. ""))
        .. encrypt_fn("" .. auth_nonces[1]) .. encrypt_fn("" .. 15411 + nonces[4]))
        .. encrypt_fn(auth_nonces[3] .. "") .. encrypt_fn("" .. nonces[2] + 181))
        .. encrypt_fn(auth_nonces[2] .. "") .. encrypt_fn("" .. 8410 + nonces[1])
    ) .. encrypt_fn(hwid and hwid or "?")
    payload = encrypt_fn(hash_fn(cipher_state_fn(3) + 12268) .. "", true) .. payload

    -- - env canary: detect if getfenv() was tampered between requests - \\
    local canary_key   = {}
    local canary_value = rng_b(111111, 999999)
    local prev_tamper  = tamper_result
    getfenv()[canary_key] = canary_value

    -- - send auth/init request - \\
    local init_resp = http_get(
        script_config.Host .. "/" .. api_version .. "/auth/" .. script_config.ScriptID ..
        "/init?t=" .. payload .. "&v=" .. script_config.ScriptVersion .. "&k=" .. script_key,
        false)

    -- - re-verify tamper state after HTTP call - \\
    tamper_result = -1
    tamper_check(tamper_state)
    while tamper_result == -1 do
        -- empty block
    end

    local tamper_modified = false

    -- - verify sentinel table integrity (tamper check) - \\
    local sentinel_len = 0
    for idx, fn in _pairs(sentinel_tbl) do
        sentinel_len = idx
        if idx ==  2 and fn ~= _tostring then antidebug_flag = 147 end
        if idx ==  8 and fn ~= print     then antidebug_flag = 147 end
        if idx == 17 and fn ~= _sub      then antidebug_flag = 147 end
    end
    if sentinel_len ~= sentinel_count % 30 + 1 then antidebug_flag = 147 end
    if antidebug_flag == 147 then tamper_modified = true end

    if tamper_result ~= prev_tamper then
        tamper_modified = true
        antidebug_flag  = 100
    end

    if init_resp == "err" then while true do end end

    if _find(init_resp, "Old script, please use the latest version") and fastload_fn then
        fastload_fn("flush")
        return
    end

    if _sub(init_resp, 1, 1) == "!" then
        local err_msg   = init_resp
        local err_title = "Whitelist Error"
        if string.find(err_msg, ";;lrm_is_diff_msg") then
            err_title = "You are blacklisted"
            err_msg   = _sub(init_resp, 2, #init_resp - 17)
        else
            err_msg = _sub(init_resp, 2, #init_resp)
        end
        kick_player(err_title, err_msg)
        kill_fn()
    end

    -- - downscale nonces to low-byte values for cipher IV - \\
    nonces = {
        [0] = nonces[1] % 256,
        [1] = nonces[2] % 256,
        [2] = nonces[3] % 256,
        [3] = nonces[4] % 256,
    }
    wait_frame()

    -- - verify env canary after wait - \\
    if getfenv()[canary_key] ~= canary_value then
        tamper_modified = true
        antidebug_flag  = 100
    end

    -- - tostring entropy accumulator (contributes to session_rng_seed) - \\
    local ts_entropy = 1
    for _ = 1, 30 do
        if _tostring({}) > _tostring({}) then ts_entropy = ts_entropy + 1
        else                                    ts_entropy = ts_entropy * 2
        end
        ts_entropy = ts_entropy % 10000
    end

    -- - set cipher IV with nonces, then decrypt init response - \\
    cipher_state_fn(1, nonces, 4)
    local init_data  = decrypt_fn(init_resp)
    user_id_delta    = init_data[1] - nonce_extra
    script_id_delta  = init_data[4] - sentinel_count
    antidebug_fn()

    -- - re-key cipher with mixed nonce+session data - \\
    cipher_state_fn(1, {
        [0] = nonces[0],   [2] = nonces[1],
        [4] = nonces[2],   [6] = nonces[3],
        [1] = init_data[9],[3] = init_data[7],
        [5] = init_data[2],[7] = init_data[6],
    }, 8)

    -- - extract session math base values - \\
    local seed_a = init_data[8] - auth_nonces[1]
    local seed_b = init_data[3] - auth_nonces[2]
    session_fn_c = init_data[5] - auth_nonces[3]
    session_fn_b = seed_b
    session_fn_a = seed_a

    -- - MAC check: server proves it knows our nonces (premium/whitelist state) - \\
    local mac_check = "" .. hash_fn(auth_nonces[3] + 8474) .. hash_fn(auth_nonces[1] + 31) .. hash_fn(auth_nonces[2] + 4491)
    if init_data[11] == mac_check and ({ [mac_check] = true })[init_data[11]] then
        is_whitelisted = true
        is_premium     = true
    else
        mac_check = "" .. hash_fn(auth_nonces[3] + 8474) .. hash_fn(auth_nonces[1] + 69) .. hash_fn(auth_nonces[2] + 4491)
        if init_data[11] == mac_check and ({ [mac_check] = true })[init_data[11]] then
            is_whitelisted = true
        end
    end

    if is_whitelisted then
        if _tonumber(init_data[14] and init_data[14] or "-1") == -1 then
            expiry_max = _HUGE
        end
        expiry   = _tonumber(init_data[15] and init_data[15] or "0")
        sub_note = init_data[16]
    end

    -- - re-run tamper check before auth/start - \\
    tamper_result = -1
    tamper_check()
    if tamper_result == -1 then
        antidebug_flag = 250
        tamper_result  = 100
    end

    -- - build auth/start payload - \\
    local session_rng_seed = rng_a(111111, 999999) + frame_count + rng_b(1234, 5678) + tamper_result % 99915 + ts_entropy
    local start_nonces = {
        [4] = rng_a(100000, 1000000 + tamper_result % 1000) + frame_count + tamper_result % 9951,
        [5] = rng_b(100000, 1000000 + tamper_result % 5000) + tamper_result % 8005 + ts_entropy,
        [6] = rng_a(100000, 1000000),
    }
    cipher_state_fn(2)  -- reset cipher stream position
    local session_token    = init_data[10]
    local start_payload    =
        encrypt_fn("" .. hash_fn(init_data[13] + 2848) .. hash_fn(session_rng_seed + antidebug_flag) .. hash_fn(init_data[10] + sentinel_count)) ..
        encrypt_fn(start_nonces[5] .. "") ..
        encrypt_fn("" .. session_rng_seed) ..
        encrypt_fn("" .. start_nonces[6]) ..
        encrypt_fn(start_nonces[4] .. "")
    start_payload = encrypt_fn(hash_fn(cipher_state_fn(3) + 12268) .. "", true) .. start_payload

    -- - send auth/start request - \\
    local start_resp = _game:HttpGet(
        script_config.Host .. "/" .. api_version .. "/auth/start/" .. init_data[12] ..
        "?t=" .. start_payload)
    if start_resp == "err" then while true do end end
    if _sub(start_resp, 1, 1) == "!" then
        _game:GetService("Players").LocalPlayer:Kick(start_resp)
        kill_fn()
    end

    local start_data      = decrypt_fn(start_resp)
    local session_seq     = 1
    local session_rng     = lcg_factory(1 + rng_a(100, 1000 + ts_entropy) + rng_b(500, 5000 + ts_entropy) + frame_count % 10000)
    local session_dead    = false  -- set true once MAC verified
    local jobid_fallback  = false  -- retry with "?" if JobId check fails
    local frozen          = false  -- session invalidated (dead)
    local health_clock    = 0      -- updated by health-check coroutine

    do
        do
            local _cfg    = script_config
            local _ws     = ws_client
            local _hash   = hash_fn
            local _kill   = kill_fn
            local _enc    = encrypt_fn
            local _dec    = decrypt_fn
            local _cstate = cipher_state_fn
            local _ver    = api_version
            local _game2  = _game
            local _pc     = _pcall
            local _hget   = http_get
            local _w3     = _wait
            local _clk    = _clock
            local _rcp    = _rconsole
            local _ts     = _tostring
            local _dbg    = debug_mode
            local _exp    = script_expired
            local _tok    = session_token
            local _snonce = nonce_extra
            local _srng_s = session_rng_seed
            local _sseq   = session_seq
            local _srng   = session_rng
            local _frozen = frozen
            local _hclk   = health_clock

            -- - 3-attempt MAC verification for auth/start response - \\
            for attempt = 1, 3 do
                local received_mac = start_data[3]
                local expected_mac =
                    _hash(start_nonces[5] + 181) ..
                    _hash(start_nonces[4] + checksum_fn(jobid_fallback and "?" or _game2.JobId)) ..
                    _hash(start_nonces[6] + start_nonces[2])
                if received_mac == expected_mac and ({ [expected_mac] = true })[received_mac] then
                    session_dead  = true
                    auth_started  = true
                    username      = start_data[8] and start_data[8] ~= "?" and start_data[8] or "Unknown"
                    extra_info    = start_data[9] and start_data[9] or "Unknown"
                    extra_c       = start_data[6]
                    extra_b       = start_data[4]
                    extra_a       = start_data[2]
                    extra_c       = start_data[6]
                    local delta_a = start_data[1] - start_nonces[4]
                    local delta_b = start_data[7] - start_nonces[5]
                    local delta_c = start_data[5] - start_nonces[6]
                    local _sa = session_fn_a
                    local _sb = session_fn_b
                    local _sc = session_fn_c
                    do
                        local _da, _db, _dc, _osa, _osb, _osc = delta_a, delta_b, delta_c, _sa, _sb, _sc
                        -- - final session math functions — include liveness check (frozen / clock) - \\
                        session_fn_a = function(x)
                            if _frozen or _hclk < _clk() - 8 then while true do end end
                            _sseq = (_sseq + x % 66) % 6644
                            return _osa * x % _da + x * 3
                        end
                        session_fn_b = function(x)
                            if _frozen or _hclk < _clk() - 8 then while true do end end
                            _sseq = (_sseq + x % 50) % 5891
                            return _osb * x % 10000 + x * (_db % 4)
                        end
                        session_fn_c = function(x)
                            if _frozen or _hclk < _clk() - 8 then while true do end end
                            _sseq = (_sseq + x % 35) % 6711
                            return (x + _dc) % 100 * (x % (_osc % 100 + 1))
                        end
                    end
                    break
                elseif attempt ~= 3 then
                    jobid_fallback = true
                end
            end

            if not session_dead  then while true do end end
            if tamper_modified   then while true do end end

            -- - wait for WebSocket background connection to finish - \\
            while not ws_ready do heartbeat:Wait() end
            auth_complete = true

            -- - heartbeat state - \\
            local hb_ok      = false
            local hb_started = false
            local hb_ctr     = 0
            local hb_success = 0
            local hb_health  = 0
            local hb_last_ok = false
            local hb_tick_a  = 0
            local hb_tick_b  = 0
            local session_id = init_data[12]

            do
                -- - heartbeat coroutine: sends encrypted token every 20s - \\
                _spawn(function()
                    hb_started = true
                    while not _exp do
                        local t_a   = _srng(1000, _sseq + 10000) + _sseq
                        local t_b   = _srng(1000, _sseq + 10000) + _sseq
                        hb_tick_b   = t_b
                        hb_tick_a   = t_a
                        _cstate(2)
                        local token =
                            _enc(t_b .. "") ..
                            _enc(_hash(t_b + _tok) .. "" .. _hash(t_a + _snonce)) ..
                            _enc(t_a .. "")
                        local hb_response = ""
                        local hb_url = _cfg.Host .. "/" .. _ver .. "/auth/heartbeat?t=" .. token .. "&s=" .. session_id
                        _pc(function()
                            if _dbg then _rcp("[" .. _clk() .. "] Sending ticket...(" .. _ts(_ws) .. ")\n") end
                            if _ws == false then
                                hb_response = _hget(hb_url)
                            else
                                hb_response = _ws:request({ Url = hb_url })
                            end
                            if _dbg then _rcp("[" .. _clk() .. "] Ticket responded\n") end
                            if hb_response and #hb_response > 3 then
                                if hb_response == "NOT_FOUND" then
                                    _frozen = true
                                    is_whitelisted = false; auth_started = false; script_id_delta = 1; user_id_delta = 2
                                    _game2:GetService("Players").LocalPlayer:Kick("A fatal Luarmor error occurred, please restart your script.")
                                    _kill()
                                end
                                if hb_response == "FAIL" then
                                    _frozen = true
                                    is_whitelisted = false; auth_started = false; script_id_delta = 1; user_id_delta = 2
                                    writefile("luarmor-dbgfail.txt", "resp:fail")
                                    while true do end
                                end
                                hb_response = _dec(hb_response)[1]
                                -- - valid MAC: heartbeat acknowledged - \\
                                if hb_response == _hash(hb_tick_a * hb_tick_b % 100000 + _srng_s + 8410) .. "" then
                                    hb_success  = hb_success + 1
                                    hb_last_ok  = true
                                    hb_ok       = true
                                -- - expired MAC variant (+4919): script expired - \\
                                elseif hb_response == _hash(hb_tick_a * hb_tick_b % 100000 + _srng_s + 8410 + 4919) .. "" then
                                    hb_last_ok  = true
                                    hb_ok       = true
                                    _exp        = true
                                    _pc(function() _ws:close() end)
                                else
                                    -- - MAC mismatch: kick - \\
                                    _frozen = true
                                    is_whitelisted = false; auth_started = false; script_id_delta = 1; user_id_delta = 2
                                    _game2:GetService("Players").LocalPlayer:Kick("Heartbeat failure [0x01]. ttl: " .. hb_success)
                                end
                            end
                        end)
                        _w3(20)
                    end
                end)

                while not hb_started do heartbeat:Wait() end
                hb_started = false

                -- - health-check coroutine: detects freeze via clock delta - \\
                _spawn(function()
                    hb_started    = true
                    local tick_ctr = 200
                    while true do
                        tick_ctr = tick_ctr + 1
                        if not _exp and tick_ctr >= 250 then
                            tick_ctr = 0
                            if hb_last_ok then
                                hb_ctr = hb_ctr + 1
                                if hb_ctr > 4 then
                                    hb_ctr = 0
                                    if hb_health < 10 then hb_health = hb_health + 1 end
                                end
                            else
                                hb_health = hb_health - 1
                                if hb_health <= 0 then
                                    _frozen = true
                                    is_whitelisted = false; auth_started = false; script_id_delta = 1; user_id_delta = 2
                                    writefile("luarmor-error-log.txt", "[0x2001] " .. hb_success .. " v: " .. _ts(_ws))
                                end
                            end
                            hb_last_ok = false
                        end
                        _hclk = _clk()
                        _w3(0.18)
                        -- - freeze detected: clock did not advance - \\
                        if _hclk == _clk() then
                            _frozen = true
                            is_whitelisted = false; auth_started = false; script_id_delta = 1; user_id_delta = 2
                            writefile("luarmor-error-log.txt", "[0x2022] " .. hb_success .. " v: " .. _ts(_ws))
                        end
                    end
                end)
            end

            _log("[3/3] Successfully authenticated!")
            _log("Authenticated in " .. _clock() - auth_start_time .. "s")
            while not hb_started or not hb_ok do _w3() end
        end
    end

    print(extra_c)
    return
end