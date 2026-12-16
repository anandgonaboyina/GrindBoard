Var GbFloatingCheckbox
Var GbScrollHelperCheckbox
Var GbTempHelperExe

!macro NSIS_HOOK_POSTINSTALL
  ; Keep Scroll Helper NOT installed by default unless user explicitly opts in
  ${If} ${FileExists} "$INSTDIR\resources\GrindBoard-ScrollHelper.exe"
    InitPluginsDir
    StrCpy $GbTempHelperExe "$PLUGINSDIR\GrindBoard-ScrollHelper.exe"
    Rename "$INSTDIR\resources\GrindBoard-ScrollHelper.exe" "$GbTempHelperExe"
  ${Else}
    StrCpy $GbTempHelperExe ""
  ${EndIf}

  ; Enable Floating Widgets (Top Pill & Companion) by default if no saved choice exists yet
  CreateDirectory "$LOCALAPPDATA\GrindBoardWallpaper"
  ${IfNot} ${FileExists} "$LOCALAPPDATA\GrindBoardWallpaper\overlay_widgets.json"
    FileOpen $0 "$LOCALAPPDATA\GrindBoardWallpaper\overlay_widgets.json" w
    FileWrite $0 '{"topPill":true,"companion":true,"quickToggles":false}'
    FileClose $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREFINISHPAGE
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW GrindBoardFinishShow
!macroend

Function GrindBoardWriteFloatingConfig
  Pop $0
  CreateDirectory "$LOCALAPPDATA\GrindBoardWallpaper"
  FileOpen $1 "$LOCALAPPDATA\GrindBoardWallpaper\overlay_widgets.json" w
  ${If} $0 == "1"
    FileWrite $1 '{"topPill":true,"companion":true,"quickToggles":false}'
  ${Else}
    FileWrite $1 '{"topPill":false,"companion":false,"quickToggles":false}'
  ${EndIf}
  FileClose $1
FunctionEnd

Function GrindBoardOnFloatingToggle
  ${NSD_GetState} $GbFloatingCheckbox $0
  ${If} $0 == ${BST_CHECKED}
    Push "1"
  ${Else}
    Push "0"
  ${EndIf}
  Call GrindBoardWriteFloatingConfig
FunctionEnd

Function GrindBoardOnScrollToggle
  ${NSD_GetState} $GbScrollHelperCheckbox $0
  ${If} $0 == ${BST_CHECKED}
    ${If} $GbTempHelperExe != ""
    ${AndIf} ${FileExists} "$GbTempHelperExe"
      CreateDirectory "$INSTDIR\resources"
      CopyFiles /SILENT "$GbTempHelperExe" "$INSTDIR\resources\GrindBoard-ScrollHelper.exe"
    ${EndIf}
  ${Else}
    Delete "$INSTDIR\resources\GrindBoard-ScrollHelper.exe"
  ${EndIf}
FunctionEnd

Function GrindBoardFinishShow
  ; Floating Widgets toggle — Checked by default
  ${NSD_CreateCheckbox} 120u 154u 195u 12u "Enable Floating Widgets (Focus Pill & Companion)"
  Pop $GbFloatingCheckbox
  SetCtlColors $GbFloatingCheckbox "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"
  System::Call 'UXTHEME::SetWindowTheme(p$GbFloatingCheckbox,w" ",w" ")'
  SendMessage $GbFloatingCheckbox ${BM_SETCHECK} ${BST_CHECKED} 0
  Push "1"
  Call GrindBoardWriteFloatingConfig
  ${NSD_OnClick} $GbFloatingCheckbox GrindBoardOnFloatingToggle

  ; Legacy Scroll Helper toggle — Unchecked by default (native wheel scroll works out of the box)
  ${NSD_CreateCheckbox} 120u 170u 195u 12u "Install Legacy Scroll Helper (optional)"
  Pop $GbScrollHelperCheckbox
  SetCtlColors $GbScrollHelperCheckbox "${MUI_TEXTCOLOR}" "${MUI_BGCOLOR}"
  System::Call 'UXTHEME::SetWindowTheme(p$GbScrollHelperCheckbox,w" ",w" ")'
  SendMessage $GbScrollHelperCheckbox ${BM_SETCHECK} ${BST_UNCHECKED} 0
  ${NSD_OnClick} $GbScrollHelperCheckbox GrindBoardOnScrollToggle
FunctionEnd
