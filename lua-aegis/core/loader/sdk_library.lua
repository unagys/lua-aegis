--[[
  Lua Aegis — SDK key-check library

  local api = loadstring(game:HttpGet("__AEGIS_BASE_URL__/sdk/library.lua"))()
  api.script_id = "your-script-uuid"
  local status = api.check_key(user_key)   -- { code, message, data? }
  if status.code == "KEY_VALID" then api.load_script() end

  The public surface is dispatched through a hashed-key metatable, and every check_key request is
  signed with a time-stamped digest the server re-derives — so calls can't be enumerated, forged, or
  replayed. The protected loader stays the real server-side gate.
]]

-- - constants: endpoint paths + digest mixing numbers. -- \\
local sync_constant = {
  path_to_check   = "/api/v3/keys/check",
  script_id_query = "?script_id=",
  key_query       = "&key=",
  path_to_loader  = "/scripts/v4/loaders/",
  sync_path       = "/server/sync",
  dot_lua         = ".lua",
  get_method      = "GET",
  home_base       = "__AEGIS_BASE_URL__",
  magic_numbers   = { 0x85ebca6b, 0xc2b2ae35, 0x27d4eb2f, 0x165667b1 },
}

-- - script identity + consume-once validated-key handoff state. -- \\
local __the_script_id        = ""
local __validated_handoff    = nil
local __validated_script_id  = ""
local __key_check_generation = 0
local __load_in_flight       = false

-- - sync state: clock offset (server_time - os.time()) so signed timestamps survive a skewed -- \\
-- - executor clock. resolved lazily; __clock_synced flips true only once we actually applied  -- \\
-- - a server time, so a failed sync never poisons the offset for the rest of the run.          -- \\
local __clock_offset = 0
local __picked_node  = ""
local __did_sync     = false
local __clock_synced = false

local sync_function = {}

-- - wrap as a C closure (hide upvalues, resist name hooks); identity fallback. -- \\
sync_function.keep_it_lowkey = (type(newcclosure) == "function" and newcclosure) or function(__the_function)
  return __the_function
end

-- - safe service reference; identity fallback. -- \\
sync_function.clone_it_twin = (type(cloneref) == "function" and cloneref) or function(__the_thing)
  return __the_thing
end

local __the_json_plug = sync_function.clone_it_twin(game:GetService("HttpService"))

-- - FNV-style rolling hash, used only to dispatch the public method names. -- \\
sync_function.which_one_you_want = function(__the_name)
  local __rollin = 2166136261
  for __where = 1, #__the_name do
    __rollin = (__rollin * 16777619 + string.byte(__the_name, __where)) % 4294967296
  end
  return __rollin
end

-- - precision-safe 32-bit left rotate; matches the server's TypeScript mirror on doubles. -- \\
sync_function.spin_it_left = function(__the_bits, __how_far)
  local __low_part  = __the_bits % (2 ^ (32 - __how_far))
  local __high_part = math.floor(__the_bits / (2 ^ (32 - __how_far)))
  return (__low_part * (2 ^ __how_far) + __high_part) % 4294967296
end

-- - bitwise XOR by walking each bit (no bit32 dependency). -- \\
sync_function.flip_them_bits = function(__left, __right)
  local __result, __place = 0, 1
  for __ignore = 1, 32 do
    if (__left % 2) ~= (__right % 2) then __result = __result + __place end
    __left, __right, __place = math.floor(__left / 2), math.floor(__right / 2), __place * 2
  end
  return __result
end

-- - custom 128-bit signing digest. mirrors core/security/sdk_hash.ts bit-for-bit. -- \\
sync_function.cook_the_hash = function(__the_message)
  local __the_state       = { 0x9e3779b1, 0x7f4a7c15, 0x2545f491, 0xc2b2ae35 }
  local __how_long        = #__the_message
  local __how_many_chunks = math.max(1, math.ceil(__how_long / 4))

  for __chunk_at = 0, __how_many_chunks - 1 do
    local __offset     = __chunk_at * 4
    local __byte_one   = (__offset + 1 <= __how_long) and string.byte(__the_message, __offset + 1) or 0
    local __byte_two   = (__offset + 2 <= __how_long) and string.byte(__the_message, __offset + 2) or 0
    local __byte_three = (__offset + 3 <= __how_long) and string.byte(__the_message, __offset + 3) or 0
    local __byte_four  = (__offset + 4 <= __how_long) and string.byte(__the_message, __offset + 4) or 0
    local __the_word   = (__byte_one + __byte_two * 256 + __byte_three * 65536 + __byte_four * 16777216) % 4294967296

    local __slot  = __chunk_at % 4
    local __mixin = (__the_state[__slot + 1] + __the_word) % 4294967296
    __mixin = (__mixin + sync_constant.magic_numbers[__slot + 1]) % 4294967296
    __mixin = sync_function.spin_it_left(__mixin, 13)
    __mixin = (__mixin * 5 + 0x165667b1) % 4294967296
    __mixin = sync_function.spin_it_left(__mixin, 17)
    __the_state[__slot + 1] = __mixin

    local __next_slot = (__slot + 1) % 4
    __the_state[__next_slot + 1] = sync_function.flip_them_bits(__the_state[__next_slot + 1], sync_function.spin_it_left(__mixin, 11))
  end

  __the_state[1] = sync_function.flip_them_bits(__the_state[1], __how_long % 4294967296)

  for __round = 0, 3 do
    for __slot = 0, 3 do
      local __mixin = __the_state[__slot + 1]
      __mixin = sync_function.flip_them_bits(__mixin, sync_function.spin_it_left(__the_state[((__slot + 1) % 4) + 1], 7))
      __mixin = (__mixin + sync_constant.magic_numbers[((__slot + __round) % 4) + 1]) % 4294967296
      __mixin = sync_function.spin_it_left(__mixin, 13)
      __mixin = (__mixin * 5) % 4294967296
      __the_state[__slot + 1] = __mixin
    end
  end

  return string.format("%08x%08x%08x%08x", math.floor(__the_state[1]), math.floor(__the_state[2]), math.floor(__the_state[3]), math.floor(__the_state[4]))
end

-- - resolve the executor http transport (request > http.request; no legacy syn/fluxus). -- \\
sync_function.find_the_plug = function()
  return (type(request) == "function" and request)
    or (type(http) == "table" and type(http.request) == "function" and http.request)
end

-- - exact server-compatible key shape. historical keys may contain letters and digits. -- \\
sync_function.key_shape_ok = function(__candidate)
  return type(__candidate) == "string"
    and #__candidate == 32
    and not __candidate:find("[^a-zA-Z0-9]")
end

-- - opaque server-minted handoff shape; the protected loader verifies its signature and expiry. -- \\
sync_function.handoff_shape_ok = function(__candidate)
  return type(__candidate) == "string"
    and #__candidate >= 64
    and #__candidate <= 4096
    and __candidate:sub(1, 4) == "LH2."
end

-- - hit /sync once: server time + regional node list. returns the data table, or nil on any failure. -- \\
sync_function.we_syncin_it = function(__the_plug)
  local __it_worked, __the_response = pcall(__the_plug, {
    Url     = sync_constant.home_base .. sync_constant.sync_path,
    Method  = sync_constant.get_method,
    Headers = { ["Content-Type"] = "application/json" },
  })
  if not __it_worked or type(__the_response) ~= "table" or type(__the_response.Body) ~= "string" then
    return nil
  end
  -- - sync is a flat payload (st/cf/nodes), no { success, data } envelope. read it directly. -- \\
  local __it_parsed, __the_data = pcall(function() return __the_json_plug:JSONDecode(__the_response.Body) end)
  if not __it_parsed or type(__the_data) ~= "table" then
    return nil
  end
  return __the_data
end

-- - validate a node before we trust it: https only + SAME registrable domain as home_base, so a   -- \\
-- - compromised /server/sync can't make us send the key to an attacker host. mirrors the loader's  -- \\
-- - __gate_node. returns the cleaned node url, or nil to reject (→ caller stays on home_base).       -- \\
sync_function.gate_node = function(__raw)
  local __node = tostring(__raw or "")
  if __node:sub(-1) == "/" then __node = __node:sub(1, -2) end
  if __node:sub(1, 8) ~= "https://" then return nil end
  local __base_host = sync_constant.home_base:match("^https?://([^/]+)")
  local __node_host = __node:match("^https://([^/]+)")
  if not __base_host or not __node_host then return nil end
  local __dom = __base_host:match("([%w%-]+%.[%w%-]+)$")   -- - registrable domain (luaegis.net) -- \\
  if not __dom then return nil end
  if __node_host == __dom or __node_host:sub(-(#__dom + 1)) == ("." .. __dom) then return __node end
  return nil
end

-- - lazy, runs once: sync the clock offset from server time (for the signed _clienttime) AND pick a -- \\
-- - geo-nearest node (validated). on any failure offset stays 0 + node stays home_base → check_key   -- \\
-- - never breaks because of sync.                                                                    -- \\
sync_function.get_em_synced = function(__the_plug)
  if __did_sync then return end
  local __synced = sync_function.we_syncin_it(__the_plug)
  -- - transport/parse failure: DON'T latch — leave __did_sync false so the next call retries. a    -- \\
  -- - single failed sync must not lock the offset to 0 (skewed clock) for the whole execution.     -- \\
  if type(__synced) ~= "table" then return end
  if tonumber(__synced.st) then
    __clock_offset = tonumber(__synced.st) - os.time()
    __clock_synced = true
  end
  if type(__synced.nodes) == "table" and #__synced.nodes > 0 then
    local __pick = sync_function.gate_node(__synced.nodes[math.random(1, #__synced.nodes)])
    if __pick then __picked_node = __pick end
  end
  __did_sync = true
end

-- - base url for check_key: the validated regional node if we picked one, else home_base. -- \\
sync_function.where_we_at = function()
  return (__picked_node ~= "" and __picked_node) or sync_constant.home_base
end

-- - check_key: signs the request with two time-stamped digests the server re-derives. -- \\
sync_function.we_checkin_the_key = sync_function.keep_it_lowkey(function(__key_they_gave)
  __key_check_generation = __key_check_generation + 1
  local __this_generation = __key_check_generation
  __validated_handoff     = nil
  __validated_script_id   = ""

  if __the_script_id == "" then
    return { code = "REQUEST_FAILED", message = "api.script_id is not set." }
  end

  local __clean_key = tostring(__key_they_gave or "")
  local __clean_sid = tostring(__the_script_id)
  if not sync_function.key_shape_ok(__clean_key) then
    return { code = "KEY_INCORRECT", message = "Key format is invalid." }
  end

  local __the_plug = sync_function.find_the_plug()
  if not __the_plug then
    return { code = "REQUEST_FAILED", message = "No HTTP request function available." }
  end

  -- - sync once: corrects the clock + picks a validated geo node before we sign. -- \\
  sync_function.get_em_synced(__the_plug)

  local __query     = sync_constant.path_to_check .. sync_constant.script_id_query .. __clean_sid .. sync_constant.key_query .. __clean_key

  -- - one attempt vs a base url → the server's { code, ... } data table, or a REQUEST_FAILED table. -- \\
  local function __attempt(__base, __headers)
    local __it_worked, __the_response = pcall(__the_plug, {
      Url     = __base .. __query,
      Method  = sync_constant.get_method,
      Headers = __headers,
    })
    if not __it_worked or type(__the_response) ~= "table" or type(__the_response.Body) ~= "string" then
      return { code = "REQUEST_FAILED", message = "Could not reach the auth server." }
    end
    local __it_parsed, __the_data = pcall(function() return __the_json_plug:JSONDecode(__the_response.Body) end)
    if not __it_parsed or type(__the_data) ~= "table" or type(__the_data.data) ~= "table" then
      return { code = "REQUEST_FAILED", message = "Malformed auth response." }
    end
    return __the_data.data
  end

  -- - sign with the CURRENT clock offset (re-derived each send so a fresh sync re-signs cleanly), -- \\
  -- - then try the geo-nearest node first and fall back to home_base on transport failure.        -- \\
  local function __sign_and_send()
    local __right_now = tostring(os.time() + __clock_offset)
    local __headers   = {
      ["_clienttime"] = __right_now,
      ["_7s"]         = sync_function.cook_the_hash(__clean_key .. "_cfver1.0_" .. __clean_sid .. "_time_" .. __right_now),
      ["_z"]          = sync_function.cook_the_hash(__clean_sid .. "|" .. __clean_key .. "|" .. __right_now .. "|aegis"),
    }
    local __base   = sync_function.where_we_at()
    local __result = __attempt(__base, __headers)
    if type(__result) == "table" and __result.code == "REQUEST_FAILED" and __base ~= sync_constant.home_base then
      __result = __attempt(sync_constant.home_base, __headers)
    end
    return __result
  end

  local __result = __sign_and_send()

  -- - clock never synced (sync transport failed) + server says INCORRECT → the signature may have    -- \\
  -- - failed the ±time window on a skewed clock, NOT a wrong key. force one re-sync + retry before    -- \\
  -- - we trust the verdict. only fires when unsynced, so a genuinely wrong key costs at most 1 retry. -- \\
  if type(__result) == "table" and __result.code == "KEY_INCORRECT" and not __clock_synced then
    __did_sync = false
    sync_function.get_em_synced(__the_plug)
    if __clock_synced then __result = __sign_and_send() end
  end

  -- - the handoff is private SDK state, never part of the customer-visible status table. -- \\
  local __loader_handoff = nil
  if type(__result) == "table" then
    if sync_function.handoff_shape_ok(__result.loader_handoff) then
      __loader_handoff = __result.loader_handoff
    end
    __result.loader_handoff = nil
  end

  -- - a KEY_VALID response without LH2 cannot enter the protected loader securely. fail closed. -- \\
  if type(__result) == "table" and __result.code == "KEY_VALID" and __loader_handoff == nil then
    __result = { code = "REQUEST_FAILED", message = "Secure loader handoff is unavailable. Re-execute the script." }
  end

  -- - only the newest check may retain one credential, bound to the script id it checked. -- \\
  if __this_generation == __key_check_generation then
    if type(__result) == "table"
      and __result.code == "KEY_VALID"
      and sync_function.key_shape_ok(__clean_key)
      and tostring(__the_script_id) == __clean_sid then
      __validated_handoff   = __loader_handoff
      __validated_script_id = __clean_sid
    else
      __validated_handoff   = nil
      __validated_script_id = ""
    end
  end
  __loader_handoff = nil

  return __result
end)

-- - load_script: consume a validated key and pass it privately into the protected loader bootstrap. -- \\
sync_function.we_runnin_it = sync_function.keep_it_lowkey(function(__explicit_key)
  assert(__the_script_id ~= "", "api.script_id is not set")
  if __load_in_flight then error("api.load_script is already running", 0) end
  __load_in_flight = true

  local __did_run, __loader_result = pcall(function()
    if __explicit_key ~= nil and not sync_function.key_shape_ok(__explicit_key) then
      __validated_handoff   = nil
      __validated_script_id = ""
      error("api.load_script key is malformed", 0)
    end
    if __explicit_key ~= nil then
      local __status = sync_function.we_checkin_the_key(__explicit_key)
      __explicit_key = nil
      if type(__status) ~= "table" or __status.code ~= "KEY_VALID" then
        error((type(__status) == "table" and __status.message) or "Secure loader handoff failed", 0)
      end
    end

    local __clean_sid     = tostring(__the_script_id)
    local __handoff_value = nil
    if __validated_script_id == __clean_sid and sync_function.handoff_shape_ok(__validated_handoff) then
      __handoff_value = __validated_handoff
    end

    -- - consume retained state before fetching or yielding so every load attempt is one-shot. -- \\
    __validated_handoff   = nil
    __validated_script_id = ""
    if __handoff_value == nil then
      error("api.load_script requires a validated key", 0)
    end

    local __source = game:HttpGet(sync_constant.home_base .. sync_constant.path_to_loader .. __clean_sid .. sync_constant.dot_lua)
    local __loader, __compile_error = loadstring(__source)
    if type(__loader) ~= "function" then
      error(__compile_error or "Loader bootstrap could not compile.", 0)
    end
    return __loader(__handoff_value)
  end)

  __explicit_key   = nil
  __load_in_flight = false
  if not __did_run then error(__loader_result, 0) end
  return __loader_result
end)

-- - public surface: hashed-key dispatch; methods aren't enumerable; __metatable hides the metatable. -- \\
return setmetatable({}, {
  __metatable = false,
  __index = sync_function.keep_it_lowkey(function(_, __what_they_askin)
    local __hash = sync_function.which_one_you_want(tostring(__what_they_askin))
    if __hash == 1069670888 then return sync_function.we_checkin_the_key end  -- check_key
    if __hash == 1115187132 then return sync_function.we_runnin_it end        -- load_script
    if __hash == 2472788204 then return os.time() + __clock_offset end        -- server_time (synced)
    return nil
  end),
  __newindex = sync_function.keep_it_lowkey(function(_, __what_they_settin, __the_value)
    if sync_function.which_one_you_want(tostring(__what_they_settin)) == 2622993548 then
      local __next_script_id = tostring(__the_value or "")
      if __next_script_id ~= tostring(__the_script_id) then
        __key_check_generation = __key_check_generation + 1
        __validated_handoff    = nil
        __validated_script_id  = ""
      end
      __the_script_id = __next_script_id  -- script_id
    end
  end),
})
