print("You have run " .. LGS_ScriptName)
print("Current version: " .. LGS_ScriptVersion)
print("Welcome " .. LGS_DiscordUsername .. "!")
print("Your discord ID is " .. LGS_DiscordID)
print("You have " .. LGS_Executions .. " executions")
print("The script has " .. LGS_ScriptExecutions .. " executions in total")
print("Your keynote is " .. LGS_Keynote)
print("Your key has " .. LGS_TimeLeft .. " seconds remaining")
print("Your HWID is " .. LGS_CurrentHWID)
print("Your session id is " .. LGS_SessionID)
print("There are " .. LGS_TotalSessions .. " people using the script")

if LGS_PREMIUM then
    print("You're a premium user!")
else
    print("You are not premium.")
end
