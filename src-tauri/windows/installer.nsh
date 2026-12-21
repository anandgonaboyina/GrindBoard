; Branded 3-screen NSIS wizard hooks & custom controls for GrindBoard Wallpaper
; Built for @anandgonaboyina (https://github.com/anandgonaboyina)

Var GbWelcomeTitleLbl
Var GbWelcomeSubLink
Var GbWelcomeNote
Var GbWelcomeSectionLbl
Var GbWelcomePathLbl
Var GbWelcomeFontTitle
Var GbWelcomeFontBold
Var GbWelcomeFontSmall

Var GbChkAutoStart
Var GbChkWallpaper
Var GbChkOverlay
Var GbChkIdleQuote
Var GbChkHideIcons

Var GbOptAutoStart
Var GbOptWallpaper
Var GbOptOverlay
Var GbOptIdleQuote
Var GbOptHideIcons

Var GbJsonAuto
Var GbJsonWall
Var GbJsonOverlay
Var GbJsonIdle
Var GbJsonHideIcons

!macro NSIS_HOOK_ONINIT
  ; Default checkbox states if running silently or before Welcome page renders
  StrCpy $GbOptAutoStart "1"
  StrCpy $GbOptWallpaper "1"
  StrCpy $GbOptOverlay "1"
  StrCpy $GbOptIdleQuote "0"
  StrCpy $GbOptHideIcons "1"
!macroend

Function GbOpenGithubProfile
  ExecShell "open" "https://github.com/anandgonaboyina"
FunctionEnd

Function GbBoolFromFlag
  Pop $R0
  ${If} $R0 == "1"
    Push "true"
  ${Else}
    Push "false"
  ${EndIf}
FunctionEnd

!macro NSIS_HOOK_AFTER_PAGES
Function GrindBoardWelcomeShow
  ; Ensure crisp modern Segoe UI fonts (integer sizes) and pure white page canvas
  CreateFont $GbWelcomeFontTitle "Segoe UI" 12 700
  CreateFont $GbWelcomeFontBold "Segoe UI" 9 700
  CreateFont $GbWelcomeFontSmall "Segoe UI" 8 400
  SetCtlColors $mui.WelcomePage "" 0xFFFFFF

  ; Hide & remove default MUI welcome title & body labels so they cannot paint over checkboxes
  ShowWindow $mui.WelcomePage.Title 0
  ShowWindow $mui.WelcomePage.Text 0
  System::Call 'user32::DestroyWindow(p$mui.WelcomePage.Title)'
  System::Call 'user32::DestroyWindow(p$mui.WelcomePage.Text)'

  ; 1. Welcome Title (to the right of the 109u sidebar banner, within 195u white content width)
  ${NSD_CreateLabel} 120u 8u 195u 26u "Welcome to GrindBoard Wallpaper"
  Pop $GbWelcomeTitleLbl
  SetCtlColors $GbWelcomeTitleLbl 0x0F172A 0xFFFFFF
  SendMessage $GbWelcomeTitleLbl ${WM_SETFONT} $GbWelcomeFontTitle 0

  ; 2. Author attribution clickable link
  ${NSD_CreateLink} 120u 35u 195u 18u "Built by @anandgonaboyina (github.com/anandgonaboyina)"
  Pop $GbWelcomeSubLink
  SetCtlColors $GbWelcomeSubLink 0x0284C7 0xFFFFFF
  SendMessage $GbWelcomeSubLink ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${NSD_OnClick} $GbWelcomeSubLink GbOpenGithubProfile

  ; 3. Concise 2-line Quick-Start note
  ${NSD_CreateLabel} 120u 55u 195u 26u "Runs quietly in your Windows System Tray (bottom-right taskbar) so your wallpaper and floating overlays stay ready without cluttering your taskbar."
  Pop $GbWelcomeNote
  SetCtlColors $GbWelcomeNote 0x334155 0xFFFFFF
  SendMessage $GbWelcomeNote ${WM_SETFONT} $GbWelcomeFontSmall 0

  ; 4. Section heading
  ${NSD_CreateLabel} 120u 84u 195u 12u "Quick setup preferences:"
  Pop $GbWelcomeSectionLbl
  SetCtlColors $GbWelcomeSectionLbl 0x0F172A 0xFFFFFF
  SendMessage $GbWelcomeSectionLbl ${WM_SETFONT} $GbWelcomeFontBold 0

  ; 5. Native checkboxes (no SetCtlColors / no UXTHEME override so Windows paints them natively)
  ${NSD_CreateCheckbox} 120u 98u 195u 13u "Start GrindBoard automatically with Windows"
  Pop $GbChkAutoStart
  SendMessage $GbChkAutoStart ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${If} $GbOptAutoStart == "1"
    SendMessage $GbChkAutoStart ${BM_SETCHECK} ${BST_CHECKED} 0
  ${Else}
    SendMessage $GbChkAutoStart ${BM_SETCHECK} ${BST_UNCHECKED} 0
  ${EndIf}

  ${NSD_CreateCheckbox} 120u 114u 195u 13u "Enable Live Wallpaper Mode"
  Pop $GbChkWallpaper
  SendMessage $GbChkWallpaper ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${If} $GbOptWallpaper == "1"
    SendMessage $GbChkWallpaper ${BM_SETCHECK} ${BST_CHECKED} 0
  ${Else}
    SendMessage $GbChkWallpaper ${BM_SETCHECK} ${BST_UNCHECKED} 0
  ${EndIf}

  ${NSD_CreateCheckbox} 120u 130u 195u 13u "Enable Floating Overlay Widgets (Top Pill && Companion)"
  Pop $GbChkOverlay
  SendMessage $GbChkOverlay ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${If} $GbOptOverlay == "1"
    SendMessage $GbChkOverlay ${BM_SETCHECK} ${BST_CHECKED} 0
  ${Else}
    SendMessage $GbChkOverlay ${BM_SETCHECK} ${BST_UNCHECKED} 0
  ${EndIf}

  ${NSD_CreateCheckbox} 120u 146u 195u 13u "Enable Idle Time Span && Quote Overlay"
  Pop $GbChkIdleQuote
  SendMessage $GbChkIdleQuote ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${If} $GbOptIdleQuote == "1"
    SendMessage $GbChkIdleQuote ${BM_SETCHECK} ${BST_CHECKED} 0
  ${Else}
    SendMessage $GbChkIdleQuote ${BM_SETCHECK} ${BST_UNCHECKED} 0
  ${EndIf}

  ${NSD_CreateCheckbox} 120u 162u 195u 13u "Hide Windows desktop icons while running (auto-restores)"
  Pop $GbChkHideIcons
  SendMessage $GbChkHideIcons ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${If} $GbOptHideIcons == "1"
    SendMessage $GbChkHideIcons ${BM_SETCHECK} ${BST_CHECKED} 0
  ${Else}
    SendMessage $GbChkHideIcons ${BM_SETCHECK} ${BST_UNCHECKED} 0
  ${EndIf}

  ; 6. Per-user install destination note
  ${NSD_CreateLabel} 120u 177u 195u 18u "Installs silently to AppData for the current user — no Admin prompt required."
  Pop $GbWelcomePathLbl
  SetCtlColors $GbWelcomePathLbl 0x334155 0xFFFFFF
  SendMessage $GbWelcomePathLbl ${WM_SETFONT} $GbWelcomeFontSmall 0
FunctionEnd
!macroend

Function GrindBoardWelcomeLeave
  ${NSD_GetState} $GbChkAutoStart $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $GbOptAutoStart "1"
  ${Else}
    StrCpy $GbOptAutoStart "0"
  ${EndIf}

  ${NSD_GetState} $GbChkWallpaper $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $GbOptWallpaper "1"
  ${Else}
    StrCpy $GbOptWallpaper "0"
  ${EndIf}

  ${NSD_GetState} $GbChkOverlay $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $GbOptOverlay "1"
  ${Else}
    StrCpy $GbOptOverlay "0"
  ${EndIf}

  ${NSD_GetState} $GbChkIdleQuote $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $GbOptIdleQuote "1"
  ${Else}
    StrCpy $GbOptIdleQuote "0"
  ${EndIf}

  ${NSD_GetState} $GbChkHideIcons $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $GbOptHideIcons "1"
  ${Else}
    StrCpy $GbOptHideIcons "0"
  ${EndIf}
FunctionEnd

!macro NSIS_HOOK_POSTINSTALL
  ; 1. Remove any legacy duplicate Run key and configure canonical autostart entry
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "GrindBoardWallpaper"
  ${If} $GbOptAutoStart == "1"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  ${Else}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  ${EndIf}

  ; 2. Write installer-prefs.json so GrindBoard initializes once on first startup
  Push $GbOptAutoStart
  Call GbBoolFromFlag
  Pop $GbJsonAuto

  Push $GbOptWallpaper
  Call GbBoolFromFlag
  Pop $GbJsonWall

  Push $GbOptOverlay
  Call GbBoolFromFlag
  Pop $GbJsonOverlay

  Push $GbOptIdleQuote
  Call GbBoolFromFlag
  Pop $GbJsonIdle

  Push $GbOptHideIcons
  Call GbBoolFromFlag
  Pop $GbJsonHideIcons

  CreateDirectory "$LOCALAPPDATA\GrindBoard Wallpaper"
  FileOpen $0 "$LOCALAPPDATA\GrindBoard Wallpaper\installer-prefs.json" w
  FileWrite $0 '{"autoStart":$GbJsonAuto,"wallpaperMode":$GbJsonWall,"overlayWidgets":$GbJsonOverlay,"idleQuoteOverlay":$GbJsonIdle,"hideDesktopIcons":$GbJsonHideIcons,"applied":false}'
  FileClose $0

  ; Pre-seed runtime overlay_widgets.json so overlay configuration matches right away
  CreateDirectory "$LOCALAPPDATA\GrindBoardWallpaper"
  FileOpen $0 "$LOCALAPPDATA\GrindBoardWallpaper\overlay_widgets.json" w
  FileWrite $0 '{"topPill":$GbJsonOverlay,"companion":$GbJsonOverlay,"quickToggles":false}'
  FileClose $0

  ; Pre-seed crash-safe desktop icon visibility state
  FileOpen $0 "$LOCALAPPDATA\GrindBoardWallpaper\desktop_icons_state.json" w
  FileWrite $0 '{"enabled":$GbJsonHideIcons,"iconsHiddenByGrindboard":false,"iconsWereVisible":true}'
  FileClose $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Restore Windows desktop icons only if GrindBoard previously hid them
  nsExec::ExecToStack 'powershell -NoProfile -WindowStyle Hidden -Command "try { $$p = Join-Path $$env:LOCALAPPDATA ''GrindBoardWallpaper\desktop_icons_state.json''; if (Test-Path $$p) { $$s = Get-Content $$p -Raw | ConvertFrom-Json; if ($$s.iconsHiddenByGrindboard -and $$s.iconsWereVisible) { Add-Type -Name U -Namespace W -MemberDefinition ''[DllImport(\"user32.dll\")] public static extern IntPtr FindWindow(string c, string n); [DllImport(\"user32.dll\")] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string n); [DllImport(\"user32.dll\")] public static extern bool ShowWindow(IntPtr h, int cmd);''; $$pm = [W.U]::FindWindow(''Progman'', $$null); $$dv = [W.U]::FindWindowEx($$pm, [IntPtr]::Zero, ''SHELLDLL_DefView'', $$null); if ($$dv -eq [IntPtr]::Zero) { $$w = [IntPtr]::Zero; do { $$w = [W.U]::FindWindowEx([IntPtr]::Zero, $$w, ''WorkerW'', $$null); if ($$w -ne [IntPtr]::Zero) { $$dv = [W.U]::FindWindowEx($$w, [IntPtr]::Zero, ''SHELLDLL_DefView'', $$null); } } while ($$w -ne [IntPtr]::Zero -and $$dv -eq [IntPtr]::Zero); } if ($$dv -ne [IntPtr]::Zero) { $$lv = [W.U]::FindWindowEx($$dv, [IntPtr]::Zero, ''SysListView32'', $$null); if ($$lv -ne [IntPtr]::Zero) { [W.U]::ShowWindow($$lv, 5) | Out-Null; } else { [W.U]::ShowWindow($$dv, 5) | Out-Null; } } } Remove-Item $$p -Force -ErrorAction SilentlyContinue } } catch {}"'
  Pop $0
  Pop $1
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "GrindBoardWallpaper"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
!macroend
