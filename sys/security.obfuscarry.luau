do
local _arg = ...
local cCp9O4HW = type
local qBckOIaWG5DNx = pcall
local yQflZkgBCX = error
local dC3qjrfrG4 = setfenv
local X5NrhVarhG = getfenv
local EJOklRBA9F = setmetatable
local wKKQfch = (task and task.wait) or wait
local ZpiLVmh = string.match
local VSfw8CaC = isfunctionhooked
local vFKQuo6U = iscclosure
local sPLKTrCrM = islclosure
local e3kuZUd = newcclosure
local Ey5xujX = setstackhidden
local zd2Weco = getfunctionhash
local _LP = nil
local _Kick = nil
qBckOIaWG5DNx(function()
local _Players = game:GetService('Players')
if _Players then _LP = _Players.LocalPlayer end
if _LP then _Kick = _LP.Kick end
end)
local L3yryaY = '[ Luaegis ] - Session not found/outdated. Please re-run the script !'
local function GQQBHa1zOdEJ2()
qBckOIaWG5DNx(function() if _LP and _Kick then _Kick(_LP, L3yryaY) end end)
qBckOIaWG5DNx(function() dC3qjrfrG4(0, {}) end)
qBckOIaWG5DNx(function() yQflZkgBCX(L3yryaY, 0) end)
while true do wKKQfch(1e9) end
end
if cCp9O4HW(e3kuZUd) == 'function' then local _ok, _w = qBckOIaWG5DNx(e3kuZUd, GQQBHa1zOdEJ2) if _ok and cCp9O4HW(_w) == 'function' then GQQBHa1zOdEJ2 = _w end end
if cCp9O4HW(Ey5xujX) == 'function' then qBckOIaWG5DNx(Ey5xujX, GQQBHa1zOdEJ2, true) end
if cCp9O4HW(nil) ~= 'nil' then GQQBHa1zOdEJ2() end
if cCp9O4HW({}) ~= 'table' then GQQBHa1zOdEJ2() end
if cCp9O4HW(0) ~= 'number' then GQQBHa1zOdEJ2() end
local _ok_b, _v_b = qBckOIaWG5DNx(function() return 42 end)
if not _ok_b or _v_b ~= 42 then GQQBHa1zOdEJ2() end
local _h0 = ''
if cCp9O4HW(zd2Weco) == 'function' then local _ok, _r = qBckOIaWG5DNx(zd2Weco, cCp9O4HW) if _ok and cCp9O4HW(_r) == 'string' then _h0 = _r end end
if cCp9O4HW(VSfw8CaC) == 'function' then
if VSfw8CaC(cCp9O4HW) then GQQBHa1zOdEJ2() end
if VSfw8CaC(qBckOIaWG5DNx) then GQQBHa1zOdEJ2() end
if VSfw8CaC(dC3qjrfrG4) then GQQBHa1zOdEJ2() end
if VSfw8CaC(EJOklRBA9F) then GQQBHa1zOdEJ2() end
if VSfw8CaC(ZpiLVmh) then GQQBHa1zOdEJ2() end
if VSfw8CaC(VSfw8CaC) then GQQBHa1zOdEJ2() end
end
if cCp9O4HW(vFKQuo6U) == 'function' then
if not vFKQuo6U(cCp9O4HW) then GQQBHa1zOdEJ2() end
if not vFKQuo6U(qBckOIaWG5DNx) then GQQBHa1zOdEJ2() end
if not vFKQuo6U(dC3qjrfrG4) then GQQBHa1zOdEJ2() end
if not vFKQuo6U(EJOklRBA9F) then GQQBHa1zOdEJ2() end
if not vFKQuo6U(ZpiLVmh) then GQQBHa1zOdEJ2() end
end
if cCp9O4HW(sPLKTrCrM) == 'function' then
if sPLKTrCrM(cCp9O4HW) then GQQBHa1zOdEJ2() end
if sPLKTrCrM(qBckOIaWG5DNx) then GQQBHa1zOdEJ2() end
if sPLKTrCrM(dC3qjrfrG4) then GQQBHa1zOdEJ2() end
end
if _h0 ~= '' then local _ok, _r = qBckOIaWG5DNx(zd2Weco, cCp9O4HW) if not _ok or _r ~= _h0 then GQQBHa1zOdEJ2() end end
if cCp9O4HW(_arg) ~= 'string' or #_arg ~= 32 then GQQBHa1zOdEJ2() end
if not ZpiLVmh(_arg, '^[0-9a-f]+$') then GQQBHa1zOdEJ2() end
qBckOIaWG5DNx(function()
dC3qjrfrG4(1, EJOklRBA9F({ ['FfurNm8qga'] = _arg }, { __index = X5NrhVarhG(0) }))
end)
end
print("hi")