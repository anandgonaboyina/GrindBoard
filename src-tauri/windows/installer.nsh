; Branded 3-screen NSIS wizard hooks & custom controls for GrindBoard Wallpaper
; Built for @anandgonaboyina (https://github.com/anandgonaboyina)

Var GbDidFadeIn
Var GbWelcomeSubLink
Var GbWelcomeNote
Var GbWelcomeSectionLbl
Var GbWelcomePathLbl
Var GbWelcomeFontBold
Var GbWelcomeFontSmall

Var GbChkAutoStart
Var GbChkWallpaper
Var GbChkOverlay
Var GbChkIdleQuote

Var GbOptAutoStart
Var GbOptWallpaper
Var GbOptOverlay
Var GbOptIdleQuote

Var GbJsonAuto
Var GbJsonWall
Var GbJsonOverlay
Var GbJsonIdle

!macro NSIS_HOOK_ONINIT
  ; Default checkbox states if running silently or before Welcome page renders
  StrCpy $GbOptAutoStart "1"
  StrCpy $GbOptWallpaper "1"
  StrCpy $GbOptOverlay "1"
  StrCpy $GbOptIdleQuote "0"
  StrCpy $GbDidFadeIn "0"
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

Function GrindBoardWelcomeShow
  ; Ensure crisp modern Segoe UI fonts for custom controls
  CreateFont $GbWelcomeFontBold "Segoe UI" 8.5 600
  CreateFont $GbWelcomeFontSmall "Segoe UI" 8 400

  ; Hide default MUI welcome body text so our custom controls lay out cleanly
  ShowWindow $mui.WelcomePage.Text ${SW_HIDE}

  ; Attribution subtitle / clickable GitHub link right beneath MUI_WELCOMEPAGE_TITLE
  ${NSD_CreateLink} 120u 34u 196u 12u "Built by @anandgonaboyina (github.com/anandgonaboyina)"
  Pop $GbWelcomeSubLink
  SetCtlColors $GbWelcomeSubLink "0284C7" "${MUI_BGCOLOR}"
  SendMessage $GbWelcomeSubLink ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${NSD_OnClick} $GbWelcomeSubLink GbOpenGithubProfile

  ; Concise 2-line Quick-Start note
  ${NSD_CreateLabel} 120u 49u 196u 28u "Runs quietly in your Windows System Tray (bottom-right taskbar) so your wallpaper and floating overlays stay ready without cluttering your taskbar."
  Pop $GbWelcomeNote
  SetCtlColors $GbWelcomeNote "334155" "${MUI_BGCOLOR}"
  SendMessage $GbWelcomeNote ${WM_SETFONT} $GbWelcomeFontSmall 0

  ; Section label
  ${NSD_CreateLabel} 120u 81u 196u 11u "Quick setup preferences:"
  Pop $GbWelcomeSectionLbl
  SetCtlColors $GbWelcomeSectionLbl "0F172A" "${MUI_BGCOLOR}"
  SendMessage $GbWelcomeSectionLbl ${WM_SETFONT} $GbWelcomeFontBold 0

  ; 1. [x] Start GrindBoard automatically with Windows
  ${NSD_CreateCheckbox} 120u 95u 198u 13u "Start GrindBoard automatically with Windows"
  Pop $GbChkAutoStart
  SetCtlColors $GbChkAutoStart "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"
  System::Call 'UXTHEME::SetWindowTheme(p$GbChkAutoStart,w" ",w" ")'
  SendMessage $GbChkAutoStart ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${If} $GbOptAutoStart == "1"
    SendMessage $GbChkAutoStart ${BM_SETCHECK} ${BST_CHECKED} 0
  ${Else}
    SendMessage $GbChkAutoStart ${BM_SETCHECK} ${BST_UNCHECKED} 0
  ${EndIf}

  ; 2. [x] Enable Live Wallpaper Mode
  ${NSD_CreateCheckbox} 120u 111u 198u 13u "Enable Live Wallpaper Mode"
  Pop $GbChkWallpaper
  SetCtlColors $GbChkWallpaper "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"
  System::Call 'UXTHEME::SetWindowTheme(p$GbChkWallpaper,w" ",w" ")'
  SendMessage $GbChkWallpaper ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${If} $GbOptWallpaper == "1"
    SendMessage $GbChkWallpaper ${BM_SETCHECK} ${BST_CHECKED} 0
  ${Else}
    SendMessage $GbChkWallpaper ${BM_SETCHECK} ${BST_UNCHECKED} 0
  ${EndIf}

  ; 3. [x] Enable Floating Overlay Widgets (Top Pill & Companion)
  ${NSD_CreateCheckbox} 120u 127u 198u 13u "Enable Floating Overlay Widgets (Top Pill && Companion)"
  Pop $GbChkOverlay
  SetCtlColors $GbChkOverlay "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"
  System::Call 'UXTHEME::SetWindowTheme(p$GbChkOverlay,w" ",w" ")'
  SendMessage $GbChkOverlay ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${If} $GbOptOverlay == "1"
    SendMessage $GbChkOverlay ${BM_SETCHECK} ${BST_CHECKED} 0
  ${Else}
    SendMessage $GbChkOverlay ${BM_SETCHECK} ${BST_UNCHECKED} 0
  ${EndIf}

  ; 4. [ ] Enable Idle Time Span & Quote Overlay
  ${NSD_CreateCheckbox} 120u 143u 198u 13u "Enable Idle Time Span && Quote Overlay"
  Pop $GbChkIdleQuote
  SetCtlColors $GbChkIdleQuote "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"
  System::Call 'UXTHEME::SetWindowTheme(p$GbChkIdleQuote,w" ",w" ")'
  SendMessage $GbChkIdleQuote ${WM_SETFONT} $GbWelcomeFontSmall 0
  ${If} $GbOptIdleQuote == "1"
    SendMessage $GbChkIdleQuote ${BM_SETCHECK} ${BST_CHECKED} 0
  ${Else}
    SendMessage $GbChkIdleQuote ${BM_SETCHECK} ${BST_UNCHECKED} 0
  ${EndIf}

  ; Per-user install destination note
  ${NSD_CreateLabel} 120u 165u 196u 20u "Installs silently to AppData for the current user — no Admin prompt required."
  Pop $GbWelcomePathLbl
  SetCtlColors $GbWelcomePathLbl "64748B" "${MUI_BGCOLOR}"
  SendMessage $GbWelcomePathLbl ${WM_SETFONT} $GbWelcomeFontSmall 0

  ; Subtle ~160ms fade-in on initial dialog display (AW_BLEND | AW_ACTIVATE = 0x000A0000)
  ${If} $GbDidFadeIn != "1"
    StrCpy $GbDidFadeIn "1"
    ShowWindow $HWNDPARENT 0
    System::Call 'user32::AnimateWindow(p$HWNDPARENT, i160, i0x000A0000)'
    ShowWindow $HWNDPARENT 5
    System::Call 'user32::RedrawWindow(p$HWNDPARENT, i0, i0, i0x0185)'
  ${EndIf}
FunctionEnd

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
FunctionEnd

!macro NSIS_HOOK_POSTINSTALL
  ; 1. Configure HKCU Run registry key based on user's AutoStart choice
  ${If} $GbOptAutoStart == "1"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "GrindBoardWallpaper" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
  ${Else}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "GrindBoardWallpaper"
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

  CreateDirectory "$LOCALAPPDATA\GrindBoard Wallpaper"
  FileOpen $0 "$LOCALAPPDATA\GrindBoard Wallpaper\installer-prefs.json" w
  FileWrite $0 '{"autoStart":$GbJsonAuto,"wallpaperMode":$GbJsonWall,"overlayWidgets":$GbJsonOverlay,"idleQuoteOverlay":$GbJsonIdle,"applied":false}'
  FileClose $0

  ; Pre-seed runtime overlay_widgets.json so overlay configuration matches right away
  CreateDirectory "$LOCALAPPDATA\GrindBoardWallpaper"
  FileOpen $0 "$LOCALAPPDATA\GrindBoardWallpaper\overlay_widgets.json" w
  FileWrite $0 '{"topPill":$GbJsonOverlay,"companion":$GbJsonOverlay,"quickToggles":false}'
  FileClose $0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "GrindBoardWallpaper"
!macroend
