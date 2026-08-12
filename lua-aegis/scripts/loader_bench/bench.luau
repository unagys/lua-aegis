-- - loader_bench — executes the REAL lua-aegis loader end-to-end under a simulated Roblox      - \\
-- - executor + a self-consistent v9 mock server, measures wall-clock load time (loader start → - \\
-- - user-script execute) and per-frame FPS at a 60fps baseline. NOT luaparse: the loader's own - \\
-- - AK1 decrypt / HMAC / anti-tamper / heartbeat / handoff all run for real.                    - \\
-- -                                                                                              - \\
-- - usage: luau bench.luau <loader.template.lua> <script_bytes> <scenario> > result.json          - \\
-- -   scenario: clean | warm_cache | tamper_loadstring | bad_key | corrupt_blob                   - \\

-- - params + loader source are injected as globals by the runner (luau standalone has no `io`), - \\
-- - so the loader template is embedded verbatim as a long-string and read here.                  - \\
local __scr_bytes = tonumber(__SCR_BYTES) or 120000
local __scenario  = __SCENARIO or 'clean'

-- - true monotonic clock captured BEFORE we override os.clock for the loader. used to measure the - \\
-- - real CPU cost of each simulated frame (freeze detection).                                     - \\
local __real_clock = os.clock
local __real_time  = os.time
local __client_clock_skew_s = (__scenario == 'clock_skew_seeded') and -300 or 0

-- - Minimal helpers. - \\
local __b64alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
local function b64_encode(bytes)
    local out = {}
    local n = #bytes
    local i = 1
    while i <= n do
        local b1 = bytes:byte(i) or 0
        local b2 = bytes:byte(i + 1)
        local b3 = bytes:byte(i + 2)
        local n1 = b1 // 4
        local n2 = (b1 % 4) * 16 + ((b2 or 0) // 16)
        local n3 = ((b2 or 0) % 16) * 4 + ((b3 or 0) // 64)
        local n4 = (b3 or 0) % 64
        out[#out + 1] = __b64alpha:sub(n1 + 1, n1 + 1)
        out[#out + 1] = __b64alpha:sub(n2 + 1, n2 + 1)
        out[#out + 1] = b2 and __b64alpha:sub(n3 + 1, n3 + 1) or '='
        out[#out + 1] = b3 and __b64alpha:sub(n4 + 1, n4 + 1) or '='
        i = i + 3
    end
    return table.concat(out)
end

-- tiny JSON encoder for the final metrics blob (numbers/strings/bools/arrays/maps)
local function json_encode(v)
    local t = type(v)
    if t == 'nil' then return 'null'
    elseif t == 'number' then return (v ~= v or v == math.huge or v == -math.huge) and 'null' or tostring(v)
    elseif t == 'boolean' then return tostring(v)
    elseif t == 'string' then
        return '"' .. v:gsub('\\', '\\\\'):gsub('"', '\\"'):gsub('\n', '\\n'):gsub('\r', '\\r'):gsub('\t', '\\t') .. '"'
    elseif t == 'table' then
        local is_arr = true
        local n = 0
        for k in pairs(v) do n = n + 1; if type(k) ~= 'number' then is_arr = false end end
        if is_arr and n == #v then
            local parts = {}
            for _, e in ipairs(v) do parts[#parts + 1] = json_encode(e) end
            return '[' .. table.concat(parts, ',') .. ']'
        else
            local parts = {}
            for k, e in pairs(v) do parts[#parts + 1] = json_encode(tostring(k)) .. ':' .. json_encode(e) end
            return '{' .. table.concat(parts, ',') .. '}'
        end
    end
    return 'null'
end

local __DBG = (__BENCH_DEBUG == true)
local function dbg(s) if __DBG then print('#DBG ' .. tostring(s)) end end

-- - real JSON decoder for the simulated HttpService:JSONDecode. the loader's json.encode/decode - \\
-- - delegate to HttpService, so the mock must round-trip envelopes faithfully (strings/numbers/  - \\
-- - booleans/nested), otherwise every sealed envelope collapses and auth_init fails.             - \\
local function json_decode(s)
    local i = 1
    local n = #s
    local function skip_ws()
        while i <= n do
            local c = s:sub(i, i)
            if c == ' ' or c == '\t' or c == '\n' or c == '\r' then i = i + 1 else break end
        end
    end
    local parse_value
    local function parse_string()
        i = i + 1
        local buf = {}
        while i <= n do
            local c = s:sub(i, i)
            if c == '"' then i = i + 1; return table.concat(buf) end
            if c == '\\' then
                local e = s:sub(i + 1, i + 1)
                if e == 'n' then buf[#buf + 1] = '\n'
                elseif e == 't' then buf[#buf + 1] = '\t'
                elseif e == 'r' then buf[#buf + 1] = '\r'
                elseif e == 'b' then buf[#buf + 1] = '\b'
                elseif e == 'f' then buf[#buf + 1] = '\f'
                elseif e == '/' then buf[#buf + 1] = '/'
                elseif e == '"' then buf[#buf + 1] = '"'
                elseif e == '\\' then buf[#buf + 1] = '\\'
                elseif e == 'u' then
                    local hex = s:sub(i + 2, i + 5)
                    local cp = tonumber(hex, 16) or 0
                    if cp < 128 then buf[#buf + 1] = string.char(cp)
                    else buf[#buf + 1] = '?' end
                    i = i + 4
                else buf[#buf + 1] = e end
                i = i + 2
            else
                buf[#buf + 1] = c
                i = i + 1
            end
        end
        error('unterminated string')
    end
    local function parse_number()
        local j = i
        while j <= n do
            local c = s:sub(j, j)
            if c:match('[%d%+%-%.eE]') then j = j + 1 else break end
        end
        local num = tonumber(s:sub(i, j - 1))
        i = j
        return num
    end
    local function parse_object()
        local obj = {}
        i = i + 1
        skip_ws()
        if s:sub(i, i) == '}' then i = i + 1; return obj end
        while true do
            skip_ws()
            local key = parse_string()
            skip_ws()
            i = i + 1 -- - skip ':' - \\
            local val = parse_value()
            obj[key] = val
            skip_ws()
            local c = s:sub(i, i)
            if c == ',' then i = i + 1 else i = i + 1; break end
        end
        return obj
    end
    local function parse_array()
        local arr = {}
        i = i + 1
        skip_ws()
        if s:sub(i, i) == ']' then i = i + 1; return arr end
        while true do
            skip_ws()
            arr[#arr + 1] = parse_value()
            skip_ws()
            local c = s:sub(i, i)
            if c == ',' then i = i + 1 else i = i + 1; break end
        end
        return arr
    end
    parse_value = function()
        skip_ws()
        local c = s:sub(i, i)
        if c == '"' then return parse_string()
        elseif c == '{' then return parse_object()
        elseif c == '[' then return parse_array()
        elseif c == 't' then i = i + 4; return true
        elseif c == 'f' then i = i + 5; return false
        elseif c == 'n' then i = i + 4; return nil
        else return parse_number() end
    end
    return parse_value()
end

local function rand_hex(n)
    local h = '0123456789abcdef'
    local o = {}
    for _ = 1, n do local i = math.random(1, 16); o[#o + 1] = h:sub(i, i) end
    return table.concat(o)
end

local function uuid4()
    return string.format('%s-%s-%s-%s-%s', rand_hex(8), rand_hex(4), rand_hex(4), rand_hex(4), rand_hex(12))
end

-- - 60fps cooperative scheduler with real-work-aware frame timing. - \\
local FRAME = 1 / 60
local sched = {
    frame       = 0,
    vt          = 0,            -- - virtual wall time (seconds) accumulated across frames - \\
    dt_prev     = FRAME,
    waiters     = {},           -- - [thread] = resume_at_frame - \\
    hb_waiters  = {},           -- - threads waiting one Heartbeat - \\
    hb_conns    = {},           -- - connected Heartbeat callbacks - \\
    ready       = {},           -- - queue of {thread, args} to resume immediately - \\
    fps_samples = {},
    main        = nil,
}

local function hybrid_now()
    return (__real_clock() - sched.real0) + sched.vt
end

local function sched_spawn(fn, ...)
    local co = coroutine.create(fn)
    local ok, err = coroutine.resume(co, ...)
    if not ok then
        io.stderr:write('[spawn error] ' .. tostring(err) .. '\n')
    end
    return co
end

local task = {}
task.spawn = function(fn, ...) return sched_spawn(fn, ...) end
task.defer = function(fn, ...)
    local co = type(fn) == 'thread' and fn or coroutine.create(fn)
    sched.ready[#sched.ready + 1] = { co = co, args = { ... }, is_thread = (type(fn) == 'thread') }
    return co
end
task.delay = function(t, fn, ...)
    local packed = { ... }
    local co = coroutine.create(function() fn(table.unpack(packed)) end)
    sched.waiters[co] = sched.frame + math.max(1, math.floor((t or 0) * 60 + 0.5))
    return co
end
task.cancel = function() end
task.wait = function(t)
    local co = coroutine.running()
    local frames = math.max(1, math.floor((t or 0) * 60 + 0.5))
    sched.waiters[co] = sched.frame + frames
    coroutine.yield()
    return sched.dt_prev * frames
end

-- RunService.Heartbeat signal
local heartbeat = {}
heartbeat.Wait = function(_self)
    local co = coroutine.running()
    sched.hb_waiters[#sched.hb_waiters + 1] = co
    coroutine.yield()
    return sched.dt_prev
end
heartbeat.Connect = function(_self, cb)
    sched.hb_conns[#sched.hb_conns + 1] = cb
    return { Disconnect = function() end, disconnect = function() end }
end
heartbeat.connect = heartbeat.Connect

-- drive one frame: measure real work done during resumes, model dt, feed samplers
local function run_frame()
    local t0 = __real_clock()
    sched.frame = sched.frame + 1

    -- resume deferred (ran this frame)
    local deferred = sched.ready
    sched.ready = {}
    for _, item in ipairs(deferred) do
        if coroutine.status(item.co) == 'suspended' then
            coroutine.resume(item.co, table.unpack(item.args))
        end
    end

    -- fire Heartbeat connections with the PREVIOUS frame delta
    for _, cb in ipairs(sched.hb_conns) do
        pcall(cb, sched.dt_prev)
    end

    -- resume Heartbeat:Wait waiters
    local hbw = sched.hb_waiters
    sched.hb_waiters = {}
    for _, co in ipairs(hbw) do
        if coroutine.status(co) == 'suspended' then coroutine.resume(co) end
    end

    -- resume task.wait expirees
    local due = {}
    for co, at in pairs(sched.waiters) do
        if at <= sched.frame then due[#due + 1] = co end
    end
    for _, co in ipairs(due) do
        sched.waiters[co] = nil
        if coroutine.status(co) == 'suspended' then coroutine.resume(co) end
    end

    -- model this frame's delta: max(baseline 60fps frame, real CPU work performed)
    local work = __real_clock() - t0
    local dt   = math.max(FRAME, work)
    sched.dt_prev = dt
    sched.vt = sched.vt + dt
    sched.fps_samples[#sched.fps_samples + 1] = 1 / dt
end

-- - Wall-clock event log for operations the loader executed. - \\
local EVENTS = {}
local function ev(kind, detail)
    EVENTS[#EVENTS + 1] = { t = tonumber(string.format('%.4f', hybrid_now())), kind = kind, detail = detail }
end

-- - Simulated Roblox executor environment exposed as loader-visible globals. - \\
local __genv = {}
local FS     = {}

-- routing table populated after the oracle mints responses
local ROUTES = { init = nil, start = nil, pl = nil }
local BEACON = nil   -- - captured /api/v9/dbg POST body (the loader's own reported metrics) - \\
local KICK   = nil   -- - captured kick reason via LocalPlayer:Kick (harness observes the anti-tamper trip) - \\
local HB_TOKENS = {} -- - every /v9/heartbeat `t` token seen, so the kick report can be decoded - \\
local __sync_calls    = 0
local __auth_init_host = nil

local function http_route(url, method, body)
    ev('http', method .. ' ' .. (url:match('https?://[^?]+') or url):gsub('^https?://[^/]+', ''))
    dbg('http ' .. method .. ' ' .. url:sub(1, 70))
    if url:find('/server/sync', 1, true) then
        __sync_calls = __sync_calls + 1
        if __scenario == 'clock_skew_seeded' then
            return {
                Success = true,
                StatusCode = 200,
                Body = json_encode({
                    st = math.floor(__real_time()),
                    nodes = { 'https://sg11-auth.bench.luaegis.local' },
                    nodes_full = {},
                }),
                Headers = {},
            }
        end
        if __scenario:find('regional_outdated', 1, true) or __scenario == 'genuine_outdated' then
            return { Success = true, StatusCode = 200, Body = '{"nodes":["https://sg11-auth.bench.luaegis.local"],"nodes_full":[]}', Headers = {} }
        end
        return { Success = true, StatusCode = 200, Body = '{}', Headers = {} }
    end
    if url:find('/system/health', 1, true)   then return { Success = true, StatusCode = 200, Body = '{"isdown":false}', Headers = {} } end
    if url:find('/api/v9/auth/init', 1, true) then
        __auth_init_host = __auth_init_host or url:match('^https?://([^/]+)')
        local __regional = url:find('sg11-auth.bench.luaegis.local', 1, true) ~= nil
        if (__scenario == 'regional_outdated_init' and __regional) or __scenario == 'genuine_outdated' then
            return { Success = false, StatusCode = 403, Body = '! OUTDATED_LOADER', Headers = {} }
        end
        return { Success = true, StatusCode = 200, Body = ROUTES.init or '', Headers = {} }
    end
    if url:find('/api/v9/auth/start', 1, true) then
        local __regional = url:find('sg11-auth.bench.luaegis.local', 1, true) ~= nil
        if __scenario == 'regional_outdated_start' and __regional then
            return { Success = false, StatusCode = 403, Body = '! OUTDATED_LOADER', Headers = {} }
        end
        return { Success = true, StatusCode = 200, Body = ROUTES.start or '', Headers = {} }
    end
    if url:find('/scripts/v4/req/luaegisinit.luau', 1, true) and __scenario == 'genuine_outdated' then
        return { Success = false, StatusCode = 503, Body = 'http_503', Headers = {} }
    end
    if url:find('/api/v9/pl', 1, true)        then return { Success = true, StatusCode = 200, Body = ROUTES.pl or '', Headers = {} } end
    if url:find('/api/v9/dbg', 1, true)       then BEACON = body; ev('beacon', 'daily-debug beacon sent'); return { Success = true, StatusCode = 200, Body = '', Headers = {} } end
    if url:find('/api/v9/tlog', 1, true)      then return { Success = true, StatusCode = 200, Body = '', Headers = {} } end
    if url:find('/api/v9/heartbeat', 1, true) then
        HB_TOKENS[#HB_TOKENS + 1] = url:match('[?&]t=([^&]+)') or ''
        return { Success = true, StatusCode = 200, Body = '{}', Headers = {} }
    end
    -- - heartbeat + anything else: benign transient (envelope.open rejects → treated as a blip, - \\
    -- - post-handoff so it never affects load metrics). - \\
    return { Success = true, StatusCode = 200, Body = '{}', Headers = {} }
end

-- - luau standalone freezes _G, so the loader runs inside a writable env table (setfenv). each - \\
-- - pass gets its own env; getgenv/_G resolve to it, everything else falls through to real _G.  - \\
local __real_G = getfenv(0)
local function make_env(__use_client_clock)
    local genv = {}
    local ENV = setmetatable({}, { __index = __real_G })
    ENV.getgenv        = function() return genv end
    ENV.getrenv        = function() return ENV end
    -- - executor semantics: code compiled via loadstring/load runs in the shared executor global - \\
    -- - env (== getgenv()), NOT the frozen host _G. mirror that so a handed-off user script can    - \\
    -- - resolve getgenv()/globals exactly like on a real client. env writes land on `genv`.        - \\
    ENV.loadstring     = function(src, chunk)
        local fn, e = loadstring(src, chunk)
        if type(fn) == 'function' then pcall(setfenv, fn, genv) end
        return fn, e
    end
    ENV.load           = ENV.loadstring
    ENV.getgc          = nil
    ENV.task           = task
    ENV.tick           = hybrid_now
    ENV.wait           = function(t) return task.wait(t) end
    ENV.warn           = function() end
    ENV.print          = function() end
    ENV.identifyexecutor = function() return 'AegisBench', 'v1.0' end
    ENV.getexecutorname  = ENV.identifyexecutor
    ENV.setclipboard   = function() end
    ENV.request        = function(t) return http_route(t.Url, t.Method or 'GET', t.Body) end
    ENV.http_request   = ENV.request
    ENV.readfile       = function(p) if FS[p] then return FS[p] end error('no file ' .. p) end
    ENV.writefile      = function(p, c) FS[p] = c end
    ENV.appendfile     = function(p, c) FS[p] = (FS[p] or '') .. c end
    ENV.isfile         = function(p) return FS[p] ~= nil end
    ENV.isfolder       = function() return true end
    ENV.makefolder     = function() end
    ENV.delfile        = function(p) FS[p] = nil end
    ENV.listfiles      = function() return {} end
    ENV.queue_on_teleport = function() end
    -- hybrid os so the loader's os.clock reflects virtual+real time (os.time stays real)
    -- - flat clone (NO metatable): the loader's anti_tamper flags any stdlib table carrying a - \\
    -- - metatable as a meta_hook. a real executor exposes a plain os table, so we mirror that.  - \\
    local __os_flat = {}
    for __k, __v in pairs(os) do __os_flat[__k] = __v end
    __os_flat.clock = hybrid_now
    if __use_client_clock and __client_clock_skew_s ~= 0 then
        __os_flat.time = function(__value)
            if __value ~= nil then return __real_time(__value) end
            return math.floor(__real_time()) + __client_clock_skew_s
        end
    end
    ENV.os             = __os_flat

    -- Roblox object graph (only what the loader touches)
    local http_service = {
        GenerateGUID = function(_self, _dashes) return string.upper(rand_hex(8) .. '-' .. rand_hex(4) .. '-' .. rand_hex(4) .. '-' .. rand_hex(4) .. '-' .. rand_hex(12)) end,
        JSONEncode   = function(_self, t) return json_encode(t) end,
        JSONDecode   = function(_self, str) return json_decode(str) end,
    }
    local run_service   = { Heartbeat = heartbeat, RenderStepped = heartbeat, Stepped = heartbeat,
                            IsStudio = function() return false end }
    local core_gui      = {}
    local players
    local local_player  = { Name = 'BenchPlayer', UserId = 123456789, DisplayName = 'BenchPlayer' }
    local function show_kick(reason)

        local __message      = tostring(reason or '')
        local __error_prompt = {
            TitleFrame  = { ErrorTitle = { Text = 'Disconnected' } },
            MessageArea = { ErrorFrame = { ErrorMessage = { Text = __message .. ' (Error Code: 267)' } } },
        }
        local __overlay = { FindFirstChild = function(_self, name) return name == 'ErrorPrompt' and __error_prompt or nil end }
        local __prompt  = { FindFirstChild = function(_self, name) return name == 'promptOverlay' and __overlay or nil end }
        core_gui.FindFirstChild = function(_self, name) return name == 'RobloxPromptGui' and __prompt or nil end
        local_player.Parent = nil
        if KICK == nil then KICK = __message end
        ev('kick', __message)

    end
    local_player.Kick   = function(_self, reason) show_kick(reason) end
    players             = { LocalPlayer = local_player, GetPlayers = function() return { local_player } end,
                            LocalPlayerChanged = { Connect = function() return { Disconnect = function() end } end } }
    local_player.Parent = players
    local uis           = { GetPlatform = function() return 'Enum.Platform.Windows' end }
    local loc_service   = {}
    local star_gui      = { SetCore = function() end, WaitForChild = function() return { SetCore = function() end } end }
    local services = {
        RunService = run_service, Players = players, HttpService = http_service,
        UserInputService = uis, LocalizationService = loc_service, StarterGui = star_gui,
        CoreGui = core_gui, TeleportService = {}, MarketplaceService = {},
    }
    local game_obj
    game_obj = {
        PlaceId = 987654321, JobId = uuid4(), GameId = 987654321, Name = 'Bench Hub Place',
        GetService  = function(_self, name) return services[name] or {} end,
        HttpGet     = function(_self, url) local r = http_route(url, 'GET'); return r.Body end,
        HttpGetAsync= function(_self, url) local r = http_route(url, 'GET'); return r.Body end,
        GetChildren = function() return {} end,
        FindFirstChild = function() return nil end,
    }
    ENV.game      = game_obj
    ENV.workspace = {}
    ENV.Instance  = { new = function(_cls) return { Destroy = function() end, Parent = nil } end }
    ENV.Enum      = setmetatable({ Platform = setmetatable({ Windows = 'Enum.Platform.Windows', OSX = 'Enum.Platform.OSX',
                        IOS = 'Enum.Platform.IOS', Android = 'Enum.Platform.Android' }, { __index = function() return 'Enum.Platform.Unknown' end }) },
                        { __index = function() return setmetatable({}, { __index = function() return 0 end }) end })
    -- permissive Roblox datatype stubs (loader UI/debug touches these at module init)
    local function loose() return setmetatable({}, { __index = function() return function() end end, __newindex = function() end }) end
    ENV.Color3  = { fromRGB = function(r, g, b) return { r = r, g = g, b = b } end, new = function() return {} end, fromHex = function() return {} end }
    ENV.Vector2 = { new = function(x, y) return { X = x or 0, Y = y or 0 } end }
    ENV.Vector3 = { new = function(x, y, z) return { X = x or 0, Y = y or 0, Z = z or 0 } end }
    ENV.UDim2   = { new = function() return {} end, fromScale = function() return {} end, fromOffset = function() return {} end }
    ENV.UDim    = { new = function() return {} end }
    ENV.Rect    = { new = function() return {} end }
    ENV.Font    = { new = function() return {} end }
    ENV.CFrame  = { new = function() return {} end }
    ENV.TweenInfo = { new = function() return {} end }
    ENV.BrickColor = { new = function() return {} end }
    ENV.NumberSequence = { new = function() return {} end }
    ENV.ColorSequence  = { new = function() return {} end }
    ENV.Drawing = { new = function() return loose() end, Fonts = { UI = 0, System = 1, Plex = 2, Monospace = 3 } }
    ENV.cloneref  = function(x) return x end
    -- - neutralise ONLY the anti-tamper prong-2 global-env trap `setfenv(0, trap)` whose __index does - \\
    -- - `while true do end`. that trap freezes non-cooperatively so the harness could never report the - \\
    -- - kick reason. legit loader use is always setfenv(<function>, env), never level 0, so gating on   - \\
    -- - target==0 is safe and lets the cooperative kick loop yield back to the driver.                   - \\
    ENV.setfenv = function(target, env)
        if target == 0 then return env end
        return setfenv(target, env)
    end
    -- - real-print trace hook (ENV.print is a no-op); used only by debug instrumentation - \\
    ENV.__btrace = print
    ENV._G = ENV
    ENV.__genv = genv
    -- - genv falls through to ENV so a loadstring'd chunk sees the full executor surface + stdlib. - \\
    setmetatable(genv, { __index = ENV })
    return ENV, genv
end

-- - Placeholder substitution and oracle/client source variants. - \\
-- - an already-substituted artifact (the Luraph-obfuscated bench build) carries no placeholders, so - \\
-- - the harness must reuse the values that were baked into it. run.sh injects them as __BAKED_*.     - \\
local BS_HMAC_KEY   = __BAKED_BS_HMAC   or rand_hex(64)
local BS_CIPHER_KEY = __BAKED_BS_CIPHER or rand_hex(64)
local HANDOFF_CIPHER_KEY = rand_hex(64)
local HANDOFF_MAC_KEY    = rand_hex(64)
local BASE_URL      = __BAKED_BASE_URL  or 'https://bench.luaegis.local'
local LOADER_VER    = __BAKED_LOADER_VER and tostring(__BAKED_LOADER_VER) or tostring(math.floor(__real_time()) + 3600)

local raw_src = __LOADER_SRC or error('no __LOADER_SRC injected')
local function substitute(src)
    src = src:gsub("'__AEGIS_BSDATA_HMAC_KEY__'",   "'" .. BS_HMAC_KEY .. "'")
    src = src:gsub("'__AEGIS_BSDATA_CIPHER_KEY__'", "'" .. BS_CIPHER_KEY .. "'")
    src = src:gsub("'__AEGIS_SDK_HANDOFF_CIPHER_KEY__'", "'" .. HANDOFF_CIPHER_KEY .. "'")
    src = src:gsub("'__AEGIS_SDK_HANDOFF_MAC_KEY__'", "'" .. HANDOFF_MAC_KEY .. "'")
    src = src:gsub("'__AEGIS_BASE_URL__'",          "'" .. BASE_URL .. "'")
    src = src:gsub('__AEGIS_LOADER_VERSION__',      LOADER_VER)
    -- - harness-only, in-memory: surface the internal anti_tamper reason string so we can tell a - \\
    -- - synthetic-env false-trip from a real detection. never touches the on-disk template.       - \\
    src = src:gsub(
        "if not anti_tamper_ok then",
        "if not anti_tamper_ok then (rawget(getfenv(),'__btrace') or print)('#ATREASON '..tostring(anti_tamper_reason))",
        1
    )
    -- - harness-only: mirror the loader's own phase telemetry (__emit_test) to the trace hook so - \\
    -- - a cooperative stall localises to a named pipeline phase. never touches the on-disk file.   - \\
    src = src:gsub(
        "local function __emit_test%(level, tag, msg%)",
        "local function __emit_test(level, tag, msg) do local __bt=rawget(getfenv(),'__btrace'); if __bt then __bt('#EMIT '..tostring(tag)..'/'..tostring(msg)) end end",
        1
    )
    -- - harness-only: trace the exact handoff invocation so we can see whether the compiled user - \\
    -- - chunk actually gets called, and with which env. never touches the on-disk template.        - \\
    src = src:gsub(
        "task%.spawn%(__ncl_wrap%(function%(%) __script_function%(__ck%) end%)%)",
        "(function() local __bt=rawget(getfenv(),'__btrace'); if __bt then __bt('#HANDOFF fenv='..tostring(getfenv(__script_function))) end end)() task.spawn(__ncl_wrap(function() __script_function(__ck) end))",
        1
    )
    return src
end
local subbed = substitute(raw_src)

-- - the oracle only needs the loader's crypto to mint self-consistent server responses. an obfuscated - \\
-- - artifact cannot be patched by source gsub, so run.sh also injects the PLAIN template as the oracle - \\
-- - source; both carry the same baked keys, so the minted responses stay valid for the client pass.    - \\
local oracle_base = __ORACLE_SRC and substitute(__ORACLE_SRC) or subbed

-- oracle variant: neutralise the orchestrator run() and expose the chunk-local lua_aegis
local oracle_src = oracle_base:gsub(
    'lua_aegis%.bootstrapper%.run = function%(%)',
    'lua_aegis.bootstrapper.run = function() if _G.__AEGIS_ORACLE__ then return true end',
    1
) .. '\n_G.__ORACLE_LA = lua_aegis\n'

sched.real0 = __real_clock()

-- - Oracle pass uses the loader crypto to mint self-consistent server responses. - \\
local ENV_o = make_env()
ENV_o.__AEGIS_ORACLE__ = true
ENV_o._7sync = nil
local ok_oracle, err_oracle = pcall(function()
    local fn, cerr = loadstring(oracle_src, '@aegis_oracle')
    assert(type(fn) == 'function', 'oracle compile failed: ' .. tostring(cerr))
    setfenv(fn, ENV_o)
    fn('oracle_key_00000000000000000000')
end)
assert(ok_oracle, 'oracle run failed: ' .. tostring(err_oracle))
local LA = ENV_o.__ORACLE_LA
assert(type(LA) == 'table' and LA.ak1 and LA.envelope, 'oracle did not expose lua_aegis crypto')
dbg('oracle exposed lua_aegis crypto')

-- ── session material (we are both client + server, so keys just have to agree with themselves) ─
local USER_KEY     = rand_hex(32)              -- - 32-char whitelist script_key - \\
local SESSION_KEY  = rand_hex(64)              -- - per-session envelope key (__envelope_key) - \\
local CDN_KEY      = rand_hex(32)              -- - /pl blob key (start.k) - \\
local SESSION_ID   = uuid4()
local CANON_HWID   = rand_hex(64)
local SCRIPT_UUID  = uuid4()

-- user script of the requested size (valid Lua; decrypt cost scales with byte length)
local function make_user_script(nbytes)
    local head = table.concat({
        'local __k = ...',
        'local __bt = __btrace',
        'if __bt then __bt("#USERHEAD k="..tostring(__k)) end',
        'local __g = (getgenv and getgenv()) or _G',
        '__g.__AEGIS_USER_EXECUTED = true',
        '__g.__AEGIS_EXEC_AT = (tick and tick()) or (os and os.clock and os.clock()) or 0',
        '__g.__AEGIS_KEYLEN = #tostring(__k)',
        'if __bt then __bt("#USEREXEC set genv="..tostring(__g)) end',
        '',
    }, '\n')
    local pad_needed = math.max(0, nbytes - #head - 8)
    local filler = string.rep('x', pad_needed)
    return head .. '--[[' .. filler .. ']]\nreturn true\n'
end
local USER_SCRIPT = make_user_script(__scr_bytes)

-- mint /pl blob: AK1 frame (via loader crypto) → raw bytes (wire_decode) → std base64 (decrypt_b64 input)
local function mint_pl_blob(plaintext, key, corrupt)
    local wire  = LA.ak1.encrypt(plaintext, key)
    local frame = LA.ak1.wire_decode(wire)          -- - array of frame bytes - \\
    local bytes = {}
    for i = 1, #frame do bytes[i] = string.char(frame[i]) end
    local raw = table.concat(bytes)
    if corrupt then raw = raw:sub(1, #raw - 3) .. string.char(0, 0, 0) end
    return b64_encode(raw)
end

-- mint an AK1+envelope response body (init uses bsdata master key; start uses session key)
local function mint_v9(plain_tbl, envelope_key, ak1_key)
    local env = LA.envelope.seal(plain_tbl, envelope_key)
    return LA.ak1.encrypt(env, ak1_key)
end

local INIT_PLAIN = {
    __hwid         = CANON_HWID,
    __envelope_key = SESSION_KEY,
    __session_token= SESSION_ID,
    __script_name  = 'Bench Hub',
    __script_version = '1.0.0',
    __region       = 'ID',
    __dev_consoles = false,
    __heartbeat    = true,
    __daily_debug  = true,        -- - arm the prod daily-debug beacon so we exercise __dbg_send - \\
}
local START_PLAIN = {
    k = CDN_KEY,
    w = rand_hex(32),
    m = CANON_HWID,               -- - cdn_marker (64 hex) - \\
}

-- bsdata master key is the substituted BS_HMAC_KEY; /init envelope is signed with it
ROUTES.init  = mint_v9(INIT_PLAIN, BS_HMAC_KEY, USER_KEY)
ROUTES.start = mint_v9(START_PLAIN, SESSION_KEY, USER_KEY)
ROUTES.pl    = mint_pl_blob(USER_SCRIPT, CDN_KEY, __scenario == 'corrupt_blob')
if __scenario == 'warm_cache' then LA.blob_cache.write(SCRIPT_UUID, ROUTES.pl) end
if __scenario == 'warm_cache_v1' then
    local function __a85_encode(__s)
        local __out = {}
        for __i = 1, #__s, 4 do
            local __count = math.min(4, #__s - __i + 1)
            local __num = (string.byte(__s, __i) or 0) * 16777216
                + (string.byte(__s, __i + 1) or 0) * 65536
                + (string.byte(__s, __i + 2) or 0) * 256
                + (string.byte(__s, __i + 3) or 0)
            local __digits = {}
            for __j = 5, 1, -1 do
                __digits[__j] = __num % 85
                __num = math.floor(__num / 85)
            end
            for __j = 1, __count + 1 do __out[#__out + 1] = string.char(__digits[__j] + 33) end
        end
        return table.concat(__out)
    end
    local function __hex_encode(__s)
        return (__s:gsub('.', function(__c) return string.format('%02x', string.byte(__c)) end))
    end
    local __payload = __a85_encode(ROUTES.pl)
    local __meta = json_encode({
        v = 1,
        n = 1,
        len = #__payload,
        h = LA.hmac_sha256.hex('lua_aegis::blobcache::integrity::v1', __payload):sub(1, 32),
    })
    local __id = LA.hmac_sha256.hex('lua_aegis::blobcache::v1', SCRIPT_UUID):sub(1, 32)
    FS['lua_aegis/' .. __id .. '.sync7lgs.json'] = json_encode({ { __hex_encode(__meta) }, __payload })
end
dbg('routes minted: init=' .. #ROUTES.init .. ' start=' .. #ROUTES.start .. ' pl=' .. #ROUTES.pl)

-- - Build the entry-loader bsdata snapshot and its slot-21 HMAC. - \\
local function bs_dec(v)
    if type(v) == 'table' then
        local o = {}
        for i = 1, #v do o[i] = string.char(v[i]) end
        return table.concat(o)
    end
    return v
end
local snapshot = {
    [1]  = 12345,                       -- bsdata_seed
    [2]  = '',
    [5]  = math.floor(__real_time()),   -- bootstrap_timestamp (fresh)
    [6]  = 111,                         -- verifier_a
    [7]  = 222,                         -- verifier_b
    [10] = (__scenario == 'warm_cache' or __scenario == 'warm_cache_v1') and 32 or 0,
    [13] = SCRIPT_UUID,                 -- script_uuid
    [14] = '',
    [15] = '1.0.0',                     -- version
    [16] = 20,                          -- heartbeat_interval
    -- - cdn wire params (s/gyj plaintext + their ak1 keys). the real server always populates these; - \\
    -- - our /pl route ignores the s param, so any non-empty consistent values unblock cdn_preload.   - \\
    [17] = 'pl_s_param_plaintext', [18] = 'pl_gyj_param_plaintext',
    [19] = rand_hex(32),          [20] = rand_hex(32),
}
-- canonical: slots 1..20, 4-byte BE length prefix + tostring(decoded slot)
local canon_parts = {}
for i = 1, 20 do
    local sv = snapshot[i]
    local part = (sv == nil) and '' or tostring(bs_dec(sv))
    local len = #part
    canon_parts[#canon_parts + 1] = string.char(
        (len // 16777216) % 256, (len // 65536) % 256, (len // 256) % 256, len % 256)
    canon_parts[#canon_parts + 1] = part
end
snapshot[21] = LA._bs_hmac_hex(table.concat(canon_parts))
if __scenario == 'clock_skew_seeded' then
    snapshot.__nd  = 'https://sg11-auth.bench.luaegis.local'
    snapshot.__ndf = ''
    snapshot.__ndc = 'bench-clock-skew-v1'
    snapshot.__nds = LA._bs_hmac_hex(
        'auth-nodes-v1' .. string.char(0)
            .. snapshot.__ndc .. string.char(0)
            .. snapshot.__nd .. string.char(0)
            .. snapshot.__ndf
    )
end
dbg('snapshot hmac ready')

-- - Client pass runs and measures the real loader end to end. - \\
local ENV_c, genv_c = make_env(true)
ENV_c._7sync   = snapshot
ENV_c._bsdata0 = snapshot

-- scenario hooks (crack / tamper simulations)
if __scenario == 'bad_key' then
    USER_KEY = 'short'                -- - malformed key → loader must reject with invalid_key_format - \\
end

if __scenario == 'env_tamper' then
    -- - re-introduce a metatable on a stdlib table AFTER the env is built → the loader anti_tamper - \\
    -- - preflight flags meta_hook:os and kicks before handoff (executed must stay false).          - \\
    setmetatable(ENV_c.os, { __index = function() return nil end })
end

-- reset scheduler timing baseline for the measured run
sched.frame = 0
sched.vt = 0
sched.dt_prev = FRAME
sched.fps_samples = {}
sched.real0 = __real_clock()
local ldr_t0_hybrid = hybrid_now()

-- - Swap the executor loadstring reference immediately before /start's second tamper gate. - \\
local function apply_tamper()
    if __scenario == 'tamper_loadstring' then
        local __orig = ENV_c.loadstring or loadstring
        ENV_c.loadstring = function(...) return __orig(...) end
    end
end
ENV_c.__AEGIS_APPLY_TAMPER = apply_tamper

-- - debug-only: instrument the CLIENT copy (never the artifact) with trace markers at the step - \\
-- - boundaries + kick/crash entries so a non-cooperative freeze localises to a named phase.     - \\
local function instrument(src)
    if not __DBG then return src end
    local function ins(s, pat, code) return (s:gsub(pat, '%0 ' .. code, 1)) end
    src = ins(src, '__auth_init = function%(ctx%)',          'if __btrace then __btrace("#STEP auth_init") end')
    src = ins(src, '__build_session_info = function%(ctx%)', 'if __btrace then __btrace("#STEP build_session_info") end')
    src = ins(src, '__auth_start = function%(ctx%)',         'if __btrace then __btrace("#STEP auth_start") end')
    src = ins(src, '__execute_script = function%(ctx%)',     'if __btrace then __btrace("#STEP execute_script") end')
    src = ins(src, 'lua_aegis%.security%.kick = function%(title, reason%)', 'if __btrace then __btrace("#KICK reason="..tostring(reason)) end')
    src = ins(src, 'lua_aegis%.security%.crash = function%(%)',            'if __btrace then __btrace("#CRASH called") end')
    return src
end
local client_src = instrument(subbed)
if __scenario == 'tamper_loadstring' then
    client_src = client_src:gsub(
        '__auth_start = function%(ctx%)',
        '__auth_start = function(ctx) if __AEGIS_APPLY_TAMPER then __AEGIS_APPLY_TAMPER() end',
        1
    )
end

local run_err = nil
task.spawn(function()
    local fn, cerr = loadstring(client_src, '@aegis_loader')
    if type(fn) ~= 'function' then run_err = 'client compile failed: ' .. tostring(cerr); return end
    setfenv(fn, ENV_c)
    dbg('client loader starting')
    local ok, e = pcall(fn, USER_KEY)
    if not ok then run_err = 'client run error: ' .. tostring(e) end
    dbg('client loader chunk returned (ok=' .. tostring(ok) .. ')')
end)
dbg('after client spawn, entering driver loop, frame=' .. sched.frame)

-- drive frames until handoff + beacon, or a hard cap
local MAX_FRAMES = 1800   -- - 30s virtual - \\
local handoff_frame = nil
local extra_after = 0
local kick_after  = 0
local game_kick_fired = false
while sched.frame < MAX_FRAMES do
    run_frame()
    if not handoff_frame and (genv_c.__AEGIS_USER_EXECUTED == true or BEACON ~= nil) then
        handoff_frame = sched.frame
        ev('handoff', 'user script executed / beacon fired')
    end
    -- - anti-tamper / auth trip: LocalPlayer:Kick fired. give the cooperative kick prongs a few - \\
    -- - frames to render, then stop — the loader intentionally never hands off after a kick.      - \\
    if KICK and not handoff_frame then
        kick_after = kick_after + 1
        if kick_after > 20 then break end
    end
    if handoff_frame then
        extra_after = extra_after + 1
        -- - game_kick scenario: wait until the prompt watcher's grace period ends, then expose a - \\
        -- - persistent ErrorPrompt and detach LocalPlayer exactly like a real Roblox kick.       - \\
        if __scenario == 'game_kick' and not game_kick_fired and extra_after > 200 then
            game_kick_fired = true
            local __plr = ENV_c.game:GetService('Players').LocalPlayer
            pcall(function() __plr:Kick('You were kicked for exploiting') end)
            ev('game_kick', 'persistent ErrorPrompt raised by the game')
        end
        -- run ~120 extra frames post-handoff so heartbeat + beacon fire, then stop
        if __scenario ~= 'game_kick' and extra_after > 120 and BEACON then break end
        if __scenario ~= 'game_kick' and extra_after > 300 then break end
        if __scenario == 'game_kick' and extra_after > 600 then break end
    end
end

-- - Collect and emit metrics. - \\
local executed   = (genv_c.__AEGIS_USER_EXECUTED == true) or (BEACON ~= nil)

-- - decode every heartbeat token with the session material the harness itself minted, and keep - \\
-- - the first beat that actually carries a kick report (`k`). this is the real proof the loader  - \\
-- - shipped the kick over the existing v9 envelope.                                              - \\
local KICK_REPORT = nil
for _, __tok in ipairs(HB_TOKENS) do
    if KICK_REPORT == nil and #__tok > 0 then
        local __ok, __inner = pcall(function()
            local __env = LA.ak1.decrypt(__tok, USER_KEY)
            return LA.envelope.open(__env, SESSION_KEY)
        end)
        if __ok and type(__inner) == 'table' and type(__inner.k) == 'table' and #__inner.k > 0 then
            KICK_REPORT = __inner.k
        end
    end
end

local exec_at    = genv_c.__AEGIS_EXEC_AT
local load_s     = (exec_at) and (exec_at - ldr_t0_hybrid) or nil

-- fps stats over the sampled frames (the loader's OWN sampler is the beacon; this is the driver view)
local fps = sched.fps_samples
local fmin, fsum, fn2 = nil, 0, 0
local below60 = 0
for _, v in ipairs(fps) do
    if not fmin or v < fmin then fmin = v end
    fsum = fsum + v; fn2 = fn2 + 1
    if v < 59.5 then below60 = below60 + 1 end
end
local favg = (fn2 > 0) and (fsum / fn2) or nil

-- parse the loader's own beacon body (JSON) crudely for load_s/fps
local beacon_load, beacon_fmin, beacon_favg = nil, nil, nil
if BEACON then
    beacon_load = tonumber(BEACON:match('"load_s"%s*:%s*([%d%.]+)'))
    beacon_fmin = tonumber(BEACON:match('"fps_min"%s*:%s*([%d%.]+)'))
    beacon_favg = tonumber(BEACON:match('"fps_avg"%s*:%s*([%d%.]+)'))
end

local result = {
    scenario      = __scenario,
    ok            = executed and (run_err == nil),
    run_err       = run_err,
    kick_reason   = KICK,
    kick_report   = KICK_REPORT,
    heartbeats    = #HB_TOKENS,
    sync_calls          = __sync_calls,
    client_clock_skew_s = __client_clock_skew_s,
    auth_init_host      = __auth_init_host,
    script_bytes  = __scr_bytes,
    executed      = executed,
    frames_total  = sched.frame,
    handoff_frame = handoff_frame,
    load_s        = load_s and tonumber(string.format('%.4f', load_s)) or nil,
    driver_fps_min = fmin and tonumber(string.format('%.2f', fmin)) or nil,
    driver_fps_avg = favg and tonumber(string.format('%.2f', favg)) or nil,
    frames_below_60 = below60,
    beacon_load_s = beacon_load,
    beacon_fps_min= beacon_fmin,
    beacon_fps_avg= beacon_favg,
    beacon_sent   = (BEACON ~= nil),
    key_len_seen  = genv_c.__AEGIS_KEYLEN,
    events        = EVENTS,
    fps_series    = fps,
}
print(json_encode(result))
