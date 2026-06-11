local old
old = hookfunction(request, function(options)
    -- intercept request keluar
    if options and options.Url and options.Url:find("api.jnkie.com") then
        -- selalu return response yang kita mau
        return {
            Success = true,
            StatusCode = 200,
            StatusMessage = "OK",
            Headers = { ["Content-Type"] = "application/json" },
            Body = game:GetService("HttpService"):JSONEncode({
                valid = true,
                whitelisted = true,
                expires = "9999999999",
                hwid = "spoofed"
            })
        }
    end
    -- bypass key validation - selalu return valid
    if options and options.Url and (options.Url:find("/auth/") or options.Url:find("/key/") or options.Url:find("/whitelist/")) then
        return {
            Success = true,
            StatusCode = 200,
            StatusMessage = "OK",
            Headers = { ["Content-Type"] = "application/json" },
            Body = game:GetService("HttpService"):JSONEncode({
                valid = true,
                whitelisted = true,
                expires = "9999999999"
            })
        }
    end
    -- selain itu jalankan asli
    return old(options)
end)