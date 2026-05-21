--[[

    2026 LuaAegis.

    by LuaAegis Team ( v32encrypt )

]]

local _msg = {}

-- - palette pulled from the dashboard user-detail modal (see app/(dashboard)/users/page.tsx). - \\
local __palette = {
    bg         = Color3.fromRGB( 28,  28,  30),
    border     = Color3.fromRGB(255, 255, 255),
    text_title = Color3.fromRGB(255, 255, 255),
    text_body  = Color3.fromRGB(217, 218, 220),
    btn_bg     = Color3.fromRGB( 59, 130, 246),
    btn_hover  = Color3.fromRGB( 80, 145, 250),
    btn_text   = Color3.fromRGB(255, 255, 255),
}

-- - resolve CoreGui through cloneref when available (executor sandbox safety) - \\
local function __get_coregui()

    local __ok, __ref = pcall(function() return cloneref(game:GetService('CoreGui')) end)
    if __ok and __ref then return __ref end
    return game:GetService('CoreGui')

end

-- - font: Inter via Roblox marketplace asset family id (12187365364). - \\
-- - falls back to Gotham (bundled, weight-matched) if Font.fromId throws. - \\
local __inter_id = 12187365364

local function __make_font(weight)

    local __ok, __font = pcall(Font.fromId, __inter_id, weight, Enum.FontStyle.Normal)
    if __ok and __font then return __font end

    if weight == Enum.FontWeight.Bold     then return Font.fromEnum(Enum.Font.GothamBold)     end
    if weight == Enum.FontWeight.SemiBold then return Font.fromEnum(Enum.Font.GothamSemibold) end
    if weight == Enum.FontWeight.Medium   then return Font.fromEnum(Enum.Font.GothamMedium)   end
    return Font.fromEnum(Enum.Font.Gotham)

end

-- - render one dialog. caller can invoke multiple times; each call returns its ScreenGui handle. - \\
function _msg.render(title, desc)

    local __title = tostring(title or 'Lua Aegis')
    local __desc  = tostring(desc  or '')

    -- - root: ScreenGui sitting on top of CoreGui - \\
    local __sg = Instance.new('ScreenGui')
    __sg.Name           = '_msg_dialog'
    __sg.ResetOnSpawn   = false
    __sg.IgnoreGuiInset = true
    __sg.DisplayOrder   = 1000
    __sg.ZIndexBehavior = Enum.ZIndexBehavior.Sibling

    -- - dimmed click-blocking backdrop - \\
    local __backdrop = Instance.new('Frame')
    __backdrop.Name                   = '_backdrop'
    __backdrop.Size                   = UDim2.fromScale(1, 1)
    __backdrop.BackgroundColor3       = Color3.fromRGB(0, 0, 0)
    __backdrop.BackgroundTransparency = 0.45
    __backdrop.BorderSizePixel        = 0
    __backdrop.ZIndex                 = 0
    __backdrop.Parent                 = __sg

    -- - mainframe: centered card - \\
    local __mainframe = Instance.new('Frame')
    __mainframe.Name             = '_mainframe'
    __mainframe.AnchorPoint      = Vector2.new(0.5, 0.5)
    __mainframe.Position         = UDim2.fromScale(0.5, 0.5)
    __mainframe.Size             = UDim2.fromOffset(441, 256)
    __mainframe.BackgroundColor3 = __palette.bg
    __mainframe.BorderSizePixel  = 0
    __mainframe.ZIndex           = 1
    __mainframe.Parent           = __sg

    local __corner = Instance.new('UICorner')
    __corner.CornerRadius = UDim.new(0, 22)
    __corner.Parent       = __mainframe

    local __stroke = Instance.new('UIStroke')
    __stroke.ApplyStrokeMode = Enum.ApplyStrokeMode.Border
    __stroke.Color           = __palette.border
    __stroke.LineJoinMode    = Enum.LineJoinMode.Round
    __stroke.Thickness       = 1
    __stroke.Transparency    = 0.9
    __stroke.Parent          = __mainframe

    -- - title - \\
    local __title_lbl = Instance.new('TextLabel')
    __title_lbl.Name                  = '_title'
    __title_lbl.Position              = UDim2.fromOffset(28, 22)
    __title_lbl.Size                  = UDim2.fromOffset(385, 28)
    __title_lbl.BackgroundTransparency = 1
    __title_lbl.Text                  = __title
    __title_lbl.TextSize              = 22
    __title_lbl.FontFace              = __make_font(Enum.FontWeight.Medium)
    __title_lbl.TextColor3            = __palette.text_title
    __title_lbl.TextXAlignment        = Enum.TextXAlignment.Left
    __title_lbl.TextYAlignment        = Enum.TextYAlignment.Center
    __title_lbl.TextTruncate          = Enum.TextTruncate.AtEnd
    __title_lbl.Parent                = __mainframe

    -- - description body - \\
    local __desc_lbl = Instance.new('TextLabel')
    __desc_lbl.Name                  = '_desc'
    __desc_lbl.Position              = UDim2.fromOffset(28, 60)
    __desc_lbl.Size                  = UDim2.fromOffset(385, 142)
    __desc_lbl.BackgroundTransparency = 1
    __desc_lbl.Text                  = __desc
    __desc_lbl.TextSize              = 16
    __desc_lbl.FontFace              = __make_font(Enum.FontWeight.Regular)
    __desc_lbl.TextColor3            = __palette.text_body
    __desc_lbl.TextXAlignment        = Enum.TextXAlignment.Left
    __desc_lbl.TextYAlignment        = Enum.TextYAlignment.Top
    __desc_lbl.TextWrapped           = true
    __desc_lbl.RichText              = false
    __desc_lbl.Parent                = __mainframe

    -- - dismiss button (bottom right) - \\
    local __btn = Instance.new('TextButton')
    __btn.Name             = '_button'
    __btn.AnchorPoint      = Vector2.new(1, 1)
    __btn.Position         = UDim2.new(1, -22, 1, -22)
    __btn.Size             = UDim2.fromOffset(127, 41)
    __btn.BackgroundColor3 = __palette.btn_bg
    __btn.BorderSizePixel  = 0
    __btn.AutoButtonColor  = false
    __btn.Text             = 'Dismiss'
    __btn.TextSize         = 16
    __btn.FontFace         = __make_font(Enum.FontWeight.Medium)
    __btn.TextColor3       = __palette.btn_text
    __btn.Parent           = __mainframe

    local __btn_corner = Instance.new('UICorner')
    __btn_corner.CornerRadius = UDim.new(1, 0)
    __btn_corner.Parent       = __btn

    -- - cheap hover swap (no tween dependency) - \\
    __btn.MouseEnter:Connect(function() __btn.BackgroundColor3 = __palette.btn_hover end)
    __btn.MouseLeave:Connect(function() __btn.BackgroundColor3 = __palette.btn_bg    end)

    -- - mount + bind dismiss - \\
    __sg.Parent = __get_coregui()

    local __conn
    __conn = __btn.MouseButton1Click:Connect(function()
        if __conn then pcall(function() __conn:Disconnect() end) end
        pcall(function() __sg:Destroy() end)
    end)

    return __sg

end

return _msg
