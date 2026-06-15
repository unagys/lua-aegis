--@ Pet Finder E2E client funcs — paste this block into the hub.
-- - drop-in for pets_funcs.__function.aegis_seal / aegis_open. the wire stays ONE `d` param:           --
-- -   aegis_seal(payload) -> string   becomes ?d=<sealed>                                              --
-- -   aegis_open(raw)     -> table    decodes the response body                                        --
-- - the AK1 cipher + SHA-256/HMAC primitives below are lifted byte-for-byte from loader.template.lua,  --
-- - which is already proven compatible with the server's core/crypto/ak1.ts + envelope.ts. the key     --
-- - material is derived from your script_key + a baked pepper that MUST match _pf_envelope.ts on the   --
-- - server. NOTE: the pepper is not a real secret (it ships in this script); it only raises the bar    --
-- - above "knows the key + the algorithm". the real gate is server-side (valid key + nonce + limits).  --
-- -                                                                                                     --
-- - WEBSOCKET (super-realtime): the optional `pets_aegis.ws` block near the bottom adds a persistent    --
-- - socket that PUSHES sync + STREAMS live matches (wss://<host>/ws/pet_finder?k=...). every WS frame   --
-- - is sealed with the SAME aegis_seal/aegis_open (just a `t` discriminator added), so it inherits the  --
-- - HTTP path's tamper-evidence + replay defense. it auto-reconnects and falls back to HTTP on any drop. --

local http_service = game:GetService("HttpService")

local pets_aegis = {}

-- - WIRE THIS to the same script_key the hub sends as ?k=. set once after the hub resolves the key.    --
pets_aegis.key = ""   -- e.g. pets_aegis.key = your_script_key_variable

-- - MUST equal __PF_PEPPER in controller/v1/pet_finder/_pf_envelope.ts (byte-for-byte).               --
local pepper = "lua-aegis::pet_finder::e2e::v1"

--#region ══╗ SHA-256 + HMAC ╔══════════════════════════════════════════════════════════════
do
    local bxor, band, bnot, lshift, rshift, rrotate =
        bit32.bxor, bit32.band, bit32.bnot, bit32.lshift, bit32.rshift, bit32.rrotate

    local k_const = {
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    }

    local function be_u32(s, i)
        return lshift(s:byte(i), 24) + lshift(s:byte(i+1), 16) + lshift(s:byte(i+2), 8) + s:byte(i+3)
    end

    local function u32_to_be(n)
        return string.char(band(rshift(n, 24), 0xff), band(rshift(n, 16), 0xff), band(rshift(n, 8), 0xff), band(n, 0xff))
    end

    local function sha256(msg)
        local h0, h1, h2, h3, h4, h5, h6, h7 =
            0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
            0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19

        local len_bits = #msg * 8
        local padded   = msg .. string.char(0x80)
        local pad_to   = (56 - (#padded % 64)) % 64
        padded         = padded .. string.rep("\0", pad_to)
        padded         = padded .. "\0\0\0\0" .. u32_to_be(len_bits % 0x100000000)

        local w = {}
        for chunk_start = 1, #padded, 64 do
            for i = 0, 15 do
                w[i + 1] = be_u32(padded, chunk_start + i * 4)
            end
            for i = 17, 64 do
                local s0 = bxor(rrotate(w[i-15], 7), rrotate(w[i-15], 18), rshift(w[i-15], 3))
                local s1 = bxor(rrotate(w[i-2], 17), rrotate(w[i-2], 19), rshift(w[i-2], 10))
                w[i] = band(w[i-16] + s0 + w[i-7] + s1, 0xffffffff)
            end

            local a, b, c, d, e, f, g, hh = h0, h1, h2, h3, h4, h5, h6, h7
            for i = 1, 64 do
                local s1    = bxor(rrotate(e, 6), rrotate(e, 11), rrotate(e, 25))
                local ch    = bxor(band(e, f), band(bnot(e), g))
                local temp1 = band(hh + s1 + ch + k_const[i] + w[i], 0xffffffff)
                local s0    = bxor(rrotate(a, 2), rrotate(a, 13), rrotate(a, 22))
                local maj   = bxor(band(a, b), band(a, c), band(b, c))
                local temp2 = band(s0 + maj, 0xffffffff)
                hh = g; g = f; f = e
                e  = band(d + temp1, 0xffffffff)
                d  = c; c = b; b = a
                a  = band(temp1 + temp2, 0xffffffff)
            end

            h0 = band(h0 + a, 0xffffffff); h1 = band(h1 + b, 0xffffffff)
            h2 = band(h2 + c, 0xffffffff); h3 = band(h3 + d, 0xffffffff)
            h4 = band(h4 + e, 0xffffffff); h5 = band(h5 + f, 0xffffffff)
            h6 = band(h6 + g, 0xffffffff); h7 = band(h7 + hh, 0xffffffff)
        end

        return u32_to_be(h0) .. u32_to_be(h1) .. u32_to_be(h2) .. u32_to_be(h3)
            .. u32_to_be(h4) .. u32_to_be(h5) .. u32_to_be(h6) .. u32_to_be(h7)
    end

    local function hex_to_bytes(hex)
        local out = {}
        for i = 1, #hex, 2 do
            out[#out + 1] = string.char(tonumber(hex:sub(i, i + 1), 16) or 0)
        end
        return table.concat(out)
    end

    local function bytes_to_hex(s)
        local out = {}
        for i = 1, #s do out[#out + 1] = string.format("%02x", s:byte(i)) end
        return table.concat(out)
    end

    -- - HMAC-SHA256(key, msg) -> hex. a 64-char hex key is hex-decoded; anything else is raw bytes. -
    function pets_aegis.hmac_hex(key, msg)
        local key_bytes = (#key == 64 and key:match("^[0-9a-fA-F]+$")) and hex_to_bytes(key) or key
        if #key_bytes > 64 then key_bytes = sha256(key_bytes) end
        if #key_bytes < 64 then key_bytes = key_bytes .. string.rep("\0", 64 - #key_bytes) end

        local o_pad, i_pad = {}, {}
        for i = 1, 64 do
            local b = key_bytes:byte(i)
            o_pad[i] = string.char(bxor(b, 0x5c))
            i_pad[i] = string.char(bxor(b, 0x36))
        end
        return bytes_to_hex(sha256(table.concat(o_pad) .. sha256(table.concat(i_pad) .. msg)))
    end

    function pets_aegis.eq_ct(a, b)
        if #a ~= #b then return false end
        local diff = 0
        for i = 1, #a do diff = bxor(diff, bxor(a:byte(i), b:byte(i))) end
        return diff == 0
    end
end
--#endregion ══════════════════════════════════════════════════════════════════════════════

--#region ══╗ AK1 cipher ╔══════════════════════════════════════════════════════════════════
do
    local magic_0, magic_1, version = 0xae, 0x61, 0x01
    local sbox_seed = { 0x4c,0x55,0x41,0x2d,0x41,0x45,0x47,0x31,0x3a,0x53,0x42,0x58,0x2a }
    local alpha = "01379EGIJOQTabkl"

    local rev = {}
    for position = 1, 16 do rev[alpha:sub(position, position)] = position - 1 end

    local sbox = (function()
        local seed_length = #sbox_seed
        local array       = {}
        for index = 0, 255 do array[index] = index end
        local swap_index = 0
        for index = 0, 255 do
            swap_index = bit32.band(swap_index + array[index] + sbox_seed[(index % seed_length) + 1] + bit32.band(index * 7, 0xff), 0xff)
            array[index], array[swap_index] = array[swap_index], array[index]
        end
        return array
    end)()

    local function wire_decode(wire_string)
        if #wire_string % 2 ~= 0 then return nil end
        local output = {}
        for index = 1, #wire_string, 2 do
            local high_nibble = rev[wire_string:sub(index,     index    )]
            local low_nibble  = rev[wire_string:sub(index + 1, index + 1)]
            if high_nibble == nil or low_nibble == nil then return nil end
            output[#output+1] = bit32.bor(bit32.lshift(high_nibble, 4), low_nibble)
        end
        return output
    end

    local function key_schedule(key_bytes)
        local band, bxor = bit32.band, bit32.bxor
        local state = {}
        for index = 0, 255 do state[index] = index end
        local swap_index = 0
        local key_length = #key_bytes
        for index = 0, 255 do
            local current_key_byte = key_bytes[(index % key_length) + 1]
            local sbox_value       = sbox[band(bxor(current_key_byte, band(index * 7, 0xff)), 0xff)]
            swap_index = band(swap_index + state[index] + sbox_value, 0xff)
            state[index], state[swap_index] = state[swap_index], state[index]
        end
        for round = 0, 3 do
            for index = 0, 255 do
                local sbox_value = sbox[band(state[index] + round * 67, 0xff)]
                swap_index = band(swap_index + state[index] + sbox_value, 0xff)
                state[index], state[swap_index] = state[swap_index], state[index]
            end
        end
        return state
    end

    local function gen_stream(state, length)
        local band, bxor = bit32.band, bit32.bxor
        local output  = {}
        local index_i = 0
        local index_j = 0
        for iteration = 1, length do
            index_i = band(index_i + 1, 0xff)
            index_j = band(index_j + state[index_i] + sbox[index_i], 0xff)
            state[index_i], state[index_j] = state[index_j], state[index_i]
            local output_index = band(state[index_i] + state[index_j], 0xff)
            output[iteration]  = bxor(state[output_index], sbox[band(index_i + index_j, 0xff)])
        end
        return output
    end

    local function checksum(bytes, length)
        local band, bor, bxor, lshift, rshift = bit32.band, bit32.bor, bit32.bxor, bit32.lshift, bit32.rshift
        local accumulator = 0x61ae
        for index = 0, length - 1 do
            accumulator = band(bor(lshift(accumulator, 1), rshift(accumulator, 15)), 0xffff)
            accumulator = bxor(accumulator, bytes[index + 1], sbox[band(index, 0xff)])
        end
        return band(accumulator, 0xffff)
    end

    function pets_aegis.ak1_encrypt(plaintext, key)
        local key_bytes = {}
        for index = 1, #key do key_bytes[index] = key:byte(index) end
        local key_length = #key_bytes

        local salt = {}
        for index = 1, 8 do salt[index] = math.random(0, 255) end

        local composite = {}
        for index = 1, key_length do composite[index] = key_bytes[index] end
        for index = 1, 8 do
            composite[key_length + index] = bit32.bxor(salt[index], key_bytes[((index - 1) % key_length) + 1])
        end

        local plaintext_bytes = {}
        for index = 1, #plaintext do plaintext_bytes[index] = plaintext:byte(index) end
        local plaintext_length = #plaintext_bytes

        local state     = key_schedule(composite)
        local keystream = gen_stream(state, plaintext_length)
        local cipher    = {}
        for index = 1, plaintext_length do cipher[index] = bit32.bxor(plaintext_bytes[index], keystream[index]) end

        local frame = {}
        frame[#frame+1] = magic_0
        frame[#frame+1] = magic_1
        frame[#frame+1] = version
        for index = 1, 8 do frame[#frame+1] = salt[index] end
        frame[#frame+1] = bit32.band(bit32.rshift(plaintext_length, 24), 0xff)
        frame[#frame+1] = bit32.band(bit32.rshift(plaintext_length, 16), 0xff)
        frame[#frame+1] = bit32.band(bit32.rshift(plaintext_length,  8), 0xff)
        frame[#frame+1] = bit32.band(plaintext_length, 0xff)
        for index = 1, plaintext_length do frame[#frame+1] = cipher[index] end

        local chk = checksum(frame, #frame)
        frame[#frame+1] = bit32.band(bit32.rshift(chk, 8), 0xff)
        frame[#frame+1] = bit32.band(chk, 0xff)

        local out = {}
        for _, frame_byte in ipairs(frame) do
            out[#out+1] = alpha:sub(bit32.rshift(frame_byte, 4) + 1, bit32.rshift(frame_byte, 4) + 1)
            out[#out+1] = alpha:sub(bit32.band(frame_byte, 0xf) + 1, bit32.band(frame_byte, 0xf) + 1)
        end
        return table.concat(out)
    end

    function pets_aegis.ak1_decrypt(encoded, key)
        local frame = wire_decode(encoded)
        if not frame then return nil end
        local frame_length = #frame
        if frame_length < 17     then return nil end
        if frame[1] ~= magic_0   then return nil end
        if frame[2] ~= magic_1   then return nil end
        if frame[3] ~= version   then return nil end

        local salt = {}
        for index = 1, 8 do salt[index] = frame[3 + index] end

        local plaintext_length = bit32.bor(
            bit32.lshift(frame[12], 24), bit32.lshift(frame[13], 16),
            bit32.lshift(frame[14], 8), frame[15])
        if frame_length < plaintext_length + 17 then return nil end

        local cipher = {}
        for index = 1, plaintext_length do cipher[index] = frame[15 + index] end

        local given_chk = bit32.bor(bit32.lshift(frame[16 + plaintext_length], 8), frame[16 + plaintext_length + 1])
        if checksum(frame, 15 + plaintext_length) ~= given_chk then return nil end

        local key_bytes = {}
        for index = 1, #key do key_bytes[index] = key:byte(index) end
        local key_length = #key_bytes
        local composite  = {}
        for index = 1, key_length do composite[index] = key_bytes[index] end
        for index = 1, 8 do
            composite[key_length + index] = bit32.bxor(salt[index], key_bytes[((index - 1) % key_length) + 1])
        end

        local state     = key_schedule(composite)
        local keystream = gen_stream(state, plaintext_length)
        local plain     = {}
        for index = 1, plaintext_length do
            plain[index] = string.char(bit32.bxor(cipher[index], keystream[index]))
        end
        return table.concat(plain)
    end
end
--#endregion ══════════════════════════════════════════════════════════════════════════════

--#region ══╗ Key derivation + seal/open ╔══════════════════════════════════════════════════
local function derive_keys()
    local k = pets_aegis.key
    local ak1_key = pets_aegis.hmac_hex(pepper, "pf:ak1:" .. k):sub(1, 32)
    local env_key = pets_aegis.hmac_hex(pepper, "pf:env:" .. k)
    return ak1_key, env_key
end

local function gen_nonce()
    local out = {}
    for i = 1, 16 do out[i] = string.format("%02x", math.random(0, 255)) end
    return table.concat(out)
end

-- - aegis_seal(payload) -> string : encrypt+encode, becomes the ?d= param. -
function pets_aegis.aegis_seal(payload)
    local ak1_key, env_key = derive_keys()
    local b   = http_service:JSONEncode(payload)
    local ts  = os.time()
    local n   = gen_nonce()
    local sig = pets_aegis.hmac_hex(env_key, b .. "|" .. ts .. "|" .. n)
    local env = http_service:JSONEncode({ b = b, ts = ts, n = n, sig = sig })
    return pets_aegis.ak1_encrypt(env, ak1_key)
end

-- - aegis_open(raw) -> table|nil : decode+decrypt the sealed response body. -
function pets_aegis.aegis_open(raw)
    local ak1_key, env_key = derive_keys()
    local env_str = pets_aegis.ak1_decrypt(raw, ak1_key)
    if not env_str then return nil end

    local ok, decoded = pcall(function() return http_service:JSONDecode(env_str) end)
    if not ok or type(decoded) ~= "table" then return nil end
    if type(decoded.b) ~= "string" or type(decoded.n) ~= "string"
        or type(decoded.sig) ~= "string" or type(decoded.ts) ~= "number" then return nil end

    local expected = pets_aegis.hmac_hex(env_key, decoded.b .. "|" .. decoded.ts .. "|" .. decoded.n)
    if not pets_aegis.eq_ct(decoded.sig, expected) then return nil end
    if math.abs(os.time() - decoded.ts) > 60 then return nil end

    local body_ok, body = pcall(function() return http_service:JSONDecode(decoded.b) end)
    if not body_ok then return nil end
    return body
end
--#endregion ══════════════════════════════════════════════════════════════════════════════

--#region ══╗ WebSocket transport (optional — super-realtime) ╔══════════════════════════════
-- Self-contained, framework-agnostic. Wire it to your hub:
--   pets_aegis.key            = <script_key>
--   pets_aegis.ws.base_url    = "https://api.luaegis.net/api"   -- http(s) → ws(s), trailing /api stripped
--   pets_aegis.ws.on_match    = function(server) ... upsert your panel row ... end
--   pets_aegis.ws.is_active   = function() return your_hub_is_loaded end          -- supervisor gate
--   pets_aegis.ws_start()                                                          -- bring the socket up
--   pets_aegis.ws_stop()                                                           -- on hub unload: close + disable
-- Then route your transport: when pets_aegis.ws.active, sync via pets_aegis.ws_send_sync(record) and
-- find via pets_aegis.ws_find(params, subscribe); otherwise use your HTTP path. Frames reuse aegis_seal/
-- aegis_open, so the server opens them with scope 'pf_ws' exactly like the HTTP `d`.
pets_aegis.ws = {
    enabled            = true,
    base_url           = "",      -- e.g. "https://api.luaegis.net/api"
    obj                = nil,
    active             = false,
    subscribed         = false,
    generation         = 0,
    supervisor_running = false,
    last_frame_at      = 0,
    silence_threshold  = 60,      -- drop + reconnect if no server frame within N seconds
    max_reconnect      = 3,
    rid_seq            = 0,
    pending            = {},      -- rid -> { done, servers, need_sync }
    on_match           = nil,     -- function(server)               — a live match push
    on_result          = nil,     -- function(rid, servers, need_sync) — a find snapshot (optional)
    is_active          = function() return true end,                -- supervisor keep-alive gate
}

-- Derive the wss endpoint: strip a trailing /api, swap http→ws, append the channel + the key.
function pets_aegis.ws_url()
    local base = tostring(pets_aegis.ws.base_url or "")
    base = base:gsub("/+$", ""):gsub("/api$", ""):gsub("^http", "ws")
    local key = tostring(pets_aegis.key or "")
    local enc = key:gsub("[^%w%-_%.~]", function(c) return string.format("%%%02X", string.byte(c)) end)
    return base .. "/ws/pet_finder?k=" .. enc
end

-- Resolve the executor's WebSocket library (Potassium-style WebSocket.connect). nil ⇒ stay on HTTP.
function pets_aegis.ws_lib()
    if type(WebSocket) == "table" and type(WebSocket.connect) == "function" then return WebSocket end
    if type(websocket) == "table" and type(websocket.connect) == "function" then return websocket end
    return nil
end

function pets_aegis.ws_next_rid()
    pets_aegis.ws.rid_seq = (pets_aegis.ws.rid_seq or 0) + 1
    return "r" .. tostring(pets_aegis.ws.rid_seq)
end

-- Seal a { t = ..., ... } frame with aegis_seal, then Send. false ⇒ socket down (caller uses HTTP).
function pets_aegis.ws_send_frame(frame)
    local ws = pets_aegis.ws
    if not ws.active or not ws.obj then return false end
    local sealed  = pets_aegis.aegis_seal(frame)
    local send_fn = ws.obj.Send or ws.obj.send
    if type(send_fn) ~= "function" then return false end
    return pcall(send_fn, ws.obj, sealed) == true
end

-- Fire-and-forget sync over the socket. record = { job_id, game_id, place_id, players, max_players, pets }.
function pets_aegis.ws_send_sync(record)
    return pets_aegis.ws_send_frame({
        t           = "sync",
        job_id      = record.job_id,
        game_id     = record.game_id,   -- scope key (UniverseId) — must match the HTTP sync path
        place_id    = record.place_id,
        players     = record.players,
        max_players = record.max_players,
        pets        = record.pets,
    })
end

-- Open + dispatch one inbound frame. ANY frame resets the watchdog. result wakes the matching pending
-- find; match calls on_match; ping is reciprocated.
function pets_aegis.ws_handle_frame(raw)
    local ws = pets_aegis.ws
    ws.last_frame_at = os.clock()
    if type(raw) ~= "string" then return end
    local body = pets_aegis.aegis_open(raw)
    if type(body) ~= "table" or type(body.t) ~= "string" then return end

    if body.t == "ping" then
        pets_aegis.ws_send_frame({ t = "pong" })
    elseif body.t == "result" then
        local pending = type(body.rid) == "string" and ws.pending[body.rid]
        if pending then
            pending.servers   = body.servers or {}
            pending.need_sync = body.need_sync and true or false
            pending.done      = true
        end
        if type(ws.on_result) == "function" then
            pcall(ws.on_result, body.rid, body.servers or {}, body.need_sync and true or false)
        end
    elseif body.t == "match" then
        if type(body.server) == "table" and type(ws.on_match) == "function" then
            pcall(ws.on_match, body.server)
        end
    end
end

-- Find over the socket. params = { names, tiers, exclude_job, max, max_age }. subscribe=true also
-- registers a live push subscription. Waits up to ~4s for the snapshot; returns servers or nil (so the
-- caller falls back to HTTP). need_sync is surfaced via on_result — the integrator syncs then retries.
function pets_aegis.ws_find(params, subscribe)
    local ws = pets_aegis.ws
    if not ws.active then return nil end

    local rid = pets_aegis.ws_next_rid()
    local pending = { done = false }
    ws.pending[rid] = pending

    local sent = pets_aegis.ws_send_frame({
        t           = subscribe and "subscribe" or "query",
        rid         = rid,
        names       = params.names,
        tiers       = params.tiers,
        exclude_job = params.exclude_job,
        max         = params.max,
        max_age     = params.max_age,
    })
    if not sent then ws.pending[rid] = nil; return nil end

    local waited = 0
    while not pending.done and waited < 4 do
        task.wait(0.1)
        waited = waited + 0.1
    end
    ws.pending[rid] = nil
    if not pending.done then return nil end
    if pending.need_sync then return nil, "need_sync" end   -- integrator: sync once, then retry
    if subscribe then ws.subscribed = true end
    return pending.servers or {}
end

-- Close + drop the current socket (best-effort). Call before replacing it on reconnect and on
-- teardown so a dead socket's OnMessage can't keep firing and the TCP connection doesn't leak.
function pets_aegis.ws_close_socket()
    local ws = pets_aegis.ws
    local prev = ws.obj
    if not prev then return end
    ws.obj = nil
    pcall(function()
        local close_fn = prev.Close or prev.close
        if type(close_fn) == "function" then close_fn(prev) end
    end)
end

-- Stop the transport entirely: disable the supervisor + close the socket. Call from your hub's unload.
function pets_aegis.ws_stop()
    local ws = pets_aegis.ws
    ws.enabled    = false
    ws.active     = false
    ws.subscribed = false
    ws.generation = (ws.generation or 0) + 1
    pets_aegis.ws_close_socket()
end

-- Connect once + wire OnMessage / OnClose / watchdog. Generation guard ignores stale events.
function pets_aegis.ws_connect_and_wire()
    local ws  = pets_aegis.ws
    local lib = pets_aegis.ws_lib()
    if not lib then return false end
    if #tostring(pets_aegis.key or "") ~= 32 then return false end

    ws.generation = (ws.generation or 0) + 1
    local my_gen  = ws.generation

    -- close any previous socket before replacing it (stop its OnMessage, free the TCP connection).
    pets_aegis.ws_close_socket()

    local ok, obj = pcall(lib.connect, pets_aegis.ws_url())
    if not ok or not obj then return false end

    ws.obj           = obj
    ws.active        = true
    ws.subscribed    = false
    ws.last_frame_at = os.clock()

    local on_message = obj.OnMessage or obj.MessageReceived or obj.Message
    if on_message and type(on_message.Connect) == "function" then
        on_message:Connect(function(raw)
            -- drop frames from a socket we've already replaced so a lingering OnMessage on an old
            -- socket can't reset THIS generation's watchdog or mutate stale state.
            if my_gen ~= ws.generation then return end
            pcall(function() pets_aegis.ws_handle_frame(raw) end)
        end)
    end

    local on_close = obj.OnClose or obj.Closed
    if on_close and type(on_close.Connect) == "function" then
        on_close:Connect(function()
            if my_gen ~= ws.generation then return end
            ws.active     = false
            ws.subscribed = false
        end)
    end

    pcall(function() pets_aegis.ws_send_frame({ t = "hello" }) end)

    task.spawn(function()
        while ws.active and my_gen == ws.generation do
            task.wait(5)
            if not ws.active or my_gen ~= ws.generation then return end
            if (os.clock() - ws.last_frame_at) > ws.silence_threshold then
                ws.active     = false
                ws.subscribed = false
                return
            end
        end
    end)

    return true
end

-- Supervisor: first connect + reconnect-with-backoff, then a ~30s cool-down (HTTP fills every gap).
function pets_aegis.ws_start()
    local ws = pets_aegis.ws
    if ws.supervisor_running then return end
    if not ws.enabled then return end
    if not pets_aegis.ws_lib() then return end
    ws.supervisor_running = true
    task.spawn(function()
        local attempt = 0
        while ws.is_active() and ws.enabled do
            local connected = pets_aegis.ws_connect_and_wire()
            if connected then
                attempt = 0
                while ws.active and ws.is_active() and ws.enabled do task.wait(1) end
                if not (ws.is_active() and ws.enabled) then break end
            end
            attempt = attempt + 1
            local cooldown = (attempt > ws.max_reconnect) and 30 or (2 ^ attempt)
            if attempt > ws.max_reconnect then attempt = 0 end
            local waited = 0
            while waited < cooldown and ws.is_active() and ws.enabled do task.wait(1); waited = waited + 1 end
        end
        ws.supervisor_running = false
    end)
end
--#endregion ══════════════════════════════════════════════════════════════════════════════

-- - wire into the hub: set the key, then point the two hooks at these.            --
-- -   pets_aegis.key = <your script_key>                                          --
-- -   pets_funcs.__function.aegis_seal = pets_aegis.aegis_seal                    --
-- -   pets_funcs.__function.aegis_open = pets_aegis.aegis_open                    --
-- - (optional) wire the realtime socket — see the WebSocket transport region above. --
return pets_aegis
