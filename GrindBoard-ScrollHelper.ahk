#Requires AutoHotkey v2.0
#SingleInstance Force
A_MaxHotkeysPerInterval := 500
ProcessSetPriority "High"

appName := "GrindBoard Scroll Helper"
installDir := EnvGet("LocalAppData") "\GrindBoardScrollHelper"
installedExe := installDir "\GrindBoard-ScrollHelper.exe"
iniPath := installDir "\settings.ini"
startupLink := A_Startup "\GrindBoard-ScrollHelper.lnk"

; =========================================================
; LOAD SETTINGS (Defaults if settings.ini doesn't exist yet)
; =========================================================
global WheelLines := Integer(IniRead(iniPath, "Scroll", "WheelLines", "2"))
global HoverDeadzone := Integer(IniRead(iniPath, "Scroll", "HoverDeadzone", "120"))
global AutoScrollSpeed := Integer(IniRead(iniPath, "Scroll", "AutoScrollSpeed", "22"))

SaveSettings() {
    if !DirExist(installDir)
        DirCreate(installDir)
    IniWrite(WheelLines, iniPath, "Scroll", "WheelLines")
    IniWrite(HoverDeadzone, iniPath, "Scroll", "HoverDeadzone")
    IniWrite(AutoScrollSpeed, iniPath, "Scroll", "AutoScrollSpeed")
}

; =========================================================
; SETUP WIZARD (Install / Uninstall)
; =========================================================
isEmbedded := (A_Args.Length > 0 && A_Args[1] = "--embedded")
isWizardArg := (A_Args.Length > 0 && A_Args[1] = "--wizard")

if (!isEmbedded && ((A_IsCompiled && A_ScriptFullPath != installedExe) || isWizardArg)) {
    ShowSetupWizard()
    return
}

ShowSetupWizard() {
    isInstalled := FileExist(installedExe) || FileExist(startupLink)

    wiz := Gui("-MaximizeBox -MinimizeBox", appName " Setup")
    wiz.BackColor := "FFFFFF"
    wiz.MarginX := 24
    wiz.MarginY := 20

    wiz.SetFont("s13 Bold c111827", "Segoe UI")
    titleText := wiz.AddText("w380", isInstalled ? "Manage " appName : "Install " appName)

    wiz.SetFont("s9.5 Norm c4B5563", "Segoe UI")
    descText := wiz.AddText("w380 y+8", isInstalled
        ? "GrindBoard Scroll Helper is active on your PC.`n`n• Adjust sensitivity anytime from the system tray icon`n• Starts automatically with Windows"
        : "Enables mouse-wheel hover scroll and middle-click fast scroll over GrindBoard on Lively Wallpaper.`n`n• Adjustable scroll speed from the system tray`n• Runs lightweight at Windows startup")

    wiz.AddText("w380 h1 y+16 BackgroundE5E7EB")

    wiz.SetFont("s9.5 Bold", "Segoe UI")
    actionBtn := wiz.AddButton("w130 h34 x24 y+14 Default", isInstalled ? "Uninstall" : "Install")
    wiz.SetFont("s9.5 Norm", "Segoe UI")
    closeBtn := wiz.AddButton("w95 h34 x+10", "Cancel")

    actionBtn.OnEvent("Click", (*) => isInstalled ? DoUninstall() : DoInstall())
    closeBtn.OnEvent("Click", (*) => ExitApp())
    wiz.OnEvent("Close", (*) => ExitApp())

    wiz.Show("AutoSize Center")

    DoInstall() {
        actionBtn.Enabled := false
        closeBtn.Enabled := false
        DirCreate(installDir)
        FileCopy(A_ScriptFullPath, installedExe, true)
        SaveSettings()
        FileCreateShortcut(installedExe, startupLink)
        Run('"' installedExe '"')

        titleText.Value := "Installed & Running"
        descText.Value := appName " is active in your system tray.`n`nRight-click its tray icon anytime to adjust scroll sensitivity."
        actionBtn.Visible := false
        closeBtn.Text := "Finish"
        closeBtn.Enabled := true
        closeBtn.Focus()
    }

    DoUninstall() {
        actionBtn.Enabled := false
        closeBtn.Enabled := false
        for proc in ComObjGet("winmgmts:").ExecQuery("Select * from Win32_Process where ExecutablePath = '" StrReplace(installedExe, "\", "\\") "'")
            proc.Terminate()
        Sleep 300
        try FileDelete(startupLink)
        try DirDelete(installDir, true)

        titleText.Value := "Uninstalled"
        descText.Value := appName " has been stopped and removed from Windows startup."
        actionBtn.Visible := false
        closeBtn.Text := "Close"
        closeBtn.Enabled := true
        closeBtn.Focus()
    }
}

; =========================================================
; LIVE SENSITIVITY SETTINGS GUI (From Tray Menu)
; =========================================================
ShowSettingsGui() {
    global WheelLines, HoverDeadzone, AutoScrollSpeed
    static sGui := ""
    if IsObject(sGui) {
        try {
            sGui.Show()
            return
        }
    }

    sGui := Gui("-MaximizeBox -MinimizeBox", appName " - Sensitivity")
    sGui.BackColor := "FFFFFF"
    sGui.MarginX := 22
    sGui.MarginY := 18

    sGui.SetFont("s11 Bold c111827", "Segoe UI")
    sGui.AddText("w340", "Scroll Sensitivity Settings")

    ; 1. Wheel Lines per Step (1 to 10)
    sGui.SetFont("s9.5 Bold c374151", "Segoe UI")
    lblWheel := sGui.AddText("w340 y+14", "Wheel Scroll Speed: " WheelLines " lines per notch")
    sGui.SetFont("s8.5 Norm c6B7280", "Segoe UI")
    sGui.AddText("w340 y+2", "Higher = faster mouse-wheel scrolling")
    sldWheel := sGui.AddSlider("w340 y+4 Range1-10 TickInterval1 ToolTip", WheelLines)

    ; 2. Middle-Click Auto-Scroll Sensitivity (5 to 50)
    sGui.SetFont("s9.5 Bold c374151", "Segoe UI")
    autoSens := 55 - AutoScrollSpeed
    lblAuto := sGui.AddText("w340 y+14", "Middle-Click Drag Sensitivity: " autoSens "%")
    sGui.SetFont("s8.5 Norm c6B7280", "Segoe UI")
    sGui.AddText("w340 y+2", "Higher = less mouse movement needed for fast autoscroll")
    sldAuto := sGui.AddSlider("w340 y+4 Range5-50 TickInterval5 ToolTip", autoSens)

    ; 3. Section Switch Deadzone (40px to 250px)
    sGui.SetFont("s9.5 Bold c374151", "Segoe UI")
    lblZone := sGui.AddText("w340 y+14", "Panel Focus Switch Distance: " HoverDeadzone " px")
    sGui.SetFont("s8.5 Norm c6B7280", "Segoe UI")
    sGui.AddText("w340 y+2", "Distance cursor moves before switching focus to a new card")
    sldZone := sGui.AddSlider("w340 y+4 Range40-250 TickInterval30 ToolTip", HoverDeadzone)

    sldWheel.OnEvent("Change", (*) => (
        WheelLines := sldWheel.Value,
        lblWheel.Value := "Wheel Scroll Speed: " WheelLines " lines per notch",
        SaveSettings()
    ))
    sldAuto.OnEvent("Change", (*) => (
        AutoScrollSpeed := 55 - sldAuto.Value,
        lblAuto.Value := "Middle-Click Drag Sensitivity: " sldAuto.Value "%",
        SaveSettings()
    ))
    sldZone.OnEvent("Change", (*) => (
        HoverDeadzone := sldZone.Value,
        lblZone.Value := "Panel Focus Switch Distance: " HoverDeadzone " px",
        SaveSettings()
    ))

    sGui.SetFont("s9.5 Norm", "Segoe UI")
    btnReset := sGui.AddButton("w110 h30 y+16", "Reset Defaults")
    btnDone := sGui.AddButton("w90 h30 x+140 Default", "Done")

    btnReset.OnEvent("Click", (*) => (
        WheelLines := 2, HoverDeadzone := 120, AutoScrollSpeed := 22,
        sldWheel.Value := 2, sldAuto.Value := 33, sldZone.Value := 120,
        lblWheel.Value := "Wheel Scroll Speed: 2 lines per notch",
        lblAuto.Value := "Middle-Click Drag Sensitivity: 33%",
        lblZone.Value := "Panel Focus Switch Distance: 120 px",
        SaveSettings()
    ))
    btnDone.OnEvent("Click", (*) => sGui.Hide())
    sGui.OnEvent("Close", (*) => sGui.Hide())

    sGui.Show("AutoSize Center")
}

; =========================================================
; TRAY MENU
; =========================================================
A_IconTip := appName
A_TrayMenu.Delete()
A_TrayMenu.Add("Scroll Sensitivity Settings...", (*) => ShowSettingsGui())
A_TrayMenu.Add()
A_TrayMenu.Add("Uninstall " appName, (*) => Run('"' A_ScriptFullPath '" --wizard'))
A_TrayMenu.Add("Exit", (*) => ExitApp())
A_TrayMenu.Default := "Scroll Sensitivity Settings..."

; =========================================================
; DESKTOP FOCUS & SCROLL HELPERS
; =========================================================
IsMouseOverDesktop() {
    if (GetKeyState("Ctrl", "P") || GetKeyState("Shift", "P") || GetKeyState("Alt", "P") || GetKeyState("LWin", "P"))
        return false

    MouseGetPos , , &HoveredWin
    if !HoveredWin
        return false
    winClass := WinGetClass(HoveredWin)
    return (winClass = "Progman" || winClass = "WorkerW")
}

FocusDesktopContainer(HoveredWin, HoveredCtrl, mX, mY) {
    if !WinActive("ahk_id " HoveredWin)
        WinActivate(HoveredWin)

    if (HoveredCtrl != "SysListView321") {
        WinGetPos &wX, &wY, , , HoveredWin
        relX := mX - wX
        relY := mY - wY
        ControlClick("x" relX " y" relY, HoveredWin, , "Left", 1, "D Pos")
        ControlClick("x" (relX + 2) " y" (relY + 2), HoveredWin, , "Left", 1, "U Pos")
    }
}

HandleMouseWheel(direction) {
    static lastFocusX := -99999
    static lastFocusY := -99999
    static lastFocusTime := 0

    CoordMode "Mouse", "Screen"
    MouseGetPos &mX, &mY, &HoveredWin, &HoveredCtrl
    movedDistance := Max(Abs(mX - lastFocusX), Abs(mY - lastFocusY))
    timeSinceFocus := A_TickCount - lastFocusTime

    if (!WinActive("ahk_id " HoveredWin) || (movedDistance > HoverDeadzone && timeSinceFocus > 400)) {
        FocusDesktopContainer(HoveredWin, HoveredCtrl, mX, mY)
        lastFocusX := mX
        lastFocusY := mY
        lastFocusTime := A_TickCount
    }
    SendInput "{" direction " " WheelLines "}"
}

ToggleAutoScroll() {
    static active := false
    static anchorX := 0
    static anchorY := 0

    if (active) {
        active := false
        SetTimer(AutoScrollTick, 0)
        ToolTip()
        return
    }

    CoordMode "Mouse", "Screen"
    MouseGetPos &anchorX, &anchorY, &HoveredWin, &HoveredCtrl
    FocusDesktopContainer(HoveredWin, HoveredCtrl, anchorX, anchorY)

    active := true
    ToolTip("⇅", anchorX + 12, anchorY - 12)
    SetTimer(AutoScrollTick, 35)

    AutoScrollTick() {
        if (!active || GetKeyState("LButton", "P") || GetKeyState("RButton", "P") || GetKeyState("Esc", "P")) {
            active := false
            SetTimer(AutoScrollTick, 0)
            ToolTip()
            return
        }

        CoordMode "Mouse", "Screen"
        MouseGetPos &curX, &curY
        deltaY := curY - anchorY

        if (Abs(deltaY) > 18) {
            steps := Min(10, Max(1, Floor((Abs(deltaY) - 18) / AutoScrollSpeed) + 1))
            key := (deltaY > 0) ? "{Down " steps "}" : "{Up " steps "}"
            SendInput key
        }
    }
}

#HotIf IsMouseOverDesktop()
WheelUp:: HandleMouseWheel("Up")
WheelDown:: HandleMouseWheel("Down")
MButton:: ToggleAutoScroll()
#HotIf
