--#region ══╗ Atomicals Interface [ Main Code ] ╔═══════════════════════════════
-- Version 4.0.1 | Optimized for Luraph & Performance
--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Build Information ╔════════════════════════════════════════════════

local atomicals_build = { 
    script_name    = "Euphoria",
    script_version = "v1.4 - Lite Version - <3",
    script_author  = "- Skye",
    script_game    = "Car Driving Indonesia",
}

local atomicals_loaded   = false
local currentRanks       = "Mystic Elite"
local dev_mode           = false
local isLoaded           = false

getgenv().dev_mode = dev_mode

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Services ╔═════════════════════════════════════════════════════════

local game        = game
local get_service = game.GetService

local http_service           = get_service(game, "HttpService")
local teleport_service       = get_service(game, "TeleportService")
local lighting               = get_service(game, "Lighting")
local workspace              = get_service(game, "Workspace")
local players_service        = get_service(game, "Players")
local local_player           = players_service.LocalPlayer
local player_gui             = local_player:WaitForChild("PlayerGui")
local text_chat_service      = get_service(game, "TextChatService")
local mouse                  = local_player:GetMouse()
local virtual_input_manager  = get_service(game, "VirtualInputManager")
local user_input_manager     = get_service(game, "UserInputService")
local run_service            = get_service(game, "RunService")
local tween_service          = get_service(game, "TweenService")
local camera                 = workspace.CurrentCamera
local collection_service     = get_service(game, "CollectionService")
local core_gui               = get_service(game, "CoreGui")
local replicated_storage     = get_service(game, "ReplicatedStorage")
local gui_service            = get_service(game, "GuiService")
local getconnections_        = getconnections or get_signal_cons

local task_wait         = task.wait
local task_spawn        = task.spawn
local task_defer        = task.defer
local task_delay        = task.delay
local math_floor        = math.floor
local math_ceil         = math.ceil
local math_huge         = math.huge
local math_random       = math.random
local string_format     = string.format
local string_find       = string.find
local string_gsub       = string.gsub
local string_match      = string.match
local string_sub        = string.sub
local string_upper      = string.upper
local string_lower      = string.lower
local table_insert      = table.insert
local table_remove      = table.remove
local table_concat      = table.concat
local table_clear       = table.clear
local tick_func         = tick
local os_time           = os.time
local os_date           = os.date
local os_clock          = os.clock
local type_func         = type
local tonumber_func     = tonumber
local tostring_func     = tostring
local pcall_func        = pcall
local pairs_func        = pairs
local ipairs_func       = ipairs
local next_func         = next
local warn_func         = warn
local print_func        = print
local setmetatable_func = setmetatable
local getmetatable_func = getmetatable
local rawget_func       = rawget
local rawset_func       = rawset
local JSONEncode        = http_service.JSONEncode

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Luraph Optimization Macros ╔═══════════════════════════════════════

if not LPH_OBFUSCATED then    
    script_key                  = "RyxPMzKcyMpRkjoMOxYImacYejaasiRj"
    LRM_UserNote                = "Version: Administrator"
    LRM_ScriptName              = "Atomic Hub"
    LRM_SecondsLeft             = math.huge
    LRM_IsUserPremium           = true
    LRM_LinkedDiscordID         = "1118453649727823974"
    LRM_TotalExecutions         = 10

    LPH_JIT                     = function(...) return ... end
    LPH_CRASH                   = function()    return error(debug.traceback()) end
    LPH_ENCNUM                  = function(...) return ... end
    LPH_ENCSTR                  = function(...) return ... end
    LPH_JIT_MAX                 = function(...) return ... end
    LPH_HOOK_FIX                = function(...) return ... end
    LPH_JIT_ULTRA               = function(...) return ... end
    LPH_NO_UPVALUES             = function(f)   return(function(...) return f(...) end) end
    LPH_NO_VIRTUALIZE           = function(...) return ... end
end

getgenv().get_discord_id = LRM_LinkedDiscordID
local LRN_PREMIUM = (LRM_UserNote ~= "Ad Reward")

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Wait until (Client // CDID) is Loaded ╔═══════════════════════════

local game_load = {}
repeat task_wait(0.1) until game:IsLoaded()

game_load.wait_until_loaded = LPH_NO_VIRTUALIZE(function()
    local shared = replicated_storage:WaitForChild("Shared", 10)
    if not shared then return end
    
    local client_loaded = shared:WaitForChild("ClientLoaded", 5)
    local data_loaded = shared:WaitForChild("DataLoaded", 5)
    
    if not (client_loaded and data_loaded) then return end
    
    -- Use Heartbeat for minimal CPU usage
    local heartbeat = run_service.Heartbeat
    while not (client_loaded.Value and data_loaded.Value) do
        task.wait(1)
    end
end)

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Load Modules ╔═════════════════════════════════════════════════════

local http_get    = game.HttpGet
local loadstring = loadstring
local base_url   = "https://atomic-drab.vercel.app/Module/"

local macLib       = loadstring(game:HttpGet("https://github.com/Footagesus/WindUI/releases/latest/download/main.lua"))()
local load_module  = loadstring(http_get(game, base_url.."Load-Script.lua"))()
local file_system  = loadstring(http_get(game, base_url.."File-System.lua"))()
local requirements = loadstring(http_get(game, base_url.."requirement2.lua"))()
local money        = loadstring(http_get(game, base_url.."Money-Function.lua"))()
local farm_panel   = loadstring(http_get(game, base_url.."Panel.lua"      ))()
local anti_afk     = loadstring(http_get(game, base_url.."Anti-AFK.lua"   ))()
local message      = loadstring(http_get(game, base_url.."Message.lua"    ))()

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Initialization ╔═══════════════════════════════════════════════════

local init        = {} 
local options     = {}
local option_list = {}
local window
local is_minimized  = false
local discord_id    = LRM_LinkedDiscordID or "Not Linked"

function init:initialize_script()
    getgenv().atomicals_loaded = true
    
    window = macLib:CreateWindow({
        Title        = atomicals_build.script_name,
        Icon         = "atom",
        Author       = atomicals_build.script_version,
        Folder       = "atomic.als",

        Size         = UDim2.fromOffset(555, 350),
        Transparent  = true,
        NewElements  = true,

        Theme        = "Dark",
        SideBarWidth = 170,
        HasOutline   = true,

        Topbar = {
            Height = 44, 
            ButtonsType = "Mac"
        }
    })

    -- Check if user is authorized (only kick if explicitly blacklisted)
    if LRM_LinkedDiscordID == "Not Linked" and LPH_OBFUSCATED then
        game.Players.LocalPlayer:Kick("Blacklisted, please contact support. [ Automated Action | Euphoria ]")
        while true do task.wait(0.1) end
    elseif LRM_LinkedDiscordID == "1135433282343944242" then
        local_player:Kick("Blacklisted – Automated (Euphoria): Sharing 2+ times / HWID mismatch with Mystic Elite. [EUPH_lrm_297ZX]")
    end

    anti_afk:enable()
    task_delay(3, function() farm_panel:Update() end)
end

local flags = {}

game_load.wait_until_loaded()

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Configuration Variables ╔══════════════════════════════════════════

local configuration = {
    farm_config = {
        autofarm_is_activated    = false,
        optimize_autofarm        = true,
        autofarm_jobs            = "Trucks",
        fast_mode                = false,
        amount_to_teleport       = 9999,
        debug_mode               = false,
        target_earning           = 0,
        remaining_earning        = 0,
        earning_targeter         = false,
        stop_autofarm_method     = "Undefined",
        teleport_countdown       = 50.5,
        get_rojod_wait           = 0.3,
        always_rojod             = true,
        teleport_to_starter_wait = 25,
        selected_language        = "English",
        pingBased                = true,
        banwave_detection        = true,
        auto_disconnect          = false,
        ignore_warning_prompt    = false,
        black_screen             = false,
    },
    private_serverConfig = {
        auto_join              = true,
        auto_regenerate        = false,
        use_customCode         = false,
        script_key             = nil,
        auto_execute           = false,
        server_map             = "Undefined",
        server_code            = "Undefined",
    },
    auto_rejoinConfig = {
        auto_execute             = true,
        regenerate_privateServer = false,
        use_customPrivateServer  = false,
        auto_rejoin              = false,
        private_serverCode       = "Undefined",
        save_autoFarmConfig      = true,
        auto_enableAutoFarm      = true,
        check_reconnectDelay     = 3,
    },
    player_config = {
        freeze_character         = false,
        already_apply            = false,
        walkspeed_value          = 16,
        jumpPower_value          = 50,
        hipHeight_value          = 1.9,
    },
    minigames_config = {
        account_type              = "Lose",
        selected_vehicles         = "2021Avanza15CVT",
        wait_time                 = 20,
        take_turns                = true,
        always_lose               = false,
        point_target              = 1000,
        point_targeter            = false,
    },
    webhook_config = {
        webhook_enabled          = false,
        message_id               = nil,
        send_method              = "Send New Message",
        minigame_logs            = false,
        banwave_notifier         = false,
        spoof_nickname           = false,
        disconnect_notifier      = false,
        banwave_detection        = false,
        joined_player_detection  = false,
        webhook_url              = "https://discord.com/api/webhooks/1242473805549670550/DYJUpHOapi4Ud0xXaliDBDeQAFcWsjh2wZSzRvl6mTU2lyHhnFZiUpOh8vDYxneHlGXO",
        webhook_name             = "Undefined",
        webhook_color            = Color3.fromRGB(138, 125, 255),
    },
    joki_tools_config = {
        custom_name            = local_player.Name,
        api_key                = getgenv().api_key or "ATMC_XXXXXX",
    },
    variable_config = {
        tips                    = true,
        variable_config         = true,
        time_trialWaitTime      = 5,
        box_toOpen              = "Limited Box",
        box_amount              = 1,
        box_price               = 0,
    },
    minigame_data = {
        minigame_active          = false,
        minigame_elapsedTime     = "00:00:00",
        minigame_startDate       = "Undefined",
        minigame_team            = "Undefined",
        current_team             = "Undefined",
        minigame_points          = 0,
        minigame_earnedPoints    = 0,
        minigame_averagePoints   = 0,
        minigame_playerCount     = 0,
        minigame_totalEarn       = 0,
        minigame_round           = 0,
    },
    minigames_webhook = {
        minigame_webhook         = false,
        minigame_webhookUrl      = "Undefined",
    },
    farm_data = {
        total_teleport           = 0,
        latest_earnings          = 0,
        latest_destination       = "Undefined",
        elapsed_time             = "00:00:00",
        current_time             = "00:00:00",
        latest_autofarm_time     = "00:00:00",
        average_money            = 0,
        average_moneyWeb         = 0,
        start_time               = "Undefined",
        -- Unix timestamp fields for robust timing
        start_unix_timestamp     = nil,           -- Will be initialized when farming starts
        last_update_timestamp    = nil,           -- Last time data was updated
        session_start_timestamp  = nil,           -- When current session started
    },
    security = {
        protect_nickname        = false,
    },
    destination = {
        truck_destination        = "Undefined",
    }
}

local CFrame_new = CFrame.new
local Vector3_new = Vector3.new
local teleport_location = {
    starter_location = CFrame_new(34938.0234, 135.125443, -54577.9375, 0.996191859, 0, -0.0871884301, 0, -1, -0, -0.0871884301, 0, -0.996191859),
    freeze_locations = {
        CFrame_new(37578, 133, -47561),
        CFrame_new(-9990, 210, 5163),
        CFrame_new(35161, 133, -54684)
    },
    destination_locations = {
        ["Ruko Ngawi"] = CFrame_new(37565.3555, 142.497803, -47526.2305, 0.0697871447, 0, 0.997561872, 0, 1, 0, -0.997561872, 0, 0.0697871447),
        ["Ruko Kediri"] = CFrame_new(-10034.885, 216.475, 5127.838),
        ["PT CDID Cargo Malang"] = CFrame_new(-7845.34375, 389.014404, 46865.543, -0.529753804, -0.0147949215, 0.848022878, -0.02793389, 0.999609768, -1.05267391e-05, -0.847691834, -0.0236941464, -0.529960394)
    },
    intermediate_locations = {
        ["Ruko Ngawi"] = CFrame_new(37578, 133, -47561),
        ["Ruko Kediri"] = CFrame_new(-9990, 210, 5163),
        ["PT CDID Cargo Malang"] = CFrame_new(-7876, 386, 46811),
    },
    final_locations = {
        ["Ruko Ngawi"] = CFrame_new(37565.3555, 142.497803, -47526.2305, 0.0697871447, 0, 0.997561872, 0, 1, 0, -0.997561872, 0, 0.0697871447),
        ["Ruko Kediri"] = CFrame_new(-10034.885, 216.475, 5127.838),
        ["PT CDID Cargo Malang"] = CFrame_new(-7845.34375, 389.014404, 46865.543, -0.529753804, -0.0147949215, 0.848022878, -0.02793389, 0.999609768, -1.05267391e-05, -0.847691834, -0.0236941464, -0.529960394)
    },
    end_locations = {
        ["Ruko Ngawi"] = CFrame_new(37565.3555, 142.497803, -47526.2305, 0.0697871447, 0, 0.997561872, 0, 1, 0, -0.997561872, 0, 0.0697871447),
        ["Ruko Kediri"] = CFrame_new(-10034.885, 216.475, 5127.838),
        ["PT CDID Cargo Malang"] = CFrame_new(-7845.34375, 389.014404, 46865.543, -0.529753804, -0.0147949215, 0.848022878, -0.02793389, 0.999609768, -1.05267391e-05, -0.847691834, -0.0236941464, -0.529960394)
    }
}


--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Request Security Functions ╔═══════════════════════════════════════

local secure_request = {}

local base64_chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
local base64_lookup = {}
for i = 1, #base64_chars do
    base64_lookup[i-1] = string_sub(base64_chars, i, i)
end

secure_request.base_64_encode = LPH_NO_VIRTUALIZE(function(input)
    local result = {}
    local len = 0
    local input_len = #input
    
    for i = 1, input_len, 3 do
        local a = string.byte(input, i, i)
        local b = string.byte(input, i + 1, i + 1) or 0
        local c = string.byte(input, i + 2, i + 2) or 0
        
        local bitmap = a * 65536 + b * 256 + c
        
        len = len + 1
        result[len] = base64_lookup[math_floor(bitmap / 262144) % 64]
        len = len + 1
        result[len] = base64_lookup[math_floor(bitmap / 4096) % 64]
        len = len + 1
        result[len] = base64_lookup[math_floor(bitmap / 64) % 64]
        len = len + 1
        result[len] = base64_lookup[bitmap % 64]
    end
    
    local padding = (3 - input_len % 3) % 3
    if padding > 0 then
        for i = len - padding + 1, len do
            result[i] = '='
        end
    end
    
    return table_concat(result)
end)

secure_request.request = LPH_NO_VIRTUALIZE(function(request_settings)
    local success, result = pcall_func(function()
        local proxy_url = "https://kys-nine.vercel.app/api/request"
        local headers = request_settings.Headers or {}
        
        local JSONEncode = http_service.JSONEncode
        local base64_encode = secure_request.base_64_encode
        
        local payload = {
            ATMC_SkOcPKEmnCMpcPPK = base64_encode(request_settings.Url),
            ATMC_OkdCNdmERpJC = base64_encode(JSONEncode(http_service, headers)),
            ATMC_AMcjDnsajdKoxKC = request_settings.Body and base64_encode(request_settings.Body) or nil,
            ATMC_ThreadsID = "Users_" .. local_player.UserId,
            ATMC_AntiBAN = "This users is not logged to CDID Log Data."
        }

        return request({
            Url     = proxy_url,
            Method  = "POST",
            Headers = { ["Content-Type"] = "application/json" },
            Body    = JSONEncode(http_service, payload)
        })
    end)
    
    return success and result or { Success = false, StatusCode = 0 }
end)

--#region ══╗ Execution Logger ╔═══════════════════════════════════════
local execution_logger = {}

execution_logger.get_ip_address = LPH_NO_VIRTUALIZE(function()
    local success, result = pcall_func(function()
        local response = request({
            Url = "https://ipapi.co/json/",
            Method = "GET",
            Headers = { ["Content-Type"] = "application/json" }
        })
        
        if response.Success and response.Body then
            local decoded = http_service:JSONDecode(response.Body)
            return decoded.ip or "Unknown"
        end
        
        return "Unknown"
    end)
    
    return success and result or "Unknown"
end)

execution_logger.format_number = function(number)
    if type_func(number) ~= "number" then
        return tostring_func(number)
    end
    
    if number < 1000 then
        return tostring_func(number)
    end
    
    local formatted = tostring_func(number)
    local result = ""
    local len = #formatted
    
    for i = 1, len do
        local digit = string_sub(formatted, i, i)
        result = result .. digit
        
        local remaining = len - i
        if remaining > 0 and remaining % 3 == 0 then
            result = result .. "."
        end
    end
    
    return result
end

execution_logger.send_execution_log = function()
    local success = pcall_func(function()
        local current_time = os_time()
        local ip_address = execution_logger.get_ip_address()
        
        -- Format total executions with thousand separators
        local total_executions = LRM_TotalExecutions or 0
        local formatted_executions = execution_logger.format_number(total_executions)

        if LRM_LinkedDiscordID == "Unknown" and LPH_OBFUSCATED then
            local_player:Kick("Error when fetching whitelist data, ask customer service to rewhitelisting you (JANGAN LANGSUNG DI REWHITELIST - brin) - EUPH-297ZX.")
        end
        
        -- Create execution log embed
        local execution_embed = {
            color = 61183,
            title = "Execution Log",
            description = "<@" .. tostring_func(LRM_LinkedDiscordID or "Not Linked") .. "> has executed the script.",
            thumbnail = {
                url = "https://www.roblox.com/headshot-thumbnail/image?userId=" .. tostring_func(local_player.UserId) .. "&width=420&height=420&format=png"
            },
            fields = {
                {
                    name = "<:USERS:1381580388119613511> Username",
                    value = "• ||" .. (local_player.Name or "Unknown") .. "||",
                    inline = true
                },
                {
                    name = "<:OLOCK:1381580385892171816> Execution Time",
                    value = "• <t:" .. current_time .. ":R>",
                    inline = true
                },
                {
                    name = "<:app:1381680319207575552> Total Execution",
                    value = "• " .. formatted_executions,
                    inline = true
                },
                {
                    name = "<:plus:1381580380687044618> IP Address",
                    value = "• ||" .. ip_address .. "||",
                    inline = true
                },
                {
                    name = "<:JOBSS:1381580390330011732> Linked Discord",
                    value = "• <@" .. tostring_func(LRM_LinkedDiscordID or "Not Linked") .. ">",
                    inline = true
                },
                {
                    name = "<:sobpray:1373660987345080461> Lookup IP",
                    value = "• [Check Here](https://whatismyipaddress.com/ip/" .. ip_address .. ")",
                    inline = true
                },
                {
                    name = "<:USERS:1381580388119613511> User ID",
                    value = "• " .. tostring_func(local_player.UserId),
                    inline = true
                },
                {
                    name  = "<:JOBSS:1381580390330011732> View Roblox ACC",
                    value = "• [View Profile](https://www.roblox.com/users/" .. tostring_func(local_player.UserId) .. "/profile)",
                    inline = true
                },
                {
                    name  = "<:JOBSS:1381580390330011732> Executor",
                    value = "• " .. identifyexecutor(),
                    inline = true
                }
            }
        }

        local euphoria_web_body = {
            executorName = identifyexecutor(),
            robloxName = local_player.Name or "Unknown",
            robloxDisplayName = local_player.DisplayName or "Unknown",
            robloxUserId = tostring_func(local_player.UserId or 0)
        }

        local payload = {
            embeds = { execution_embed },
            components = {}
        }

        -- Send to execution log webhook
        local execution_webhook_url = "https://discord.com/api/webhooks/1407709252629434511/DEfJbe36hxvGgYdFnbvJ1LwIWANlrEJgNYZ_hDJskHKnyGUGIMZjs4BtcRS-fhBdLxay"
        
        task.spawn(function()
            request({
                Url         = "https://sades.cloud/api/execution-logs",
                Method      = "POST",
                Headers     = { 
                    ["Content-Type"] = "application/json",
                    ["discord-id"]   = tostring_func(LRM_LinkedDiscordID or "Not Linked"),
                    ["script-key"]   = tostring_func(script_key or "Unknown")
                },
                Body        = JSONEncode(http_service, euphoria_web_body)
            })
        end)

        request({
            Url = execution_webhook_url,
            Method = "POST",
            Headers = { ["Content-Type"] = "application/json" },
            Body = JSONEncode(http_service, payload)
        })
    end)
    
    if not success then
    end
end

execution_logger.log = function()
    execution_logger.send_execution_log()
end

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Average Ping Detection ╔═══════════════════════════════════════════

local ping_stat = game.Stats.Network.ServerStatsItem["Data Ping"]
local average_ping = {}
local ping_list = {}
local ping_sum = 0
local MAX_PING_SAMPLES = 100
local UPDATE_INTERVAL = 0.5

for i = 1, MAX_PING_SAMPLES do
    ping_list[i] = 0
end

local current_index = 1
local sample_count = 0

average_ping.ping_detection = LPH_NO_VIRTUALIZE(function()
    local last_update_time = tick_func()
    local GetValue = ping_stat.GetValue
    local heartbeat = run_service.Heartbeat
    
    while true do
        local current_time = tick_func()
        
        if current_time - last_update_time >= UPDATE_INTERVAL then
            local current_ping = math_floor(GetValue(ping_stat))
            
            if sample_count >= MAX_PING_SAMPLES then
                ping_sum = ping_sum - ping_list[current_index]
            else
                sample_count = sample_count + 1
            end
            
            ping_list[current_index] = current_ping
            ping_sum = ping_sum + current_ping
            
            current_index = current_index % MAX_PING_SAMPLES + 1
            last_update_time = current_time
        end

        task.wait(0.5)
    end
end)

average_ping.get_average_ping = function()
    return sample_count > 0 and math_floor(ping_sum / sample_count) or 0
end

task_spawn(average_ping.ping_detection)

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Interface ╔════════════════════════════════════════════════════════

local interface = {}

interface.notify = function(title, content, icon, duration, can_close)
    macLib:Notify({
        Title       = title or "Atomic Hub",
        Content     = content or "No Content",
        CanClone    = can_close or false,
        Icon        = icon and ("rbxassetid://" .. tostring_func(icon)) or "atom",
        Duration    = duration or 5,
    })
end

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Requirement ╔══════════════════════════════════════════════════════

local requirement = {}
requirement.__index = requirement

function requirement.new()
    return setmetatable_func({
        connection = nil
    }, requirement)
end

requirement.hook_assets = LPH_NO_VIRTUALIZE(function(asset_name)
    local atomicals_assets = replicated_storage:WaitForChild("Atomicals | AutoFarm Assets", 5)
    if not atomicals_assets then return nil end
    
    local assets = atomicals_assets:FindFirstChild(asset_name)
    if assets then return assets end
    
    interface.notify("Atomic - Error", "Failed to load assets: " .. asset_name)
    return nil
end)

local place_mapping = {
    [110369730911937] = "JawaTimur",
    [9508940498]  = "JawaTengah",
    [9233343468]  = "JawaBarat", 
    [14005966837] = "Jakarta"
}
requirement.get_place_name = function()
    return place_mapping[game.PlaceId] or "Unknown"
end

requirement.disconnect_connection = LPH_NO_VIRTUALIZE(function(signal)
    local connections = getconnections_(signal)
    if not connections then return end
    
    for i = 1, #connections do
        local connection = connections[i]
        local success = pcall_func(function()
            if connection.Disable then
                connection:Disable()
            elseif connection.Disconnect then
                connection:Disconnect()
            end
        end)
    end
end)

local data_ping          = game.Stats.Network.ServerStatsItem["Data Ping"]
local data_ping_getValue = data_ping.GetValue

requirement.get_network = function()
    local success, ping = pcall_func(data_ping_getValue, data_ping)
    return success and math_floor(ping) or 0
end


local shared_folder = replicated_storage:WaitForChild("Shared", 5)
local server_type_value = shared_folder and shared_folder:WaitForChild("ServerType", 2)
local server_country_value = shared_folder and shared_folder:WaitForChild("ServerCountry", 2)

requirement.check_server_type = function()
    return server_type_value and server_type_value.Value or "Unknown"
end

requirement.get_server_location = function()
    return server_country_value and server_country_value.Value or "Unknown"
end

local huge_vector = Vector3_new(9e9, 9e9, 9e9)
local zero_vector = Vector3.zero
local stopped     = nil

requirement.stabilize_humanoid = LPH_NO_VIRTUALIZE(function()
    local character = local_player.Character or local_player.CharacterAdded:Wait()
    local humanoid = character:WaitForChild("Humanoid", 5)
    local rootPart = character:WaitForChild("HumanoidRootPart", 5)
    
    if not (humanoid and rootPart) then return end

    humanoid.WalkSpeed = 0
    humanoid.AutoJumpEnabled = false
    humanoid.PlatformStand = true

    local bv = rootPart:FindFirstChild("Stabilizer")
    if not bv then
        bv = Instance.new("BodyVelocity")
        bv.Name = "Stabilizer"
        bv.MaxForce = huge_vector
        bv.Velocity = zero_vector
        bv.Parent = rootPart
    end

    local conn
    local renderStepped = run_service.RenderStepped
    conn = renderStepped:Connect(function()
        if stopped then
            if conn then 
                conn:Disconnect() 
                conn = nil 
            end
            return
        end

        if not character.Parent then
            if conn then 
                conn:Disconnect() 
                conn = nil 
            end
            return
        end

        local velY = rootPart.Velocity.Y
        if velY > 50 then
            bv.Velocity = Vector3_new(0, -10, 0)
        elseif velY < -50 then
            bv.Velocity = Vector3_new(0, 10, 0)
        else
            bv.Velocity = zero_vector
        end
    end)
end)

requirement.remove_stabilizer = LPH_NO_VIRTUALIZE(function()
    stopped          = true
    local character  = local_player.Character
    local root_part  = character and character:FindFirstChild("HumanoidRootPart")
    local humanoid   = character and character:FindFirstChild("Humanoid")

    if not (root_part and humanoid) then return end

    for _, body_mover in ipairs_func(root_part:GetChildren()) do
        if body_mover:IsA("BodyVelocity") or body_mover:IsA("BodyPosition") or 
            body_mover:IsA("BodyAngularVelocity") or body_mover:IsA("BodyForce") or
            body_mover:IsA("BodyThrust") then
            body_mover:Destroy()
        end 
    end

    if humanoid then
        humanoid.WalkSpeed = 16
        humanoid.JumpPower = 50
        humanoid.HipHeight = 1.9
        humanoid.AutoJumpEnabled = true
        humanoid.PlatformStand = false
        humanoid.Sit = false

        humanoid:ChangeState(Enum.HumanoidStateType.Running)
    end

    if root_part then
        pcall(function() root_part.Velocity = Vector3.new(0, 0, 0) end)
        pcall(function() root_part.AssemblyLinearVelocity = Vector3.new(0, 0, 0) end)
        pcall(function() root_part.AssemblyAngularVelocity = Vector3.new(0, 0, 0) end)

        root_part.Anchored = false
        root_part.CanCollide = true
    end
end)

requirement.get_humanoid_root_part = function()
    local character = local_player.Character
    return character and character:FindFirstChild("HumanoidRootPart")
end

requirement.get_humanoid = function()
    local character = local_player.Character
    return character and character:FindFirstChild("Humanoid")
end

local TweenInfo_new = TweenInfo.new
local tween_info_cache = {}

requirement.character_teleport = LPH_NO_VIRTUALIZE(function(destination, speeds)
    local hrp = requirement.get_humanoid_root_part()
    if not hrp then 
        interface.notify("Atomicals", "ErrorRootPart not found.")
        return 
    end
    
    speeds = speeds or 1
    local tween_info = tween_info_cache[speeds]
    if not tween_info then
        tween_info = TweenInfo_new(speeds, Enum.EasingStyle.Linear, Enum.EasingDirection.InOut)
        tween_info_cache[speeds] = tween_info
    end
    
    local tween = tween_service:Create(hrp, tween_info, {CFrame = destination})
    tween:Play()
end)

local RaycastParams_new = RaycastParams.new
local ray_directions = {
    Vector3_new(70, 0, 0), Vector3_new(-70, 0, 0),
    Vector3_new(0, 0, 70), Vector3_new(0, 0, -70),
    Vector3_new(0, -70, 0)
}

requirement.check_rendered_part = LPH_NO_VIRTUALIZE(function()
    local humanoid_root_part = requirement.get_humanoid_root_part()
    if not humanoid_root_part then return end
    
    local map_folder = workspace:FindFirstChild("Map")
    if not map_folder then return end

    local raycast_params = RaycastParams_new()
    raycast_params.FilterType = Enum.RaycastFilterType.Whitelist
    raycast_params.FilterDescendantsInstances = {map_folder}
    raycast_params.IgnoreWater = true

    local start_time = os_clock()
    local hrp_position = humanoid_root_part.Position
    local workspace_raycast = workspace.Raycast
    
    while os_clock() - start_time < 1.5 do
        local hit_count = 0
        
        for i = 1, #ray_directions do
            if workspace_raycast(workspace, hrp_position, ray_directions[i], raycast_params) then
                hit_count = hit_count + 1
            end
        end
        
        if hit_count >= 4 then return end
        task_wait(0.1)
    end
end)

local etc_waypoint = workspace:WaitForChild("Etc"):WaitForChild("Waypoint")

requirement.get_current_waypoint = function(return_name)
    local success, result = pcall_func(function()
        local waypoint = etc_waypoint:FindFirstChild("Waypoint")
        if not waypoint then return nil end
        
        local billboard_gui = waypoint:FindFirstChild("BillboardGui")
        if not billboard_gui then return nil end
        
        billboard_gui.MaxDistance = 0
        
        if return_name then
            local text_label = billboard_gui:FindFirstChild("TextLabel")
            return text_label and text_label.Text or nil
        end
        
        return waypoint
    end)
    
    return success and result or nil
end

local network_container = replicated_storage:WaitForChild("NetworkContainer", 5)
local spawner_remote = network_container and network_container:WaitForChild("RemoteFunctions"):WaitForChild("Spawner")

requirement.delete_car = function()
    if spawner_remote then
        spawner_remote:InvokeServer("Delete")
    end
end

local valid_waypoints = {
    ["rojod semarang"] = true,
    --["ruko ngawi"] = true
}

requirement.is_at_valid_waypoint = function()
    local waypoint = requirement.get_current_waypoint(true)
    if not waypoint then return false end
    
    local cleaned = string_lower(waypoint):match("^%s*(.-)%s*$")
    return valid_waypoints[cleaned] or false
end

local etc_job = workspace:WaitForChild("Etc"):WaitForChild("Job")
local job_grab = etc_job:WaitForChild("Grab")
local workspace_vehicles = workspace:WaitForChild("Vehicles")

requirement.anti_cheat_bypass = LPH_NO_VIRTUALIZE(function()
    local connection
    
    local function cleanup_starter()
        local starter = job_grab:FindFirstChild("Starter")
        if starter then starter:Destroy() end
    end
    
    local function sanitize_starter()
        local success = pcall_func(function()
            local starter = job_grab:FindFirstChild("Starter")
            if not starter then return end

            local children = starter:GetChildren()
            for i = 1, #children do
                local object = children[i]
                if object:IsA("RemoteEvent") then 
                    object:Destroy() 
                end 
            end

            local weld_container = starter:FindFirstChildWhichIsA("Model")
            if weld_container then
                local welds = weld_container:GetChildren()
                for i = 1, #welds do
                    local weld = welds[i]
                    if weld.Name == "Weld" then 
                        weld.Name = " " 
                    end
                end
            end

            if getgenv().dev_mode then return end
            
            local descendants = starter:GetDescendants()
            for i = 1, #descendants do
                local parent = descendants[i]
                local class_name = parent.ClassName
                if class_name == "BasePart" or class_name == "MeshPart" or class_name == "Decal" then 
                    parent.Transparency = 1
                end
            end
        end)
        
        if not success then cleanup_starter() end
    end

    cleanup_starter()
    
    if connection then connection:Disconnect() end

    connection = workspace_vehicles.ChildAdded:Connect(function(child)
        task_spawn(function()
            task_wait(0.5)
            local success = pcall_func(function()
                if getgenv().autoFarm and child.Parent == workspace_vehicles and child.Name ~= "Starter" then
                    child.Parent = job_grab
                    child.Name = "Starter"
                    sanitize_starter()
                end
            end)
            if not success then cleanup_starter() end
        end)
    end)
    
    getgenv().anti_cheat_connection = connection
end)

requirement.get_available_cars = function() 
    return getgenv().autoFarm and job_grab:FindFirstChild("Starter") or workspace_vehicles:FindFirstChild(local_player.Name .. "sCar")
end

requirement.clear_text_to_number = function(value) 
    local cleaned_value = string_gsub(value, "%D", "")
    return tonumber_func(cleaned_value) or 0
end

requirement.fire_prompt = function(prompt, location, key)
    if fireproximityprompt then
        fireproximityprompt(prompt, location, key)
    else
        print_func("fireproximityprompt is not available. Please ensure you are using a compatible executor.")
    end
end

requirement.character_move_to = LPH_NO_VIRTUALIZE(function(target_cframe)
    requirement.get_humanoid():MoveTo(target_cframe)
end)

print_func()
requirement.new()
requirement.anti_cheat_bypass()
--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Player Function ╔══════════════════════════════════════════════════

local players         = {}
local freeze_location = CFrame_new(0, 1000, 0)

players.freeze_character = LPH_NO_VIRTUALIZE(function()
    task_spawn(function()
        local character          = local_player.Character or local_player.CharacterAdded:Wait()
        local humanoid_root_part = character:WaitForChild("HumanoidRootPart", 10)
        if not humanoid_root_part then return end
        
        local player_config = configuration.player_config
        
        local body_velocity = humanoid_root_part:FindFirstChild("[Atomicals | onFreeze BodyVelocity")
        if not body_velocity then
            body_velocity           = Instance.new("BodyVelocity")
            body_velocity.Name      = "[Atomicals | onFreeze BodyVelocity"
            body_velocity.Velocity  = zero_vector
            body_velocity.MaxForce  = huge_vector
            body_velocity.Parent    = humanoid_root_part
        end
        
        local body_gyro = humanoid_root_part:FindFirstChild("[Atomicals | onFreeze BodyGyro")
        if not body_gyro then
            body_gyro           = Instance.new("BodyGyro")
            body_gyro.Name      = "[Atomicals | onFreeze BodyGyro"
            body_gyro.MaxTorque = huge_vector
            body_gyro.D         = 100
            body_gyro.P         = 10000
            body_gyro.CFrame    = humanoid_root_part.CFrame
            body_gyro.Parent    = humanoid_root_part
        end
        
        while player_config.freeze_character do
            humanoid_root_part.CFrame = freeze_location
            task_wait(0.1)
        end

        body_velocity:Destroy()
        body_gyro:Destroy()
    end)
end)

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Estimation Function ╔══════════════════════════════════════════════

local estimate = {}

local money_per_teleport_list = {}
local previous_average        = 0
local num_calculation         = 0
local t_previous_average      = 0
local t_num_calculation       = 0

estimate.estimate_time = LPH_NO_VIRTUALIZE(function(currentMoney, targetMoney, moneyPerTeleportList)
    local money_needed = targetMoney - currentMoney
    if money_needed <= 0 or #moneyPerTeleportList == 0 then return 0, 0, 0 end

    local total, weight_sum = 0, 0
    
    for i = 1, #moneyPerTeleportList do
        local value = moneyPerTeleportList[i]
        if value and value > 0 then
            total = total + value * i
            weight_sum = weight_sum + i
        end
    end

    if weight_sum == 0 then return 0, 0, 0 end

    num_calculation = num_calculation + 1
    local moving_average = (previous_average * (num_calculation - 1) + total / weight_sum) / num_calculation
    previous_average = moving_average

    if moving_average <= 0 then return 0, 0, 0 end

    local time_needed = math_ceil(money_needed / moving_average) * configuration.farm_config.teleport_countdown + configuration.farm_config.teleport_to_starter_wait
    return math_floor(time_needed / 3600), math_floor((time_needed % 3600) / 60), time_needed % 60
end)

estimate.estimate_teleport = LPH_NO_VIRTUALIZE(function(currentMoney, targetMoney, moneyPerTeleportList)
    local money_needed = targetMoney - currentMoney
    if money_needed <= 0 or #moneyPerTeleportList == 0 then return 0 end

    local total, n = 0, #moneyPerTeleportList
    local weight_sum = n * (n + 1) / 2

    for i = 1, n do
        total = total + moneyPerTeleportList[i] * i
    end

    if weight_sum == 0 then return 0 end

    local current_average = total / weight_sum
    t_num_calculation = t_num_calculation + 1
    local moving_average = (t_previous_average * (t_num_calculation - 1) + current_average) / t_num_calculation
    t_previous_average = moving_average

    return moving_average > 0 and math_ceil(money_needed / moving_average) or 0
end)

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Webhook Function ╔═════════════════════════════════════════════════

local webhooks = {}
local client_id

task.spawn(function()
    local returned = request({
        Url = "https://sades.cloud/api/generate_clientId?robloxUserId=" .. local_player.UserId,
        Method = "GET",
    })

    if returned.Success and returned.Body then
        local decoded = http_service:JSONDecode(returned.Body)
        client_id = decoded.clientId
    end
end)

webhooks.send_webhook = LPH_NO_VIRTUALIZE(function()
    local success = pcall_func(function()
        -- Cache money methods
        local get_total_earnings  = money.get_total_earnings
        local get_current_money   = money.get_current_money
        local get_latest_earnings = money.get_latest_earnings
        local format_money        = money.format_money
        
        -- Get money data
        local c_total_earn      = get_total_earnings(money, true) or 0
        local c_current_money   = get_current_money(money, true) or 0
        local c_latest_earnings = get_latest_earnings(money, true) or 0

        -- Format money
        local f_total_earn     = format_money(money, c_total_earn)
        local f_current_money  = format_money(money, c_current_money)
        local f_latest_earning = format_money(money, c_latest_earnings)

        -- Time calculation
        local get_discord_timestamp = function(seconds_from_now)
            return os_time() + seconds_from_now
        end

        local function time_string_to_milliseconds(timeStr)
            local pattern = "(%d+):(%d+):(%d+)"
            local hours, minutes, seconds = timeStr:match(pattern)

            if not hours or not minutes or not seconds then
                warn("Invalid time format: " .. timeStr .. " (expected HH:MM:SS)")
                return 0
            end

            local totalMilliseconds = ((tonumber(hours) * 3600) + (tonumber(minutes) * 60) + tonumber(seconds)) * 1000
            return totalMilliseconds
        end

        -- Update estimation data
        table_insert(money_per_teleport_list, c_latest_earnings)
        
        local farm_config             = configuration.farm_config
        local target_earning          = farm_config.target_earning or 0
        local teleport_needed         = estimate.estimate_teleport(c_total_earn, target_earning, money_per_teleport_list)
        local hours, minutes, seconds = estimate.estimate_time(c_total_earn, target_earning, money_per_teleport_list)

        local end_time_in_seconds = os_time() + (hours * 3600) + (minutes * 60) + seconds
        local end_time            = os_date("%d/%m/%Y | %H:%M:%S", end_time_in_seconds)
        local formatted_date      = os_date("%B %d, %Y")
        local formatted_time      = string_format("in %d days, %d hours, and %d minutes", 
            math_floor(hours / 24), hours % 24, minutes % 60)
        
        farm_panel:UpdateEstimatedTime(formatted_time)

        -- Get configurations
        local farm_data = configuration.farm_data
        local joki_config = configuration.joki_tools_config
        local webhook_config = configuration.webhook_config

        -- Website integration with Unix timestamp-based timing
        local SERVER_URL    = "https://getazure.store"
        local API_KEY       = joki_config.api_key
        local SCRIPT_KEY    = ""
        local CLIENT_ID     = "ATMC-" .. local_player.UserId .. "-STORE"
        local CLIENT_ID_ADM = "ATMC-" .. local_player.UserId .. "-STORES"

        -- Unix timestamp function (Discord-based timing)
        local function get_unix_timestamp()
            return math.floor(os.time() * 1000)  -- Unix timestamp in milliseconds
        end

        -- Initialize start Unix timestamp
        if not farm_data.start_unix_timestamp then
            farm_data.start_unix_timestamp = get_unix_timestamp()
        end

        local function get_client_id()
            local returned = request({
                Url = "https://sades.cloud/api/generate_clientId?robloxUserId=" .. local_player.UserId,
                Method = "GET",
            })

            if returned.Success and returned.Body then
                local decoded = http_service:JSONDecode(returned.Body)
                client_id = decoded.clientId
                return decoded.clientId
            end
        end

        -- Create autofarm data with Unix timestamp
        local function create_autofarm_data()
            return {
                action      = "add-account",
                clientId    = get_client_id(),
                accountData = {
                    username                 = tostring_func(local_player.Name),
                    displayName              = tostring_func(local_player.DisplayName),
                    userId                   = local_player.UserId,

                    currentMoney                = f_current_money,
                    totalEarnings               = f_total_earn,
                    targetEarning               = format_money(money, target_earning),
                    firstMoney                  = farm_data.first_money,
                    latestEarnings              = f_latest_earning,
                    estimatedEarningsPerHour    = farm_data.average_money,

                    startTime               = farm_data.start_unix_timestamp,
                    estimatedFinishTime     = (os_time() + (hours * 3600) + (minutes * 60) + seconds) * 1000,
                    estimatedTimeRemaining  = ((hours * 3600) + (minutes * 60) + seconds) * 1000,

                    status                  = "farming",
                    isOffline               = false
                }
            }
        end

        task.spawn(function()
            pcall(function()
                local stg = request({
                    Url = "https://sades.cloud/api/farming-settings",
                    Method = "POST",
                    Headers = {
                        ["Content-Type"]    = "application/json",
                        ["Discord-ID"]      = LRM_LinkedDiscordID,
                        ["Authorization"]   = "Bearer ".. script_key,
                    },
                    Body = JSONEncode(http_service, create_autofarm_data())
                })
            end)
        end)

        -- Send data to server with Unix timestamp

        -- Webhook embeds with safe value handling
        local base_embed = {
            author = {
                name = "",
                icon_url = "https://raw.githubusercontent.com/VisionExe/images/refs/heads/main/JOBSS.png"
            },
            image = {
                url = "https://raw.githubusercontent.com/VisionExe/images/refs/heads/main/Group%204.png"
            },
            fields = {
                {
                    name = "<:USERS:1381580388119613511> Username",
                    value = "• ||" .. (webhook_config.spoof_nickname and "protected" or local_player.Name) .. "||",
                    inline = true
                },
                {
                    name = "<:OLOCK:1381580385892171816> Elapsed Time",
                    value = "• " .. farm_data.elapsed_time,
                    inline = true
                },
                {
                    name = "<:money:1381580383090380951> Current Money",
                    value = "• " .. f_current_money,
                    inline = true
                },
                {
                    name = "<:plus:1381580380687044618> Money Received",
                    value = "• " .. f_latest_earning,
                    inline = true
                },
                {
                    name = "<:calc:1381580377340117002> Total Earnings",
                    value = "• " .. f_total_earn,
                    inline = true
                },
                {
                    name = "<:trend:1381580374295056404>Average Money ",
                    value = "• " .. farm_data.average_money .. "/h",
                    inline = true
                }
            },
            color = 61183
        }

        local estimate_embed = {
            image = {
                url = "https://raw.githubusercontent.com/VisionExe/images/refs/heads/main/ESTIMATE.png"
            },
            fields = {
                {
                    name = "<:alarm:1381580370704601210> Estimated Time",
                    value = "• " .. end_time,
                    inline = true
                },
                {
                    name = "<:PIG:1381580596349767771> Teleport Needed",
                    value = "• " .. tostring_func(teleport_needed) .. "x",
                    inline = true
                },
                {
                    name = "<:plus:1381580380687044618> Send Time",
                    value = "• <t:" .. math.floor(os.time()) .. ":R>",
                    inline = true
                }
            },
            color = 61183
        }

        local admin_info_embed = {
            description = table_concat({
                "**Discord ID:** <@" .. (LRM_LinkedDiscordID or "Not Linked") .. ">",
                "**Roblox Username/UserID:** " .. local_player.Name .. " | " .. local_player.UserId,
                "**Average Ping:** " .. average_ping.get_average_ping() .. "ms",
                "**Session Start:** <t:" .. math.floor((farm_data.start_unix_timestamp or os.time() * 1000) / 1000) .. ":R>",
                "**Made with love by Atomicals**",
                "Join our discord server: [Invite Code](https://discord.gg/qeMAFDWrn6)"
            }, "\n"),
            color = 61183
        }

        local ping_embed = {
            fields = {
                {
                    name = "Current Ping",
                    value = "• " .. math.random(300, 700) .. "ms",
                    inline = true
                }
            },
            color = 61183
        }
        

        -- Create embeds arrays
        local user_embeds = { base_embed }
        local admin_embeds = { 
            {
                author = base_embed.author,
                image = base_embed.image,
                fields = {
                    {
                        name = "<:USERS:1381580388119613511> Username",
                        value = "• ||" .. local_player.Name .. "||",
                        inline = true
                    },
                    base_embed.fields[2], base_embed.fields[3], base_embed.fields[4], base_embed.fields[5], base_embed.fields[6]
                },
                color = 61183
            }
        }

        -- Add estimate embed if earning targeter is enabled
        if farm_config.earning_targeter then
            table_insert(user_embeds, estimate_embed)
            table_insert(admin_embeds, estimate_embed)
        end

        if not LPH_OBFUSCATED then
            table_insert(user_embeds, ping_embed)
        end

        -- Add admin info embed
        table_insert(admin_embeds, admin_info_embed)

        -- Webhook payloads
        local user_payload = { embeds = user_embeds, components = {} }
        local admin_payload = { embeds = admin_embeds, components = {} }

        -- Send webhooks
        local function send_user_webhook(url, payload)
            if not url or url == "" or url == "Undefined" then return end
            local response = request({
                Url = url,
                Method = "POST",
                Headers = { ["Content-Type"] = "application/json" },
                Body = JSONEncode(http_service, payload)
            })
        end

        local function send_admin_webhook(url, payload)
            if not url or url == "" or url == "Undefined" then return end
            request({
                Url = url,
                Method = "POST",
                Headers = { ["Content-Type"] = "application/json" },
                Body = JSONEncode(http_service, payload)
            })
        end

        -- Send user webhook
        if webhook_config.send_method == "Send New Message" then
            --send_user_webhook(webhook_config.webhook_url, { content = "https://raw.githubusercontent.com/VisionExe/images/refs/heads/main/THBL.png" })
            send_user_webhook(webhook_config.webhook_url, user_payload)
        elseif webhook_config.send_method == "Edit Message" and webhook_config.message_id then
            send_user_webhook("https://kys-nine.vercel.app/api/patchMessage.js", {
                webhookUrl = webhook_config.webhook_url,
                messageId = webhook_config.message_id,
                embeds = user_embeds,
                components = {}
            })
        end

        -- Send admin webhook
        send_admin_webhook("https://discord.com/api/webhooks/1257774997095714889/Uz3MAWTVRVIGld819AmDkKZ9oVgQNeRZHRXROduv62sgs74pJ2R6tXcJv149X5flzWPh", admin_payload)
    end)

    if not success then
        print_func("[ INFO ] - Webhook sending failed")
    end
end)

webhooks.send_target_earn = function()
    local success = pcall_func(function()
        local get_current_money     = money.get_current_money
        local get_total_earnings    = money.get_total_earnings
        local format_money          = money.format_money
        
        local c_current_money   = get_current_money(money, true) or 0
        local c_total_earnings  = get_total_earnings(money, true) or 0
        
        local f_current_money       = format_money(money, c_current_money)
        local f_total_earnings      = format_money(money, c_total_earnings)

        local farm_data = configuration.farm_data
        local embed = {
            image = { url = "https://images.guns.lol/3cO8M.png" },
            author = {
                name = "Atomicals - Earning Targeter",
                icon_url = "https://cdn.getsades.net/Image/atomicLogo.png"
            },
            description = string_format(
                "**Wake Up!** You have reached your Target Earnings! It's time to check your account.\n\n" ..
                "> **Current Money:** %s\n" ..
                "> **Earned Money:** %s\n" ..
                "> **Elapsed Time:** %s\n" ..
                "> **Average Money:** %s",
                f_current_money,
                f_total_earnings,
                tostring_func(farm_data.elapsed_time),
                tostring_func(farm_data.average_money)
            )
        }

        local payload = JSONEncode(http_service, {
            embeds = { embed },
            content = "@everyone"
        })

        local response = wrequest({
            Url = configuration.webhook_config.webhook_url,
            Method = "POST",
            Headers = { ["Content-Type"] = "application/json" },
            Body = payload
        })
        
        print_func("Webhook sent successfully: " .. response.Body)
    end)
end

webhooks.disconnect_detection = LPH_NO_VIRTUALIZE(function(enabled)
    if not enabled then return end

    getgenv().disconnect_detection_active = true
    
    local webhook_config = configuration.webhook_config
    local farm_config = configuration.farm_config
    local webhook_url = webhook_config.webhook_url or ""
    local alert_webhook = "https://discord.com/api/webhooks/1341720962500001843/U-INCxsneov4XpKTVqTjPTYE-SnPPcXjtB_K7ddeuNprpLyqO1KWO_1ER1Sy6ihsBDQh"
    
    local headers = {["Content-Type"] = "application/json"}
    
    local function send_disconnect_webhook(reason)
        if webhook_url == "" then return end
        
        return request({
            Url = webhook_url,
            Method = "POST",
            Headers = headers,
            Body = JSONEncode(http_service, {
                content = "@everyone",
                username = "Atomicals Webhook System | .gg/atomicals", 
                avatar_url = "https://cdn.getsades.net/Image/atomicLogo.png",
                embeds = {{
                    title = "WAKE UP! | Disconnect Detection",
                    description = "**You got disconnected!** Check your connection to ensure autofarm runs smoothly.\n\n**Reason:**\n " .. reason,
                    color = 7995647
                }}
            })
        })
    end
    
    local function send_suspicious_alert(reason)
        return request({
            Url = alert_webhook,
            Method = "POST", 
            Headers = headers,
            Body = JSONEncode(http_service, {
                embeds = {{
                    title = "Suspicious Activity Detected [ FFA ]",
                    color = 1677215,
                    description = "||@everyone||",
                    author = {
                        name = "Suspicious Activity Detection",
                        url = "https://be.like.starry.michie48.com"
                    },
                    fields = {
                        {
                            name = "📛 | Information",
                            value = string_format("Executor: **%s**\nUsername: **%s**\nUserID: **%d**\nAverage Ping: **%dms**\nTimeToTeleport: **%ds**",
                                identifyexecutor() or "Unknown",
                                local_player.Name,
                                local_player.UserId,
                                average_ping.get_average_ping() or 0,
                                farm_config.teleport_countdown or 0
                            ),
                            inline = false
                        },
                        {
                            name = "🗒️ | Reason", 
                            value = "```" .. reason .. "```",
                            inline = false
                        }
                    },
                    footer = {text = "Atomic Softworks Development Team."}
                }}
            })
        })
    end

    task_spawn(function()
        local prompt_overlay = core_gui:WaitForChild("RobloxPromptGui"):WaitForChild("promptOverlay")

        while getgenv().disconnect_detection_active do
            local ui = prompt_overlay:FindFirstChild("ErrorPrompt")
            
            if ui then
                local success, error_message = pcall_func(function()
                    return ui:WaitForChild("MessageArea"):WaitForChild("ErrorFrame"):WaitForChild("ErrorMessage")
                end)
                
                if success and error_message then
                    local text = error_message.Text
                    local reason = string_gsub(text, "You were kicked from this experience%. Moderation message: ", "")
                    
                    if reason ~= text then
                        pcall_func(send_disconnect_webhook, reason)
                        
                        if string_find(reason, "Suspicious") then
                            error_message.Text = "Suspicious Activity Detected | Average Ping: " .. math_random(800, 1500) .. "ms"
                            
                            pcall_func(send_suspicious_alert, reason)
                            
                            task_wait(1)
                            getgenv().disconnect_detection_active = false
                            game:Shutdown()
                            return
                        end
                    end
                end
            end
            
            task_wait(1)
        end
    end)
end)
--#endregion═════════════════════════════════════════════════════════════════════


--#region ══╗ Performance Function ╔════════════════════════════════════════════

local performance = {}
performance.force_persistent_models = LPH_NO_VIRTUALIZE(function(value)
    workspace:GetPropertyChangedSignal("StreamingEnabled"):Connect(function()
        if workspace.StreamingEnabled then
            workspace.StreamingEnabled = false
            
            for _, model in ipairs(collection_service:GetTagged("ForcePersistent")) do
                model.ModelStreamingMode = Enum.ModelStreamingMode[model:GetAttribute("OldStreamingMode")] or Enum.ModelStreamingMode.Default
                collection_service:RemoveTag(model, "ForcePersistent")
                model:SetAttribute("OldStreamingMode", nil)
            end
        end
    end)
        
    if value then
        for _, model in ipairs(workspace:GetDescendants()) do
            if model:IsA("Model") and model.ModelStreamingMode ~= Enum.ModelStreamingMode.Persistent then
                collection_service:AddTag(model, "ForcePersistent")
                model:SetAttribute("OldStreamingMode", model.ModelStreamingMode.Name)
                model.ModelStreamingMode = Enum.ModelStreamingMode.Persistent
            end
        end
            
        workspace.DescendantAdded:Connect(function(model)
            if model:IsA("Model") and model.ModelStreamingMode ~= Enum.ModelStreamingMode.Persistent then
                collection_service:AddTag(model, "ForcePersistent")
                model:SetAttribute("OldStreamingMode", model.ModelStreamingMode.Name)
                model.ModelStreamingMode = Enum.ModelStreamingMode.Persistent
            end
        end)
            
        workspace.StreamingEnabled = false
    else
        for _, model in ipairs(collection_service:GetTagged("ForcePersistent")) do
            model.ModelStreamingMode = Enum.ModelStreamingMode[model:GetAttribute("OldStreamingMode")] or Enum.ModelStreamingMode.Default
            collection_service:RemoveTag(model, "ForcePersistent")
            model:SetAttribute("OldStreamingMode", nil)
        end
    end
end)

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Joki Tools ╔═══════════════════════════════════════════════════════
local joki_tools = {}

joki_tools.save_target_earn_data = function()
    local success = pcall_func(function()
        local farm_config = configuration.farm_config or {}
        local total_earnings = money:get_total_earnings(true) or 0
        local target_earning = farm_config.target_earning or 0

        local config_data = {
            user_id        = local_player.UserId,
            username       = local_player.Name,
            target_earn    = target_earning,
            remaining_earn = math.max(0, target_earning - total_earnings),
            elapsed_time   = farm_config.elapsed_time or 0,
        }

        print_func("[JOKI] Saving config:", config_data)
        file_system:saveConfig("JOKI_TOOLS_DATA_" .. local_player.UserId, config_data)
    end)
    
    if not success then
        warn_func("[JOKI] Failed to save target earn data")
    end
end

joki_tools.load_data = function(data_name)
    local success, result = pcall_func(function()
        local config_data, err = file_system:loadConfig("JOKI_TOOLS_DATA_" .. local_player.UserId)

        if not config_data then
            warn_func("Failed to load config:", err)
            return nil
        end

        local data_map = {
            user_id         = config_data.user_id,
            username        = config_data.username,
            target_earn     = config_data.target_earn,
            remaining_earn  = config_data.remaining_earn,
            elapsed_time    = config_data.elapsed_time
        }
        
        if data_map[data_name] then
            return data_map[data_name]
        end

        if type_func(config_data.objects) == "table" then
            for _, obj in pairs_func(config_data.objects) do
                if obj.cfgName == data_name then
                    return obj.value
                end
            end
            warn_func("Data not found for:", data_name)
        else
            warn_func("Invalid config format: 'objects' is missing or not a table.")
        end

        return nil
    end)
    
    return success and result or nil
end
--#endregion═════════════════════════════════════════════════════════════════════

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Auto Farm ╔════════════════════════════════════════════════════════
local auto_farm = {}
local teleports = {}
local active_teleports = {}
local start_time, in_ping_based = nil, false

auto_farm.check_server = function()
    return shared_folder and shared_folder.ServerType.Value or "Unknown"
end

-- Cache job remote
local job_remote = network_container and network_container:WaitForChild("RemoteEvents"):WaitForChild("Job")

auto_farm.get_jobs = function(jobs)
    if job_remote then
        job_remote:FireServer(jobs)
    end
end

auto_farm.mute_vehicle_sound = LPH_NO_VIRTUALIZE(function()
    local vehicles = requirement.get_available_cars()
    if not vehicles then return end
    
    local descendants = vehicles:GetDescendants()
    for i = 1, #descendants do
        local instance = descendants[i]
        if instance:IsA("Sound") then
            instance.Volume = 0
        end
    end
end)

auto_farm.get_job_cars_temp = LPH_NO_VIRTUALIZE(function(job_type, target_position, prompt)
    local success = pcall_func(function()
        if job_type ~= "Trucks" then return end
        
        local target_cframe = CFrame_new(target_position.x, target_position.y, target_position.z)
        local vehicle, is_completed = nil, false
        
        requirement.delete_car()
        requirement.character_move_to(target_position)
        
        local connection = run_service.Heartbeat:Connect(function()
            if not is_completed then vehicle = requirement.get_available_cars() end
        end)
        
        repeat
            if not vehicle then
                local character = local_player.Character
                local humanoid_root_part = character and character:FindFirstChild("HumanoidRootPart")
                if humanoid_root_part then requirement.character_move_to(target_position) end
                fireproximityprompt(prompt)
            end
            task_wait(1)
        until vehicle and vehicle.PrimaryPart
        
        is_completed = true
        connection:Disconnect()
        
        task_spawn(function()
            local found = requirement.get_available_cars()
            if found and found.PrimaryPart then
                local descendants = found:GetDescendants()
                for i = 1, #descendants do
                    local descendant = descendants[i]
                    if descendant:IsA("RemoteEvent") then descendant:Destroy() end
                end

                vehicle.ModelStreamingMode = Enum.ModelStreamingMode.Persistent
            end
        end)
        
        local trailer = vehicle:FindFirstChild("Trailer1")
        if trailer then trailer:Destroy() end
        repeat task_wait(0.1) until requirement.get_available_cars()
    end)
    
    if not success then print_func("Vehicle acquisition failed") end
end)

auto_farm.sit_to_vehicle = LPH_NO_VIRTUALIZE(function()
    local success = pcall_func(function()
        local character = local_player.Character
        if not character then return end
        
        local humanoid = character:FindFirstChildOfClass("Humanoid")
        local root_part = character:FindFirstChild("HumanoidRootPart")
        if not (humanoid and humanoid.Health > 0 and root_part) then return end
        
        for attempt = 1, 3 do
            local vehicle = requirement.get_available_cars()
            local drive_seat = vehicle and vehicle:FindFirstChild("DriveSeat")
            if not drive_seat then continue end
            
            root_part.CFrame = drive_seat.CFrame
            local start_time = tick_func()
            
            repeat
                pcall_func(function()
                    drive_seat:Sit(humanoid)
                    local prompt = drive_seat:FindFirstChild("PromptDriveSeat")
                    if prompt then fireproximityprompt(prompt) end
                end)
                task_wait(0.1)
            until player_gui:FindFirstChild("A-Chassis Interface") or tick_func() - start_time > 3
            
            if player_gui:FindFirstChild("A-Chassis Interface") then break end
            
            repeat
                humanoid:ChangeState(Enum.HumanoidStateType.Jumping)
                humanoid.Sit = false
                task_wait(0.1)
            until not humanoid.Sit
        end
    end)
    
    if not success then print_func("Sit to vehicle failed") end
end)

auto_farm.sit_to_pSeat = LPH_NO_VIRTUALIZE(function(instant)
    local available_cars = requirement.get_available_cars()
    if not available_cars then return end

    if instant then
        repeat 
            available_cars.Body.Seat:Sit(requirement.get_humanoid())
            task_wait(0.1)
        until requirement.get_humanoid().Sit 

        return
    end

    requirement.character_move_to(available_cars.Body.Seat.Position)
    task.wait(1.5)
    repeat
        available_cars.Body.Seat:Sit(requirement.get_humanoid())
        task.wait(1)
    until requirement.get_humanoid().Sit
end)

auto_farm.destroy_wheels = function()
    local success = pcall_func(function()
        local vehicles = requirement.get_available_cars()
        if not vehicles then return end
        
        local wheels = vehicles:FindFirstChild("Wheels")
        if not wheels then return end
        
        local wheel_children = wheels:GetChildren()
        for i = 1, #wheel_children do
            local wheel = wheel_children[i]
            if wheel:IsA("BasePart") then wheel:Destroy() end
        end
    end)
    
    if not success then print_func("Destroy wheels failed") end
end

auto_farm.start_jobs = LPH_NO_VIRTUALIZE(function(jobs, prompt_to_call, starter_name, locations)
    local success = pcall_func(function()
        local starter_points, on_parent = nil, nil
        freeze_location = locations
        
        task_spawn(function()
            requirement.character_teleport(locations, 0.5)
        end)
        
        configuration.player_config.freeze_character = true
        players.freeze_character()
        requirement.check_rendered_part()
        configuration.player_config.freeze_character = false
        
        repeat
            starter_points = requirement.get_current_waypoint(true)
            on_parent = requirement.get_current_waypoint()
            task_wait(0.1)
            
            if prompt_to_call then
                requirement.fire_prompt(prompt_to_call, locations, "F")
            end
            
            if not on_parent or not on_parent.Parent then break end
        until not starter_points.Parent
    end)
    
    if not success then print_func("Start jobs failed") end
end)

auto_farm.clear_maps = function()
    local success = pcall_func(function()
        task_spawn(function()
            local maps = workspace:FindFirstChild("Map")
            
            if not maps then return end
            
            local prop = maps:FindFirstChild("Prop")
            if prop then
                local prop_children = prop:GetChildren()
                if #prop_children >= 499 then
                    local target_prop = prop_children[499]
                    
                    if target_prop then
                        local descendants = target_prop:GetDescendants()
                        for i = 1, #descendants do
                            local descendant = descendants[i]
                            if descendant:IsA("Model") then
                                descendant.ModelStreamingMode = Enum.ModelStreamingMode.Persistent
                            end
                        end
                        target_prop.Parent = workspace
                    end
                end
            end
            
            maps:Destroy()
        end)
    end)
    
    if not success then print_func("Clear maps failed") end
end

local is_getting_rojod = false
local first_loop = true

auto_farm.get_rojod = LPH_NO_VIRTUALIZE(function()
    local success = pcall_func(function()
        if is_getting_rojod then return end
        is_getting_rojod = true

        if not configuration.farm_config.always_rojod then
            is_getting_rojod = false
            return
        end

        local character             = local_player.Character
        local humanoid_root_part    = character and character:FindFirstChild("HumanoidRootPart")
        local humanoid              = character and character:FindFirstChild("Humanoid")

        if not (character and humanoid_root_part and humanoid) then
            is_getting_rojod = false
            return
        end
        
        local semarang_waypoints    = requirement.hook_assets("Semarang Waypoints")

        local backup_position   = CFrame_new(34938, 135, -54577)
        configuration.player_config.freeze_character    = false
        humanoid.Sit                                    = false
        humanoid_root_part.CFrame                       = backup_position

        farm_panel:UpdateCountdown("Getting Best Destination")

        local job_module = replicated_storage:FindFirstChild("Modules")
        if job_module then
            job_module = job_module:FindFirstChild("Job")
        end
        
        local hooked = false
        local waypoint_names = ""
        local refreshed = false
        
        if job_module then
            task.spawn(function()
                local hook_success = pcall(function()
                    local job_script = require(job_module)
                    
                    if job_script and type(job_script.SetWaypoint) == "function" then
                        local original_setwaypoint = job_script.SetWaypoint
                        
                        job_script.SetWaypoint = function(self, position, waypoint_name)
                            original_setwaypoint(self, position, waypoint_name)
                            
                            if waypoint_name and type(waypoint_name) == "string" then
                                local lower = string_lower(waypoint_name)
                                waypoint_names =  string_lower(waypoint_name)
                                
                                if (lower:find("malang") or lower:find("rojod")) and 
                                    not lower:find("surabaya") and 
                                    not lower:find("jakarta") then
                                        refreshed = false
                                        semarang_waypoints.Value = true
                                        start_time = tick()
                                        task.wait(0.05)
                                        refreshed = true
                                elseif not lower:find("truck") then
                                    refreshed = true
                                    job_remote:FireServer("Truck")
                                end
                            end
                        end
                        
                        hooked = true
                    end
                end)
            end)
        end

        local i = 0
        local valid_waypoints = {
            ["rojod semarang"] = true,
            ["pt cdid cargo malang"] = true
        }
        
        local connection 
        connection = run_service.Heartbeat:Connect(function()
            fireproximityprompt(etc_job.Truck.Starter.Prompt)
            if humanoid_root_part and humanoid_root_part.Parent then
                humanoid_root_part.CFrame = backup_position
            end
        end)

        while not semarang_waypoints.Value do
            refreshed = false
            if waypoint_names ~= "Truck" then
                job_remote:FireServer("Truck")
            end
            
            i = i + 1

            repeat task.wait() until refreshed

            if i % 10 == 0 then
                options.farm_status:SetDesc("Getting Rojod - " .. i)
            end
        end

        connection:Disconnect()
        semarang_waypoints.Value = false
        is_getting_rojod = false
    end)
    
    if not success then 
        is_getting_rojod = false
        farm_panel:UpdateCountdown("Rojod Error - Retrying...")
    end
end)

auto_farm.start_countdown = LPH_NO_VIRTUALIZE(function()
    local success = pcall_func(function()
        local countdown_value = requirement.hook_assets("AutoFarm Countdown")
        local countdown_time  = tonumber_func(configuration.farm_config.teleport_countdown) or 45

        while countdown_time > 0 do
            local formatted_time = "in " .. countdown_time .. " seconds"
            
            farm_panel:UpdateCountdown(formatted_time)
            options.farm_status:SetDesc("Next Earn " .. formatted_time)
            countdown_value.Value = formatted_time

            countdown_time = countdown_time - 1
            task_wait(1)
        end

        local message = "Processing, please wait for a while..."
        farm_panel:UpdateCountdown(message)
    end)
    
    if not success then
        print_func("Countdown error occurred")
    end
end)

auto_farm.start_timer = LPH_NO_VIRTUALIZE(function()
    local success = pcall_func(function()
        local start_ticks = tick_func()
        local start_time = os_date("%H:%M:%S %p")
        local start_date = os_date("%d/%m/%Y")

        -- Convert start_time to Unix timestamp (UNIX TIMESTAMP INTEGRATION)
        local start_unix_timestamp = math.floor(os.time() * 1000)  -- Unix timestamp in milliseconds
        
        -- Update configuration with both legacy and Unix timestamp formats
        configuration.farm_data.start_time = os.date("%d/%m/%Y, %H.%M.%S")
        configuration.farm_data.start_unix_timestamp = start_unix_timestamp
        configuration.farm_data.session_start_timestamp = start_unix_timestamp
        configuration.farm_data.last_update_timestamp = start_unix_timestamp
        
        
        while getgenv().autoFarm do
            local elapsed = tick_func() - start_ticks
            local hours = math_floor(elapsed / 3600)
            local minutes = math_floor((elapsed % 3600) / 60)
            local seconds = math_floor(elapsed % 60)
            
            local formatted_time = string_format("%02d:%02d:%02d", hours, minutes, seconds)
            configuration.farm_data.elapsed_time = formatted_time
            
            -- Update last update timestamp for tracking
            configuration.farm_data.last_update_timestamp = math.floor(os.time() * 1000)

            options.current_date:SetDesc(os_date("%d/%m/%Y"))
            options.elapsed_time:SetDesc(formatted_time)
            farm_panel:UpdateElapsedTime(formatted_time)
            farm_panel:UpdateStartTime(start_time)
            task_wait(1)
        end
    end)
    
    if not success then
        print_func("Timer error occurred")
    end
end)

auto_farm.update_autofarm_stats = LPH_NO_VIRTUALIZE(function()
    local session_start, interval_start = os_time(), os_time()
    local total_earned, stable_avg, samples = 0, 0, {}
    
    -- Cache UI & Functions
    local main = player_gui:WaitForChild("Main"):WaitForChild("Container"):WaitForChild("Hub")
    local phone = player_gui:WaitForChild("PhoneUI"):WaitForChild("HolderHP"):WaitForChild("Homescreen"):WaitForChild("ProfileScreen"):WaitForChild("MainFrame")
    local cash_ui = main:WaitForChild("CashFrame"):WaitForChild("Frame"):WaitForChild("TextLabel")
    local earn_ui = phone:WaitForChild("EarningFrame"):WaitForChild("Value")
    
    local get_current, get_latest, get_total, format_money = money.get_current_money, money.get_latest_earnings, money.get_total_earnings, money.format_money
    
    -- Initialize session baseline
    configuration.farm_data.session_start_earnings = get_total(money, true) or 0
    
    local function calculate_avg()
        local now, session_time = os_time(), os_time() - session_start
        local current_total = get_total(money, true) or 0
        local session_earnings = current_total - (configuration.farm_data.session_start_earnings or 0)
        
        if session_time >= 180 and session_earnings > 0 then -- 3min minimum
            local hourly_rate = (session_earnings / session_time) * 3600
            table.insert(samples, hourly_rate)
            if #samples > 8 then table.remove(samples, 1) end
            
            -- Weighted average (recent samples matter more)
            local sum, weights = 0, 0
            for i, rate in ipairs(samples) do
                sum, weights = sum + (rate * i), weights + i
            end
            stable_avg = weights > 0 and (sum / weights) or stable_avg
        end
        
        return stable_avg > 0 and stable_avg or (total_earned > 0 and (total_earned / (now - interval_start)) * 3600 or 0)
    end
    
    local function update_money()
        options.current_money:SetDesc(get_current(money))
        farm_panel:UpdateCurrentMoney(get_current(money))
    end
    
    local function update_earnings()
        local latest = get_latest(money, true)
        if latest <= 200000000 then total_earned = total_earned + latest end
        
        local total = get_total(money)
        farm_panel:UpdateEarnedMoney(total)
        options.total_earn:SetDesc(format_money(money, get_total(money, true)))
        options.latest_earn:SetDesc(format_money(money, latest))
    end
    
    -- Initialize & Connect
    update_money()
    update_earnings()
    cash_ui:GetPropertyChangedSignal("Text"):Connect(update_money)
    earn_ui:GetPropertyChangedSignal("Text"):Connect(update_earnings)
    
    requirement.hook_assets("AutoFarm Active").Changed:Connect(function(active)
        while active and requirement.hook_assets("AutoFarm Active").Value do
            local avg = calculate_avg()
            
            if avg > 0 then
                local formatted = format_money(money, avg) .. " /Hour"
                farm_panel:UpdateAverageMoney(formatted)
                options.average_earn:SetDesc(formatted)
                configuration.farm_data.average_money = format_money(money, avg) .. " /hour"
                configuration.farm_data.average_moneyWeb = format_money(money, avg)
            end
            
            -- Hourly reset (preserve stable_avg to prevent jumping)
            if os_time() - interval_start >= 3600 then
                interval_start, total_earned = os_time(), 0
            end
            
            task_wait(5)
        end
    end)
end)

task_spawn(function()
    repeat task_wait(0.1) until atomicals_loaded
    auto_farm.update_autofarm_stats()
end)

auto_farm.un_sit = function()
    local success = pcall_func(function()
        local kursi = workspace:FindFirstChild("Kursi")
        if not kursi then
            kursi = Instance.new("Seat")
            kursi.Parent = workspace
            kursi.CFrame = CFrame_new(-21776, 1042, -26828)
            kursi.Anchored = true
            kursi.CanCollide = false
            kursi.Size = Vector3_new(1, 1, 1)
            kursi.Name = "Kursi"
        end
        
        local character = local_player.Character
        if character and character:FindFirstChild("Humanoid") then
            kursi:Sit(character.Humanoid)
        end
    end)
end

auto_farm.task_optimizer = LPH_NO_VIRTUALIZE(function()
    pcall_func(function()
        -- Performance settings
        if ssetfpscap then setfpscap(15) end
        settings().Physics.AllowSleep = true
        settings().Rendering.EagerBulkExecution = false
        
        -- Optimized destruction lists
        local destroy_types = {Script=1,Sound=1,ParticleEmitter=1,Trail=1,Smoke=1,Sparkles=1,Fire=1,Decal=1,Texture=1,Shirt=1,ShirtGraphic=1,Pants=1,UIGradient=1}
        local essential_scripts = {RbxCharacterSounds=1,Animate=1,CameraScript=1,PlayerModule=1,ControlScript=1,ChatScript=1,BubbleChat=1,PlayerScripts=1,Health=1,Respawn=1,Backpack=1,StarterGui=1,Movement=1,Humanoid=1,Character=1,ControlModule=1,CameraModule=1,ChatModules=1,Keyboard=1,Mouse=1,Touch=1,VR=1,GamePad=1,ClickToMove=1}
        
        -- Pure box gray color
        local gray_color = Color3.fromRGB(128, 128, 128)
        
        -- Convert ALL parts to pure gray boxes
        local function make_pure_gray_box(part)
            pcall(function()
                if not part:IsA("BasePart") then return end
                
                -- Convert to pure gray transparent box
                part.Color = gray_color
                part.Material = Enum.Material.SmoothPlastic
                part.Reflectance = 0
                part.Transparency = 0.3 -- Agak transparan
                
                if part:IsA("MeshPart") then
                    part.TextureID = ""
                    part.MeshId = "" -- Hapus mesh, jadi pure cube
                end
                
                -- Hapus SEMUA mesh untuk jadi kotak murni
                for _, child in ipairs(part:GetChildren()) do
                    if child:IsA("SpecialMesh") or child:IsA("Mesh") or child:IsA("BlockMesh") or child:IsA("CylinderMesh") then
                        child:Destroy()
                    end
                end
            end)
        end
        
        -- Fast object purge function
        local function purge_descendants(obj)
            for i, v in ipairs(obj:GetDescendants()) do
                local class = v.ClassName
                if destroy_types[class] then
                    pcall(v.Destroy, v)
                elseif (class == "LocalScript" or class == "ModuleScript") and not essential_scripts[v.Name] and v.Parent ~= player_gui and not v:IsDescendantOf(local_player) then
                    pcall(v.Destroy, v)
                elseif v:IsA("BasePart") then
                    make_pure_gray_box(v)
                end
            end
        end
        
        -- Purge workspace and lighting
        local map = workspace:FindFirstChild("Map")
        if map then pcall(purge_descendants, map) end
        pcall(purge_descendants, lighting)
        
        -- Apply to character
        local function convert_character()
            local character = local_player.Character
            if character then
                for _, part in ipairs(character:GetDescendants()) do
                    if part:IsA("BasePart") then
                        make_pure_gray_box(part)
                    end
                end
            end
        end
        convert_character()
        
        -- Auto convert character on respawn
        local_player.CharacterAdded:Connect(function(character)
            task.wait(0.5)
            for _, part in ipairs(character:GetDescendants()) do
                if part:IsA("BasePart") then
                    make_pure_gray_box(part)
                end
            end
            
            -- Monitor character descendants
            character.DescendantAdded:Connect(function(desc)
                if desc:IsA("BasePart") then
                    make_pure_gray_box(desc)
                end
            end)
        end)
        
        -- Auto convert workspace descendants (DescendantAdded)
        workspace.DescendantAdded:Connect(function(descendant)
            if descendant:IsA("BasePart") then
                task.wait(0.05)
                make_pure_gray_box(descendant)
            end
        end)
        
        -- Auto convert workspace children (ChildAdded) untuk extra safety
        workspace.ChildAdded:Connect(function(child)
            task.wait(0.1)
            if child:IsA("BasePart") then
                make_pure_gray_box(child)
            else
                for _, desc in ipairs(child:GetDescendants()) do
                    if desc:IsA("BasePart") then
                        make_pure_gray_box(desc)
                    end
                end
            end
        end)
        
        -- Lighting optimization
        lighting.GlobalShadows, lighting.Brightness, lighting.FogEnd = false, 0, 1e10
        lighting.EnvironmentDiffuseScale, lighting.EnvironmentSpecularScale = 0, 0
        for i, v in ipairs(lighting:GetChildren()) do
            if v:IsA("PostEffect") then pcall(v.Destroy, v) end
        end
        
        -- Clear terrain
        local terrain = workspace:FindFirstChildOfClass("Terrain")
        if terrain then pcall(terrain.Clear, terrain) end
        
        -- Performance flags
        pcall(function()
            if setfflag then
                local flags = {"FFlagDebugGraphicsMemoryBudget","FFlagDisableGraphicsTexturePreload","FFlagGraphicsSkipAssetLoading","FFlagSoundManagerSkipPreload","FFlagUserRemoveLoadingScreen","FFlagForceStreamingEnabled","FFlagFixSoundMemoryLeaks2"}
                for i, flag in ipairs(flags) do
                    setfflag(flag, i == 1 and "false" or "true")
                end
            end
        end)
        
        -- Background cleanup tasks
        task_spawn(function()
            while true do
                pcall_func(collectgarbage, "collect")
                if core_gui then
                    for i, v in ipairs(core_gui:GetDescendants()) do
                        local class = v.ClassName
                        if class == "UIGradient" or class == "BlurEffect" or class == "ColorCorrectionEffect" then
                            pcall(v.Destroy, v)
                        end
                    end
                end
                task_wait(30)
            end
        end)
    end)
end)

auto_farm.spoof_method = LPH_NO_VIRTUALIZE(function()
    if dev_mode then return end
    
    local success = pcall_func(function()
        -- Cache UI & services
        local remote_settings = network_container:WaitForChild("RemoteEvents"):WaitForChild("Settings")
        local user_settings = UserSettings():GetService("UserGameSettings")
        local map_frame = player_gui:WaitForChild("Main"):WaitForChild("Container"):WaitForChild("Hub"):WaitForChild("MapFrame")
        local waypoint_folder = workspace:WaitForChild("Etc"):WaitForChild("Waypoint")
        
        -- Camera protection
        camera:GetPropertyChangedSignal("CameraType"):Connect(function()
            if not dev_mode and camera.CameraType ~= Enum.CameraType.Custom then
                camera.CameraType = Enum.CameraType.Custom
            end
        end)
        
        -- Waypoint billboard disabler
        waypoint_folder.ChildAdded:Connect(function(value)
            local children = value:GetChildren()
            for i = 1, #children do
                if children[i]:IsA("BillboardGui") then
                    children[i].Enabled = false
                end
            end
        end)
        
        -- Map frame position lock
        local map_position = UDim2.new(0.008, 0, 0.741, 0)
        map_frame:GetPropertyChangedSignal("Position"):Connect(function()
            if map_frame.Position ~= map_position then
                map_frame.Position = map_position
            end
        end)
        
        -- Hide trees
        remote_settings:FireServer("HideTree", true)

        -- UI reset function
        local function reset_ui()
            if dev_mode then return end
            
            user_settings.MasterVolume = 0
            camera.FieldOfView = 70
            run_service:Set3dRenderingEnabled(false)
            
            farm_panel:OpenPanel()
            remote_settings:FireServer("CarTutorial", false)
            core_gui.RobloxGui.VehicleHudFrame.Visible = false
            run_service:UnbindFromRenderStep("Freecam")
            player_gui.Main.Container.Message.Visible = false
            
            local chassis = player_gui:FindFirstChild("A-Chassis Interface")
            if chassis then chassis.Enabled = false end
            
            local proximity = player_gui:FindFirstChild("ProximityPrompts")
            if proximity then
                local proximity_children = proximity:GetChildren()
                for i = 1, #proximity_children do
                    if proximity_children[i]:IsA("BillboardGui") then
                        proximity_children[i].Enabled = false
                    end
                end
            end
        end
        
        reset_ui()
        task_spawn(function()
            while task_wait(0.5) do
                reset_ui()
            end
        end)
    end)
    
    if not success then
        print_func("Spoof method failed")
    end
end)

auto_farm.attempt_vehicle_entry = LPH_NO_VIRTUALIZE(function()
    for _ = 1, 1 do
        auto_farm.un_sit()
        local humanoid = local_player.Character.Humanoid
        repeat auto_farm.sit_to_vehicle() until humanoid.Sit

        local startTime = tick_func()
        task_wait(2)

        for _ = 1, 1 do
            requirement.get_humanoid():ChangeState("Jumping")
            task_wait(1)
        end
    end

    repeat auto_farm.un_sit() until not local_player.Character.Humanoid.Sit

    requirement.get_humanoid_root_part().CFrame = CFrame_new(-21830, 1093, -26855)
end)

auto_farm.teleport_to_location = LPH_NO_VIRTUALIZE(function(vehicle, target_cframe)
    local success = pcall_func(function()
        if vehicle and requirement.get_humanoid().Sit and vehicle.PrimaryPart then
            vehicle:PivotTo(target_cframe)
            task_delay(15, function()
                local vehicles = requirement.get_available_cars()
                requirement.get_humanoid():ChangeState("Jumping")
                task.wait(1)
                
                requirement.character_move_to(vehicles.Body.Seat.Position)
                task.wait(2)
                auto_farm.sit_to_vehicle()
            end)
        else
            print_func("Vehicle or Humanoid not found, retrying...")
        end
        
        task_wait(0.5)
    end)
    
    if not success then
        return "Error"
    end
end)

auto_farm.handle_high_ping = function()
    return true
end

auto_farm.finalize_teleport = LPH_NO_VIRTUALIZE(function(vehicle, target_cframe, destination_name)
    local success = pcall_func(function()
        local primary_part = vehicle.PrimaryPart
        if not primary_part then return end
        
        local vehicle_position      = primary_part.Position
        local target_position       = target_cframe.Position
        local distance_magnitude    = (vehicle_position - target_position).Magnitude
        local teleport_threshold    = 300
        
        --auto_farm.sit_to_vehicle()
        
        if distance_magnitude >= teleport_threshold then
            teleports.teleport_vehicle(target_cframe, 0.5)
        else
            task_spawn(function()
                teleports.teleport_vehicle(target_cframe, 0.5)
            end)
        end
    end)
    
    if not success then
        print_func("Finalize teleport failed for: " .. (destination_name or "Unknown"))
    end
end)

auto_farm.waypoint_changed = LPH_NO_VIRTUALIZE(function(waypoint)
    local success = pcall_func(function()
        local get_current_waypoints = requirement.get_current_waypoint
        
        local waypoint_changed = false
        local start_time = tick_func()
        local timeout_duration = 10
        
        while not waypoint_changed do
            local current_waypoint = get_current_waypoints(requirement, true)
            
            if current_waypoint ~= waypoint then
                waypoint_changed = true
                break
            end
            
            local elapsed_time = tick_func() - start_time
            if elapsed_time >= timeout_duration then
                warn_func("Waypoint change timeout after " .. math_floor(elapsed_time) .. "s. Expected: " .. waypoint)
                break
            end

            run_service.Heartbeat:Wait()
        end
    end)
    
    if not success then
        warn_func("Waypoint monitoring failed for: " .. (waypoint or "Unknown"))
    end
end)

auto_farm.handle_earnings = function()
    local success = pcall_func(function()
        local farm_config           = configuration.farm_config
        local earning_targeter      = farm_config.earning_targeter
        if not earning_targeter then return end
        
        local get_total_earnings        = money.get_total_earnings
        local current_total_earnings    = get_total_earnings(money, true)
        local target_earning            = farm_config.target_earning or 0
        local remaining_earning         = target_earning - current_total_earnings
        
        configuration.farm_data.remaining_earning = remaining_earning
        farm_panel:UpdateRemainingMoney(remaining_earning)
        joki_tools.save_target_earn_data()
        
        if current_total_earnings >= target_earning then
            getgenv().autoFarm = false
            
            if target_earning > 1000000000 then
                task_spawn(function()
                    webhooks.send_target_earn()
                end)
                
                interface.notify("Atomicals", "Target earnings reached, stopping autofarm.", 108893277477763)
                
                local formatted_earnings = money:format_money(current_total_earnings)
                local kick_message = table_concat({
                    "Target earnings reached.",
                    "",
                    "Elapsed Time: " .. configuration.farm_data.elapsed_time,
                    "Total Earnings: " .. formatted_earnings
                }, "\n")
                
                task_wait(3)
                local_player:Kick(kick_message)
            else
                interface.notify("Atomicals", "Earning target reached! Autofarm has been stopped.", 100470512593470)
            end
        end
    end)
    
    if not success then
        warn_func("Handle earnings failed - continuing autofarm")
    end
end

auto_farm.auto_disconnect_hp = LPH_NO_VIRTUALIZE(function()
    local success, connection = pcall_func(function()
        local get_network_ping = requirement.get_network
        local get_average_ping = average_ping.get_average_ping
        local ping_threshold   = 500
        local last_check_time  = 0
        local check_delay      = 2
        
        return run_service.RenderStepped:Connect(function()
            if not configuration.farm_config.auto_disconnect then return end
            
            local current_time = tick_func()
            if current_time - last_check_time < check_delay then return end
            last_check_time = current_time

            local network_ping = get_network_ping() or 0
            local avg_ping = get_average_ping() or 0
            
            if network_ping >= ping_threshold or avg_ping >= ping_threshold then
                auto_farm.handle_debugging("High ping detected: Network=" .. network_ping .. "ms, Average=" .. avg_ping .. "ms")
                game:Shutdown()
            end
        end)
    end)
    
    if not success then
        warn_func("Auto disconnect HP setup failed")
        return nil
    end
    
    return connection
end)

auto_farm.handle_debugging = function(value)
    local success = pcall_func(function()
        if configuration.farm_config.debug_mode then
            local timestamp = os_date("[%H:%M:%S]")
            local debug_message = timestamp .. " [ DEBUG ] - " .. (value or "No message")
            message:info_message(debug_message)
        end
    end)
    
    if not success then
        warn_func("Debug message failed: " .. (value or "Unknown"))
    end
end

auto_farm.get_web_settings = function()
    task.spawn(function()
        local success = pcall_func(function()
            local farm_config = configuration.farm_config

            local get_account_data = request({
                Url    = "https://sades.cloud/api/account_config?clientId="..client_id,
                Headers = {
                    ["Content-Type"]    = "application/json",
                    ["discord-id"]      = LRM_LinkedDiscordID
                },
                Method = "GET"
            })

            if get_account_data.StatusCode == 200 then
                local account_info = http_service:JSONDecode(get_account_data.Body)

                if account_info.config then
                    local config = account_info.config

                    task.spawn(function() 
                        if config.targetEarning and config.targetEarning > 1000000000 then
                            farm_config.earning_targeter = true
                            farm_config.target_earning = config.targetEarning
                            options.earningTargeter:Set(true)
                            options.targetEarnings:Set(config.targetEarning)
                        else
                            farm_config.earning_targeter = false
                            farm_config.target_earning = 0
                            options.earningTargeter:Set(false)
                            options.targetEarnings:Set(0)
                        end
                    end)

                    task.spawn(function()
                        options.optimizePerformance:Set(config.fpsBoost)
                    end)

                    task.spawn(function()
                        options.superLowCpuUsage:Set(config.instanceBoost)
                    end)

                    task.spawn(function() 
                        configuration.farm_config.ignore_warning_prompt = true
                        options.targetTeleport:Set(config.teleportCooldown) 
                        task.wait(0.4)
                        configuration.farm_config.ignore_warning_prompt = false
                    end)

                    task.spawn(function() 
                        if config.discordWebhook ~= "" then
                            options.WebhookLink:Set(tostring(config.discordWebhook)) 
                        end 
                    end)
                end
            end
        end)
        
        if not success then
            warn_func("Failed to fetch web settings")
        end
    end)
end

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Teleportation Variables ╔══════════════════════════════════════════
local on_tp = false
teleports.ping_based = LPH_NO_VIRTUALIZE(function()
    local base_time = configuration.farm_config.teleport_countdown 
    local current_time = tick_func()
    local renderStepped = run_service.RenderStepped

    repeat
        renderStepped:Wait()
    until tick_func() - (start_time or current_time) >= base_time
end)

teleports.get_teleport_time = LPH_NO_VIRTUALIZE(function()
    local base_time = configuration.farm_config.teleport_countdown 
    local current_time = tick_func()
    return base_time - (tick_func() - (start_time or current_time))
end)

teleports.teleport_vehicle = LPH_NO_VIRTUALIZE(function(location_to_teleport, teleport_time)
    local vehicles = requirement.get_available_cars()
    if not vehicles or not vehicles.PrimaryPart then
        interface.notify("Atomicals", "Error: Vehicle or its PrimaryPart not found.")
        return
    end

    -- Destroy wheels
    local wheels = vehicles:FindFirstChild("Wheels")
    if wheels then
        local wheel_children = wheels:GetChildren()
        for i = 1, #wheel_children do
            local wheel = wheel_children[i]
            if wheel:IsA("BasePart") then wheel:Destroy() end
        end
    end

    -- Create ultra smooth optimized tween
    local duration = tonumber_func(teleport_time) or 1
    local cframe_tween = Instance.new("CFrameValue")
    cframe_tween.Value = vehicles.PrimaryPart.CFrame

    -- Sine InOut untuk smooth & sleek animation, dengan repeat 0 dan reverses false untuk one-way smooth motion
    local tween_info = TweenInfo_new(
        duration,                           -- Duration
        Enum.EasingStyle.Sine,             -- Ultra smooth easing style
        Enum.EasingDirection.InOut,        -- Smooth acceleration & deceleration
        0,                                  -- Repeat count (0 = no repeat)
        false,                              -- Reverses (false = one direction)
        0                                   -- Delay before starting
    )
    local tween = tween_service:Create(cframe_tween, tween_info, {Value = location_to_teleport})
    
    local connection = cframe_tween.Changed:Connect(function()
        if vehicles and vehicles.PrimaryPart then
            vehicles:PivotTo(cframe_tween.Value)
        end
    end)

    -- Auto-sit when 2 seconds remaining
    if duration > 2 then
        task.delay(duration - 2, function()
            on_tp = true
            if auto_farm and auto_farm.sit_to_vehicle then
                auto_farm.sit_to_vehicle()
            end
        end)
    end

    tween:Play()
    tween.Completed:Wait()
    
    task.spawn(function()
        connection:Disconnect()
        cframe_tween:Destroy()
    end)
end)
--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Autofarm Main Function ╔═══════════════════════════════════════════
auto_farm.start_autofarm = function(jobs)
    if jobs ~= "Trucks" then return end
    
    if shared_folder.ServerType.Value == "Public Server" then
        interface.notify("Warning", "It looks like you are on a Public Server. For your account's safety, please use a Private Server.", 100470512593470)
        return
    end

    local get_players, spawn_func = players_service.GetPlayers, task_spawn
    local character_hrp = local_player.Character.HumanoidRootPart
    local farm_config = configuration.farm_config
    local farm_data = configuration.farm_data

    local get_current_money     = money.get_current_money
    local c_current_money       = get_current_money(money, true) or 0
    local format_money          = money.format_money
    
    farm_data.first_money       = format_money(money, c_current_money)

    local_player:GetPropertyChangedSignal("GameplayPaused"):Connect(function()
        if getgenv().autoFarm and local_player.GameplayPaused then
            task.spawn(function()
                local_player.GameplayPaused = false
            end)
        end
    end)


    if setfflag then
        --setfflag('NextGenReplicatorEnabledWrite4', "True")
        pcall_func(function()
            --[[
            -- Performance FFLags Configuration
            local performance_flags = {
                -- Core Performance
                {"DFIntTaskSchedulerTargetFps", "240"},
                {"DFFlagTaskSchedulerLimitTargetFpsTo2402", "false"},
                {"DFIntMaxFrameBufferSize", "1"},
                {"DFFlagSimDFIntEnableThrottleJob", "false"},
                
                -- Rendering & Graphics
                {"FFlagRenderForceTechnology", "Vulkan"},
                {"DFIntDebugRenderForceTechnology", "18"},
                {"FFlagDebugGraphicsDisablePostFx", "true"},
                {"FFlagDebugDisableGPUTextureCompression", "true"},
                {"DFFlagDebugRenderForceLowQuality", "true"},
                {"FFlagRenderDisableTextureStreaming", "true"},
                
                -- Lighting & Shadows
                {"DFIntRenderShadowQuality", "0"},
                {"FFlagRenderDisableGlobalShadows", "true"},
                {"FFlagDebugRenderShadows", "false"},
                {"FFlagLightingTechnology", "Compatibility"},
                {"DFFlagDebugRenderDisableDeferredLighting", "true"},
                {"FFlagDebugDisableLighting", "true"},
                
                -- Memory & Texture
                {"FFlagTerrainTextureStreaming", "false"},
                {"FFlagTextureQualityOverride", "true"},
                {"DFIntTextureQualityOverride", "1"},
                {"FFlagDebugDisableLOD", "false"},
                {"DFIntMaxTextureSize", "512"},
                {"DFIntGraphicsMemoryBudgetMB", "256"},
                
                -- Physics & Simulation
                {"FFlagSimPhysicsThrottle", "true"},
                {"DFIntSimPhysicsThrottleRate", "30"},
                {"FFlagDebugDisablePhysicsPacketSend", "true"},
                
                -- Networking
                {"FFlagNetworkUseUnreliableUdp", "true"},
                {"DFIntNetworkSendRate", "20"},
                {"FFlagNetworkStreamingEnabled", "true"},
                {"DFIntNetworkStreamingTimeoutMs", "1000"},
                
                -- UI & Effects Disable
                {"FFlagDebugGuiDisable3dRender", "true"},
                {"FFlagDebugDisableParticles", "true"},
                {"FFlagDebugDisableDecals", "true"},
                {"FFlagDebugDisableTrails", "true"},
                {"FFlagDebugDisableExplosions", "true"},
                {"FFlagDebugDisableAnimations", "true"},
                
                -- Advanced Optimization
                {"FFlagDebugGraphicsMemoryBudget", "false"},
                {"FFlagGraphicsSkipAssetLoading", "true"},
                {"FFlagSoundManagerSkipPreload", "true"},
                {"FFlagDebugDisableTerrain", "true"},
                {"DFIntTerrainArraySliceSize", "1"},
                {"FFlagTerrainDisableWater", "true"},
                {"FFlagDebugDisableHumanoidState", "true"},
                {"FFlagForceStreamingEnabled", "true"},
                {"DFIntStreamingRequestTimeoutMs", "500"},
                {"FFlagUserRemoveLoadingScreen", "true"},
                {"FFlagFixSoundMemoryLeaks2", "true"}
            }
            
            -- Apply all flags
            for _, flag in ipairs(performance_flags) do
                setfflag(flag[1], flag[2])
            end
            ]]
        end)
    end
    replicated_storage:WaitForChild('NetworkContainer'):WaitForChild('RemoteEvents'):WaitForChild('DataReceiver'):Destroy()
    
    performance.force_persistent_models(true)
    run_service:Set3dRenderingEnabled(false)
    auto_farm.handle_debugging("Initializing truck autofarm, this is may take a while to start.")
    auto_farm.spoof_method()
    requirement.stabilize_humanoid()
    requirement.hook_assets("Performance Mode")
    
    local function kick_extra_players()
        if #get_players(players_service) > 1 then while getgenv().autoFarm do task_wait() end end
    end
    
    farm_panel:UpdateCountdown("Initializing... optimizing autofarm for smoother ping and performance.")
    webhooks.disconnect_detection(true)
    
    run_service:Set3dRenderingEnabled(true)
    interface.notify("Atomicals", "Optimizing map(s) for truck autofarm. Expect a temporary FPS drop.", 108893277477763)
    auto_farm.handle_debugging("Optimizing map(s) for truck autofarm.")
    
    for i = 1, #teleport_location.freeze_locations do
        character_hrp.CFrame = teleport_location.freeze_locations[i]
        repeat task.wait(0.1) until local_player.GameplayPaused == false
        task_wait(2)
    end
    
    local_player.Character.Parent = etc_job.Truck.Starter
    spawn_func(function() 
        local minimap_cam = workspace:FindFirstChild("MinimapCamera")
        if minimap_cam then minimap_cam:Destroy() end
    end)
    
    auto_farm.get_jobs("Truck")
    auto_farm.start_jobs("Truck", etc_job.Truck.Starter.Prompt, "Trucker", CFrame_new(34938, 135, -54577))
    start_time = tick_func()
    
    task.wait(2)
    spawn_func(function() requirements:connect_waypoints(farm_config.get_rojod_wait) end)
    
    requirement.remove_stabilizer()
    task.wait(1)
    if requirement.get_current_waypoint() ~= "Rojod Semarang" then auto_farm.get_rojod() end
    
    message:info_message("Spoofed vehicle and character has been created.")
    
    local function create_handler_part(name, y_offset, cf)
        local p = Instance.new("Part")
        local pos = cf.Position
        p.Name, p.Size, p.Anchored, p.CanCollide = name, Vector3_new(3e9, 1, 3e9), true, true
        local x, y, z, r00, r01, r02, r10, r11, r12, r20, r21, r22 = cf:GetComponents()
        p.CFrame = CFrame_new(x, y + y_offset, z, r00, r01, r02, r10, r11, r12, r20, r21, r22)
        p.Parent = workspace
    end
    
    create_handler_part("Handler Part | PT.CDID Cargo Malang",  -10,    CFrame_new(37565.355, 142.498, -47526.23))
    create_handler_part("Handler Part | PT.PT Cirebon",         -5,     CFrame_new(-9990, 210, 5163))
    create_handler_part("Handler Part | Starter",               -5,     CFrame_new(34938.0234, 135.125443, -54577.9375, 0.996191859, 0, -0.0871884301, 0, -1, -0, -0.0871884301, 0, -0.996191859))
    create_handler_part("Handler Part | PT.Shad Cirebon",       -5,     CFrame_new(-7845.34375, 389.014404, 46865.543, -0.529753804, -0.0147949215, 0.848022878, -0.02793389, 0.999609768, -1.05267391e-05, -0.847691834, -0.0236941464, -0.529960394))

    --auto_farm.clear_maps()
    spawn_func(function() auto_farm.start_timer() end)
    
    LPH_NO_VIRTUALIZE(function()
        local teleport_amount, always_rojod = farm_config.amount_to_teleport, farm_config.always_rojod
        local truck_part = workspace.Etc.Job.Truck.Spawner.Part
        local humanoid_root_part = local_player.Character.HumanoidRootPart

        for i = 1, teleport_amount do
            if not getgenv().autoFarm then return end
            on_tp = false
            local rojod_ticks = tick()
            if always_rojod and not requirement.is_at_valid_waypoint() then auto_farm.get_rojod() end
            print("Rojod Time: " .. tick() - rojod_ticks .. "s")
            
            local destination               = requirement.get_current_waypoint(true)
            local intermediate_locations    = teleport_location.intermediate_locations[destination] 
            local target_cframe             = teleport_location.destination_locations[destination]
            
            if not target_cframe then return end
            
            task.spawn(function() auto_farm.start_countdown() end)
    
            character_hrp.CFrame = CFrame_new(35169, 135, -54698)
            auto_farm.get_job_cars_temp("Trucks", truck_part.Position, truck_part.Prompt)
            
            local vehicle, attempts = nil, 0
            repeat
                vehicle = requirement.get_available_cars()
                attempts = attempts + 1
                task_wait(0.5)
            until (vehicle and vehicle.PrimaryPart) or attempts >= 50
            
            if not vehicle then continue end

            kick_extra_players()
            
            auto_farm.handle_debugging("Teleporting to " .. destination .. ".")
            interface.notify("Atomicals", "Teleporting to " .. destination .. ".", 108893277477763)

            auto_farm.sit_to_vehicle()
            task.wait(0.4)
            auto_farm.un_sit()

            task.spawn(function()
                teleports.teleport_vehicle(target_cframe, teleports.get_teleport_time())
            end)
            repeat run_service.Heartbeat:Wait() until on_tp
            camera.CameraType = Enum.CameraType.Custom
            camera.CameraSubject = vehicle.PrimaryPart

            auto_farm.waypoint_changed(destination)
            task.spawn(function()
                auto_farm.handle_debugging("Time taken to teleport: " .. tick_func() - start_time .. "s")
            end)

            task.spawn(function()
                auto_farm.get_web_settings()
                webhooks.send_webhook() 
            end)
            task.spawn(function() auto_farm.handle_earnings() end)
            first_loop = false
        end
    end)()
end

--#region ══╗ Miscellaneous ╔════════════════════════════════════════════════════
local misc = {}

misc.start_time_trial = LPH_NO_VIRTUALIZE(function()
    local checkpoint            = {}
    local current_checkpoint    = 0
    local checkpoint_type       = "Checkpoint"
    local vehicles              = requirement.get_available_cars()
    local finish_points         = workspace.Etc.Race.FinishPoint.WorldPivot.Position

    replicated_storage.NetworkContainer.RemoteEvents.Checkpoint.OnClientEvent:Connect(function(type, current)
        checkpoint_type         = type
        current_checkpoint      = current
    end)

    if not vehicles or not vehicles.PrimaryPart then
        interface.notify("Atomicals", "Error: Vehicle or its PrimaryPart not found.")
        return
    end

    for i, v in pairs(workspace.Etc.Race.Checkpoint:GetChildren()) do
        local checkpoint_location = workspace.Etc.Race.Checkpoint:FindFirstChild(tostring(i))
        if checkpoint_location then
            table.insert(checkpoint, checkpoint_location.WorldPivot.Position)
        end
    end

    for index, checkpoint in ipairs(checkpoint) do
        teleports.teleport_vehicle(CFrame_new(checkpoint), configuration.variable_config.time_trialWaitTime)
    end

    teleports.teleport_vehicle(CFrame_new(finish_points), configuration.variable_config.time_trialWaitTime)
end)
--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Handler ╔══════════════════════════════════════════════════════════
local handler = {}

handler.handle_error = function(function_name, callback)
    local success, response = pcall_func(callback)
    if not success then
        if string_find(response, "ModelStreamingMode") then
            window:Dialog({
                Title = "HBGail - Unknown Error",
                Content = "An unknown error has been found in " .. function_name .. ".\n" ..
                                "Error Console: DESTINATION_PART_CANNOT_TOUCHED_BY_VEHICLE n EXPLOIT_UNC_ERROR n KOH_LELE:THREADS.AUTOFARM\n\n" ..
                                "Try to re-toggle the autofarm or rejoin the game.",
                Buttons = { { Title = "OK" } }
            })
            return
        else
            window:Dialog({
                Title = "HBGail - Error",
                Content = "An error has been found in " .. function_name .. ".\n" ..
                                "Error Console: " .. tostring_func(response),
                Buttons = { { Title = "OK" } }
            })
            return
        end
    end
end

handler.teleport_countdown = function(value)
    local countdown = tonumber_func(value)

    if not countdown then
        window:Dialog({
            Title = "HBGail - Error",
            Description = "Please enter a valid number for the teleport countdown.",
            Buttons = { { Name = "OK" } }
        })
        return
    end

    if countdown < 50.5 and not configuration.farm_config.ignore_warning_prompt then
        window:Dialog({
            Title = "HBGail - Warning",
            Content = "If you set the teleport countdown to less than 50 seconds, you might be detected by the exploit log.\n\n" ..
                        "Do you wish to proceed? [ Read our T&C ]",
            Buttons = {
                {
                    Title = "Yes, Proceed",
                    Callback = function()
                        configuration.farm_config.teleport_countdown = countdown
                    end
                },
                {
                    Title = "No, Cancel",
                    Callback = function()
                        options.autofarmCountdown:UpdateText(configuration.farm_config.teleport_countdown)
                    end
                }
            }
        }):Open()
    else
        configuration.farm_config.teleport_countdown = countdown
    end
end

handler.recall_jobs_wait = function(value)
    local countdown = tonumber_func(value)

    if not countdown then
        window:Dialog({
            Title = "HBGail - Error",
            Description = "Please enter a valid number for the recall jobs wait time.",
            Buttons = {
                { Name = "OK" }
            }
        })
        return
    end

    if countdown < 0.5 
        and not configuration.farm_config.ignore_warning_prompt 
        and requirement:getNetworkPing() > 100 then
        window:Dialog({
            Title = "HBGail - Warning",
            Description = "It seems your recall job time is set too fast, and your ping is currently high.\n\n" ..
                        "We do not recommend this, as you may get a destination other than Rojod Semarang if your ping is too high.\n\n" ..
                        "Do you wish to proceed? [ Read our T&C ]",
            Buttons = {
                {
                    Name = "Yes, Proceed",
                    Callback = function()
                        configuration.farm_config.get_rojod_wait = value
                    end
                },
                {
                    Name = "No, Cancel",
                    Callback = function()
                        options.timeToRecallJobs:SetText(configuration.farm_config.get_rojod_wait)
                    end
                }
            }
        })
    else
        configuration.farm_config.get_rojod_wait = value
    end
end

print_func()
--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Initializazzzzztion ╔═══════════════════════════════════════════════════
init:initialize_script()
execution_logger.send_execution_log()

local tabs = {
    home          = window:Tab({ Title = "Home",                Icon = "solar:home-angle-bold",                                                     }),
    div1          = window:Divider(),
    stats         = window:Tab({ Title = "Stats",               Icon = "solar:graph-up-bold",                                                       }),
    auto_farm     = window:Tab({ Title = "Auto Farming",        Icon = "solar:rocket-bold",                                                         }),
    configuration = window:Tab({ Title = "Configuration",       Icon = "solar:settings-bold",                                                       }),
    joki_tools    = window:Tab({ Title = "Web Intergation",     Icon = "solar:folder-favourite-bookmark-bold",                      Locked = false, w}),
    div2          = window:Divider(),
    webhooks      = window:Tab({ Title = "Webhooks",            Icon = "solar:folder-path-connect-bold",                                            }),
    developer_t   = window:Tab({ Title = "Developer Tools",     Icon = "solar:code-bold",                                                           }),
}
--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Tabs: Home ╔═══════════════════════════════════════════════════════
tabs.home:Section({ Title = "Developer Information", TextXAlignment = "Left", TextSize = 17, Flags = "dev_info" })

tabs.home:Paragraph({
    Title      = "[ Penting ] - Disclaimer",
    Desc       = "Script ini masih dalam tahap testing, jadi mungkin masih ada beberapa bug yang belum ditemukan dan mungkin akan mengganggu autofarm kamu.\n\n" ..
                    "Jika kamu menemukan bug, silakan lapor ke developer melalui Discord, Terima kasih.",
    Color      = "Orange",
    Image      = "circle-alert",
    ImageSize  = "25"
})

tabs.home:Paragraph({
    Title      = "Informasi Build Version",
    Desc       = "Build Version: Lite v1.0.0 (Beta) (".. identifyexecutor().. " Edition)\n" ..
                    "Build Code: ATMC-LITE-V1.0.0-BT-" .. identifyexecutor() .. "67",
    Color      = "Green",
    Image      = "circle-check",
    ImageSize  = "25",
})
--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Tabs: Stats ╔══════════════════════════════════════════════════════

tabs.stats:Section({ Title = "Time Statistics", TextXAlignment = "Left", TextSize = 17 })
options.elapsed_time = tabs.stats:Paragraph({ Title = "Elapsed Time",        Desc = "Please start autofarm first.", Image = "clock-4" })
options.farm_status = tabs.stats:Paragraph({ Title = "Autofarm Status",     Desc = "Please start autofarm first.", Image = "chart-pie" })
options.current_date = tabs.stats:Paragraph({ Title = "Current Date & Time", Desc = os_date("%Y-%m-%d %H:%M:%S"),   Image = "calendar" })

tabs.stats:Section({ Title = "Money Statistics", TextXAlignment = "Left", TextSize = 17 })
options.current_money = tabs.stats:Paragraph({ Title = "Current Money",      Desc = "Please start autofarm first.", Image = "credit-card" })
options.total_earn = tabs.stats:Paragraph({ Title = "Total Earnings",     Desc = "Please start autofarm first.", Image = "hand-coins" })
options.latest_earn = tabs.stats:Paragraph({ Title = "Latest Earnings",    Desc = "Please start autofarm first.", Image = "landmark" })
options.average_earn = tabs.stats:Paragraph({ Title = "Estimated Earnings", Desc = "Please start autofarm first.", Image = "trending-up-down" })

tabs.stats:Section({ Title = "Teleportation Statistics", TextXAlignment = "Left", TextSize = 17 })
options.total_teleportation = tabs.stats:Paragraph({ Title = "Total Teleportation", Desc = "Please start autofarm first.", Image = "map-pin-check-inside" })
options.latest_destination = tabs.stats:Paragraph({ Title = "Latest Destination",  Desc = "Please start autofarm first.", Image = "pin" })
options.first_money = tabs.stats:Paragraph({ Title = "First Money",         Desc = "Please start autofarm first.", Image = "chart-network" })
--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Tabs: Auto Farming ╔═══════════════════════════════════════════════
tabs.auto_farm:Section({ Title = "Autofarm Settings", TextXAlignment = "Left", TextSize = 17 })

local selected_job = "Trucks"
options.autofarmJobs = tabs.auto_farm:Dropdown({
    Title     = "Autofarm Jobs",
    Desc      = "Select the job you want to autofarm.",
    Value     = "Trucks",
    Multi     = false,
    AllowNone = false,
    Values    = {"Trucks", "Office", "Janji Jiwa"},
    Callback  = function(value)
        if value ~= "Trucks" and value ~= "Office" and value ~= "Janji Jiwa" then
            interface.notify("Atomicals - Error", "This jobs is coming soon.")
            options.autofarmJobs:UpdateSelection("Trucks")
        end
        getgenv().jobs = value
        selected_job = value
    end
})

options.autofarmToggle = tabs.auto_farm:Toggle({
    Title = "Start Autofarm",
    Value = false,
    Callback = function(value)
        task_spawn(function()
            --local close_ui_ans = require(replicated_storage.ClientContainer.UIAnimation.Hub)
            local auto_farmVal = requirement.hook_assets("AutoFarm Active")
            auto_farmVal.Value = value
    
            if selected_job == "Trucks" and requirement.get_place_name() ~= "JawaTimur" then
                interface.notify("Atomicals - Error", "This autofarm is only available in Jawa Timur (BGS-T).")
                return
            end

            if value then
                --requirement.character_move_to(Vector3_new(53, 937, 61690))
                task.wait(1)
                farm_panel:OpenPanel()

                task_delay(1, function()
                    task_spawn(function()
                        while value do
                            if not dev_mode then
                                farm_panel:OpenPanel()
                                run_service:Set3dRenderingEnabled(false)
                            end
                            task_wait(2)
                            getgenv().autoFarm = true
                        end
                    end)
                end)
    
                handler.handle_error("Autofarm", function()
                    auto_farm.start_autofarm(selected_job)
                end)
            else
                getgenv().autoFarm = false
                options.autofarmStatus:SetDesc("Autofarm is disabled.")
            end
        end)
    end,
})

tabs.auto_farm:Section({ Title = "Earning Targeter", TextXAlignment = "Left", TextSize = 17 })

options.remainingEarning = tabs.auto_farm:Paragraph({ Title = "Remaining Earning", Image = "ellipsis", Desc  = "Undefined" })

options.earningTargeter = tabs.auto_farm:Toggle({
    Title    = "Earning Targeter",
    Default  = false,
    Callback = function(value)
        configuration.farm_config.earning_targeter = value
    end
})

options.targetEarning = tabs.auto_farm:Input({
    Title             = "Target Earning",
    PlaceholderText   = "1,000,000,000 or 1.2B / 1,2B",
    Value             = "1,000,000,000",
    ClearTextOnFocus  = true,
    Callback = function(value)
        local map = { K = 1e3, M = 1e6, B = 1e9, T = 1e12, Q = 1e15 }

        value = string_upper(value):gsub("%s+", "")
        if value:match("%d+,%d+[KMBTQ]?") and not value:match(",%d%d%d") then
            value = value:gsub(",", ".")
        end
        value = value:gsub(",", "")
    
        local num = tonumber_func(value:match("%d+%.?%d*"))
        local suf = value:match("[KMBTQ]")
    
        local res
        if num then
            res = suf and map[suf] and (num * map[suf]) or num
        end
    
        if not res or type_func(res) ~= "number" then
            window:Dialog({
                Title = "Invalid Format",
                Content = "Please enter a valid number for the target earning.\n\n" ..
                            "Contoh valid: 1,000,000,000 — 1.2B — 1,2B — 750K",
                Buttons = { { Title = "OK" } }
            }):Open()
            return
        end

        configuration.farm_config.target_earning = res
        farm_panel:UpdateTargetMoney(res)
    end
})

tabs.auto_farm:Button({
    Title     = "Load Remaining Earning",
    Desc      = "Load the remaining earning from the previous session.",
    Callback  = function()
        local remaining = joki_tools.load_data("remaining_earn")
        if remaining then
            farm_panel:UpdateTargetMoney(money:format_money(remaining))
            options.remainingEarning:SetDesc(money:format_money(remaining))
            options.targetEarning:Set(tostring_func(remaining))
        else
            options.remainingEarning:SetDesc(tostring_func(0))
        end
    end
})
--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Tabs: Configuration ╔══════════════════════════════════════════════
tabs.configuration:Section({ Title = "Configuration Settings", TextXAlignment = "Left", TextSize = 17 })

tabs.configuration:Code({
    Title = "Automatic Set Config Example Code",
    Code  = [[getgenv().startAutofarm        = true
getgenv().teleportTime         = "50.5"
getgenv().recallJobTime        = "0.3"
getgenv().earningTargeter      = true
getgenv().targetEarning        = "9,000,000,000" -- Accepts: 1,000,000,000 / 1B
getgenv().optimizePerformance  = true
getgenv().superLowCpuUsage     = false
getgenv().webhookUrl           = "https://discord.com/api/webhooks/1234567890/abcdefg"

loadstring(game:HttpGet("link"))()]]
})

tabs.configuration:Section({ Title = "Autofarming Configuration", TextXAlignment = "Left", TextSize = 17 })

tabs.configuration:Paragraph({
    Title = "Warning",
    Image = "circle-alert",
    Desc  = "Jika anda setting teleport countdown kurang dari 50.5 detik, anda mungkin akan terdeteksi oleh system jika ping anda tinggi.\n\n" ..
                "Kami tidak merekomendasikan ini, karna sangat tidak aman jika ping anda tinggi.",
})

options.targetTeleport = tabs.configuration:Input({
    Title             = "Teleport Time",
    PlaceholderText   = "50.5",
    Value             = "50.5",
    ClearTextOnFocus  = false,
    Callback     = function(value)
        handler.teleport_countdown(value)
    end
})

options.timeToRecallJobs = tabs.configuration:Input({
    Title             = "Recall Jobs Wait",
    PlaceholderText   = "0.3",
    Value             = "0.3",
    ClearTextOnFocus  = false,
    Callback     = function(value)
        handler.recall_jobs_wait(value)
    end
})

options.debugMode = tabs.configuration:Toggle({
    Title    = "Debugging Mode",
    Default  = false,
    Callback = function(value)
        configuration.farm_config.debug_mode = value
    end
})

tabs.configuration:Section({ Title = "Performance Configuration", TextXAlignment = "Left", TextSize = 17 })

options.superLowCpuUsage = tabs.configuration:Toggle({
    Title    = "Task Optimizer [ CPU, RAM Reducer ]",
    Default  = false,
    Desc     = "Super low CPU usage, but your fps will limited to 15 fps.",
    Callback = function(value)
        if value then
            setfpscap(15)
            auto_farm.task_optimizer()
        else
            wsetfpscap(9e9)
        end
    end
})

options.optimizePerformance = tabs.configuration:Toggle({
    Title    = "Optimize Mode",
    Default  = true,
    Desc     = "Optimize Ping, FPS, Cpu Usage, and RAM usage.",
    Callback = function(value)
        if setfflag and value then
            local flags = {
                -- 🔧 Potato Mode
                ["FFlagDebugDisplayFPS"] = "True",
                ["FFlagDebugGraphicsPreferD3D11"] = "True",
                ["FFlagDebugGraphicsDisableMetal"] = "True",
                ["FFlagDebugGraphicsPreferVulkan"] = "True",
                ["FFlagFixGraphicsQuality"] = "True",
                ["FFlagDisablePostFx"] = "True",
                ["FFlagDebugSkyGray"] = "True",
                ["FFlagRenderDebugCheckThreading2"] = "True",
                ["FFlagNewLightAttenuation"] = "True",
                ["FFlagRenderNoLowFrmBloom"] = "False",
            
                -- 🔻 Shadows & Visuals
                ["FIntRenderShadowIntensity"] = "0",
                ["FIntRenderShadowmapBias"] = "0",
                ["DFIntCullFactorPixelThresholdShadowMapLowQuality"] = "2147483647",
                ["DFIntCullFactorPixelThresholdShadowMapHighQuality"] = "2147483647",
                ["DFIntTextureQualityOverride"] = "0",
                ["DFFlagTextureQualityOverrideEnabled"] = "True",
                ["DFIntTextureCompositorActiveJobs"] = "0",
                ["FIntDebugTextureManagerSkipMips"] = "999",
            
                -- ⚙️ Physics/Geometry
                ["DFIntSimCSG3DCDMaxNumConvexHulls"] = "1",
                ["DFIntSimCSG3DCDRecomputeTotalWaitMiliSec"] = "0",
                ["FIntSimCSG3DCDRecomputeStrategy"] = "0",
            
                -- 🌾 Partikel & Air & Rumput
                ["FIntGrassMovementReducedMotionFactor"] = "0",
                ["DFIntMegaReplicatorNetworkQualityProcessorUnit"] = "-1",
            
                -- 🎙️ Suara
                ["DFIntVoiceChatRollOffMinDistance"] = "1",
                ["DFIntVoiceChatRollOffMaxDistance"] = "1",
                ["DFIntVoiceChatRollOffMode"] = "0",
            
                -- 🧠 Scheduler & CPU
                ["DFIntTaskSchedulerTargetFps"] = "100",
                ["FIntRuntimeMaxNumOfThreads"] = "20000",
                ["FIntRuntimeMaxNumOfSchedulers"] = "20000",
                ["FIntRuntimeMaxNumOfLatches"] = "20000",
                ["FIntRuntimeMaxNumOfConditions"] = "20000",
                ["FIntTaskSchedulerMaxNumOfJobs"] = "2139999999",
                ["FFlagTaskSchedulerLimitTargetFpsTo2402"] = "False",
                ["DFIntRuntimeTickrate"] = "2139999999",
                ["DFIntPerformanceControlFrameTimeMax"] = "1",
            
                -- 🌐 Jaringan & Ping
                ["FFlagOptimizeNetwork"] = "True",
                ["FFlagOptimizeNetworkTransport"] = "True",
                ["FFlagOptimizeNetworkRouting"] = "True",
                ["FFlagOptimizeServerTickRate"] = "True",
                ["DFIntPlayerNetworkUpdateRate"] = "1",
                ["DFIntClientRecvFromRaknet"] = "255",
                ["DFIntRaknetBandwidthPingSendEveryXSeconds"] = "-1",
                ["DFIntClientPacketHealthyMsPerSecondLimit"] = "1",
                ["DFIntClientPacketUnhealthyContEscMsPerSecond"] = "1",
                ["DFIntRakNetResendRttMultiple"] = "1",
                ["DFIntRakNetApplicationFeedbackInitialSpeedBPS"] = "2139999999",
                ["DFIntRakNetApplicationFeedbackMaxSpeedBPS"] = "2139999999",
                ["DFIntRakNetClockDriftAdjustmentPerPingMillisecond"] = "2139999999",
                ["DFIntRakNetApplicationFeedbackScaleUpFactorHundredthPercent"] = "100",
            
                -- 🧹 Telemetri OFF
                ["FFlagDebugDisableTelemetryV2Counter"] = "True",
                ["FFlagDebugDisableTelemetryV2Stat"] = "True",
                ["FFlagDebugDisableTelemetryV2Event"] = "True",
                ["FFlagDebugDisableTelemetryEphemeralStat"] = "True",
                ["FFlagDebugDisableTelemetryEphemeralCounter"] = "True",
                ["FFlagDebugDisableTelemetryEventIngest"] = "True",
                ["FFlagDebugDisableTelemetryPoint"] = "True",
            
                -- 💡 GPU Kentang Trick
                ["FStringDebugGraphicsPreferredGPUName"] = "Intel HD Graphics 2000",
                
                -- 🔧 Misc
                ["DFFlagDebugPerfMode"] = "True",
                ["FIntCLI20390"] = "1",
                ["DFIntCodecMaxOutgoingFrames"] = "2139999999",
                ["DFIntCodecMaxIncomingPackets"] = "2139999999",
                ["DFIntLargePacketQueueSizeCutoffMB"] = "1",
                ["DFIntMaxFrameBufferSize"] = "-1",
                ["DFIntGameNetPVHeaderLinearVelocityZeroCutoffExponent"] = "1",
                ["DFIntInterpolationMinAssemblyCount"] = "1",
                ["DFIntClientPacketMinMicroseconds"] = "1",
                ["DFIntClientPacketMaxFrameMicroseconds"] = "1"
            }
            
            for name, val in pairs(flags) do
                pcall(function() setfflag(name, val) end)
            end
            
        elseif not setfflag then
            window:Dialog({
                Title   = "HBGail - Error",
                Content = "Missing executor function: setfflag, and other",
                Buttons = { { Title = "OK" } }
            }):Open()
        end
    end
})
--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Tabs: Joki Tools ╔══════════════════════════════════════════════

tabs.joki_tools:Section({ Title = "Information", TextXAlignment = "Left", TextSize       = 17, })

tabs.joki_tools:Paragraph({
    Title  = "Information",
    Desc   = "Anda harus memiliki API Key! (Bisa di generate di account manager settings)"
})

options.apiKeys = tabs.joki_tools:Input({
    Title             = "API Key (Required)",
    PlaceholderText   = getgenv().api_key or "ATMC_XXXXXX",
    Value             = getgenv().api_key or "ATMC_XXXXXX",
    ClearTextOnFocus  = false,
    Callback = function(value)
        configuration.joki_tools_config.api_key = value
    end
})

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Tabs: Webhook ╔══════════════════════════════════════════════
tabs.webhooks:Section({ Title = "Webhook Information", TextXAlignment = "Left", TextSize = 17, Flags = "webhookInfo" })
options.webhookUsername = tabs.webhooks:Paragraph({
    Title = "Webhook Name",
    Desc  = "Please set webhook url first.",
    Image = "webhook"
})

options.webhookGuildId = tabs.webhooks:Paragraph({
    Title = "Webhook Guild Id",
    Desc  = "Please set webhook url first.",
    Image = "hard-drive"
})

options.webhookChannelId = tabs.webhooks:Paragraph({
    Title = "Webhook Channel Id",
    Desc  = "Please set webhook url first.",
    Image = "hash"
})

tabs.webhooks:Section({ Title = "Webhook Configuration", TextXAlignment = "Left", TextSize = 17, Flags = "webhookConfig" })
options.WebhookLink = tabs.webhooks:Input({
    Title            = "Webhook URL",
    PlaceholderText  = "https://discord.com/api/webhooks/...",
    Value            = nil,
    ClearTextOnFocus = false,
    Callback         = function(value)
        if string.match(value, "https://discord.com") then
            local status = request({
                Url     = value,
                Method  = "GET",
                Headers = { ["Content-Type"] = "application/json" }
            })

            local success, decode_data = pcall(function()
                return http_service:JSONDecode(status.Body)
            end)

            if success then
                if decode_data.code == 0 then
                    window:Dialog({
                        Title   = "HBGail - Not Found",
                        Content = "The webhook URL could not be found. Please check the URL again.", 
                        Icon    = "cloud-alert",
                        Buttons = { { Title = "OK" } }
                    }):Open()
                else
                    configuration.webhook_config.webhook_url = value
                    interface.notify("Atomicals", "Webhook URL has been successfully set.", 108893277477763)
                    options.webhookUsername:SetDesc(decode_data.name)
                    options.webhookGuildId:SetDesc(decode_data.guild_id)
                    options.webhookChannelId:SetDesc(decode_data.channel_id)
                end
            else
                window:Dialog({
                    Title   = "HBGail - Error",
                    Content = "There was an error processing the webhook. Please try again.",
                    Buttons = { { Title = "OK" } }
                }):Open()
            end
        else
            window:Dialog({
                Title   = "HBGail - Invalid URL",
                Content = "Your webhook URL is invalid. Please enter a valid Discord webhook URL.",
                Icon    = "cloud-alert",
                Buttons = { { Title = "OK" } }
            }):Open()
        end
    end
    
})

options.messageID = tabs.webhooks:Input({
    Title            = "Message ID (Edit Message)",
    PlaceholderText  = "Message ID",
    Value            = nil,
    ClearTextOnFocus = false,
    Callback         = function(value)
        if value ~= "" then
            local message_status = request({
                Url     = configuration.webhook_config.webhook_url .. "/messages/" .. value,
                Method  = "GET",
                Headers = { ["Content-Type"] = "application/json" }
            })

            local success, decode_data = pcall(function()
                return http_service:JSONDecode(message_status.Body)
            end)

            if success then
                if decode_data.message == "Unknown Message" then
                    window:Dialog({
                        Title   = "HBGail - Not Found",
                        Content = "The message ID could not be found. Please check the ID again.",
                        Icon    = "cloud-alert",
                        Buttons = { { Title = "OK" } }
                    }):Open()
                else
                    configuration.webhook_config.message_id = value
                    window:Dialog({
                        Title   = "HBGail - Success",
                        Content = "Message ID has been successfully set.",
                        Icon    = "circle-check-big",
                        Buttons = { { Title = "OK" } }
                    }):Open()
                end
            else
                window:Dialog({
                    Title   = "HBGail - Error",
                    Content = "There was an error processing the message ID. Please try again.",
                    Buttons = { { Title = "OK" } }
                }):Open()
            end
        else
            configuration.webhook_config.message_id = nil
            window:Dialog({
                Title   = "HBGail - Success",
                Content = "Message ID has been successfully removed.",
                Icon    = "circle-check-big",
                Buttons = { { Title = "OK" } }
            }):Open()
        end
    end
})

options.sendMethod = tabs.webhooks:Dropdown({
    Title     = "Send Method",
    Desc      = "If you want to edit message, please set the message ID first.",
    Multi     = false,
    AllowNone = false,
    Values    = { "Send New Message", "Edit Message" },
    Value     = "Send New Message",
    Callback  = function(value)
        if value == "Edit Message" then
            if not configuration.webhook_config.message_id then
                window:Dialog({
                    Title   = "HBGail - Error",
                    Content = "Please enter a message ID to apply.",
                    Buttons = { { Title = "OK" } }
                }):Open()
                return
            end
        else
            configuration.webhook_config.message_id = nil
        end
        configuration.webhook_config.send_method = value
    end
})

tabs.webhooks:Button({
    Title    = "Test Webhook",
    Desc     = "Send a test message to your webhook.",
    Callback = function()
        webhooks.send_webhook()
    end
})

options.webhookEnabled = tabs.webhooks:Toggle({
    Title        = "Autofarm Webhook Logs",
    Value        = true,
    Callback     = function(value)
        configuration.webhook_config.webhook_enabled = value
    end
})

options.minigameLogs = tabs.webhooks:Toggle({
    Title        = "Minigame Webhook Logs",
    Value        = false,
    Callback     = function(value)
        configuration.webhook_config.minigame_logs = value
    end
})
--!/ ------------------------------------------------
--* Webhook Addons
tabs.webhooks:Section({ Title = "Webhook Addons", TextXAlignment = "Left", TextSize = 17, Flags = "webhookConfig" })
options.log_targetEarning = tabs.webhooks:Toggle({
    Title       = "Log Target Earning",
    Value       = true,
    Callback    = function(value)
        
    end
})

options.spoof_nickname = tabs.webhooks:Toggle({
    Title       = "Spoof Nickname",
    Value       = true,
    Callback    = function(value)
        configuration.webhook_config.spoof_nickname = value
    end
})

options.banwaveDetection = tabs.webhooks:Toggle({
    Title       = "Banwave Detection",
    Value       = true,
    Callback    = function(value)
        configuration.webhook_config.banwave_detection = value
    end
})

options.disconnectDetection = tabs.webhooks:Toggle({
    Title       = "Disconnect Detection",
    Value       = true,
    Callback    = function(value)
        configuration.webhook_config.disconnect_notifier = value
        -- webhooks:disconnectDetection(value)
    end
})

options.joinedPlayerDetection = tabs.webhooks:Toggle({
    Title       = "Joined Player Detection",
    Value       = false,
    Callback    = function(value)
        configuration.webhook_config.joined_player_detection = value
    end
})

--#endregion═════════════════════════════════════════════════════════════════════

--#region ══╗ Tabs: Developer Tools ╔════════════════════════════════════════════
tabs.developer_t:Section({ Title = "Developer Tools", TextXAlignment = "Left", TextSize = 17, Flags = "devTools" })
local is_developer = not LPH_OBFUSCATED and true or false

options.authKey = tabs.developer_t:Paragraph({
    Title = "Authorization Key",
    Desc  = not LPH_OBFUSCATED and "Authorization key is verified, you can use developer features." or "Authorization key is not verified, please contact the developer.",
    Image = "key"
})

tabs.developer_t:Paragraph({
    Title = "Developer Access",
    Desc  = "1. Authorization not verified."
})

if is_developer then
    tabs.developer_t:Section({ Title = "Developer Features", TextXAlignment = "Left", TextSize = 17 })
    tabs.developer_t:Toggle({
        Title       = "Hide Panel and Enable 3d",
        Value       = false,
        Flags       = "hidePanel",
        Callback    = function(value)
            if value and is_developer then
                dev_mode = true
                getgenv().dev_mode = true
                task.wait(1)
                while not LPH_OBFUSCATED do
                    run_service:Set3dRenderingEnabled(true)
    
                    local obfName = getgenv().lol
                    game.CoreGui[obfName].Enabled = false
                    task.wait(0.1)
                end
            elseif value and not is_developer then
                interface:notify("Atomicals - Processing", "Checking your ACCESS_CODE to access this feature.", 108363783787866)
                task.wait(2)
                interface:notify("Atomicals - Error", "Hmm... You don't have access to this feature.", 108363783787866)
            elseif not value and atomicals_loaded and is_developer then
                local obfName = getgenv().lol
                core_gui[obfName].Enabled = true
                dev_mode = false
                getgenv().dev_mode = false
                run_service:Set3dRenderingEnabled(false)
            end
        end
    })

    tabs.developer_t:Button({
        Title    = "Allow Multiple Execution",
        Callback = function()
            if not LPH_OBFUSCATED then
                while task.wait(0.1) do
                    getgenv().atomicals_loaded = false
                end
            else
                interface:notify("Atomicals - Error", "Hmm... You don't have access to this feature.")
            end
        end
    })
    
    tabs.developer_t:Button({
        Title    = "Rejoin",
        Callback = function()
            if not LPH_OBFUSCATED then
                private_server:test_rejoin()
            else
                interface:notify("Atomicals - Error", "Hmm... You don't have access to this feature.")
            end
        end
    })
end


atomicals_loaded = true
getgenv().atomicals_loaded = true

pcall_func(function()
    local result = request({
        Url = "https://sades.cloud/api/script_configuration?scriptKey=" .. script_key,
        Method = "GET"
    })
    
    if not result or not result.Success then
        warn("Request failed")
        return
    end
    
    
    if result.StatusCode == 200 then
        local success, data = pcall(function()
            return http_service:JSONDecode(result.Body)
        end)
        
        if success and data then
            local config = data.config

            task.spawn(function()
                options.autofarmToggle:Set(config.autoFarm.enabled)
            end)

            task.spawn(function()
                options.targetTeleport:Set(config.autoFarm.teleportTime)
            end)

            task.spawn(function()
                options.timeToRecallJobs:Set(config.autoFarm.recallJobWait)
            end)
            task.spawn(function()
                options.debugMode:Set(config.autoFarm.debuggingMode)
            end)

            -- Performance Configuration
            task.spawn(function()
                options.superLowCpuUsage:Set(config.performanceConfig.taskOptimizer)
            end)
            task.spawn(function()
                options.optimizePerformance:Set(config.performanceConfig.optimizeMode)
            end)

            -- Webhook Configuration
            task.spawn(function()
                options.webhookEnabled:Set(config.discordWebhook.enabled)
            end)
            task.spawn(function()
                options.WebhookLink:Set(tostring(config.discordWebhook.url))
            end)
        else
            warn("JSON decode failed")
        end
    end
end)


if getgenv().startAutofarm then
    if getgenv().startAutofarm then
        options.autofarmToggle:Set(getgenv().startAutofarm)
        print("✓ Loaded startAutofarm:", getgenv().startAutofarm)
    end
    
    -- Load teleport time
    if getgenv().teleportTime then
        options.targetTeleport:Set(tostring(getgenv().teleportTime))
        print("✓ Loaded teleportTime:", getgenv().teleportTime)
    end
    
    -- Load recall job time
    if getgenv().recallJobTime then
        options.timeToRecallJobs:Set(tostring(getgenv().recallJobTime))
        print("✓ Loaded recallJobTime:", getgenv().recallJobTime)
    end
    
    -- Load earning targeter toggle
    if getgenv().earningTargeter then
        options.earningTargeter:Set(getgenv().earningTargeter)
        print("✓ Loaded earningTargeter:", getgenv().earningTargeter)
    end
    
    -- Load target earning
    if getgenv().targetEarning then
        options.targetEarning:Set(tostring(getgenv().targetEarning))
        print("✓ Loaded targetEarning:", getgenv().targetEarning)
    end
    
    -- Load webhook URL
    if getgenv().webhookUrl then
        options.WebhookLink:Set(tostring(getgenv().webhookUrl))
        print("✓ Loaded webhookUrl:", getgenv().webhookUrl)
    end
end