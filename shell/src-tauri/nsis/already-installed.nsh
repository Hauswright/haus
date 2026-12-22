; Haus is already on this PC: upgrade, reinstall or uninstall, each with one sentence on what to expect (owner,
; 2026-12-22). Tauri's own page asked whether to "uninstall before installing" and did not say what happens to the room.
;
; The sentences have to stay literally true:
;   - neither this installer nor the uninstaller ever opens, changes or deletes %APPDATA%\Haus (room, keys, settings)
;   - the uninstaller is run with /P (this page was the question) and never with /DELETEAPPDATA
;   - before a reinstall it gets /UPDATE as well, so shortcuts and a pinned icon stay
; tools/installer-check.ps1 does all of this over a real room on Windows.

!define HAUS_HELPER "Haus's helper for AI apps (haus-mcp.exe)"

Var HausOld        ; the installed version as words: "v0.4.2", or "an unknown version"
Var HausChoice     ; what is picked: upgrade, reinstall, uninstall or keep. Empty when Haus is not installed.
Var HausChoice1    ; what each of the three buttons stands for; the third is empty when there are two
Var HausChoice2
Var HausChoice3
Var HausRadio1
Var HausRadio2
Var HausRadio3
Var HausCommand
Var HausExit

!macro HausOption nr y kind title text
  !if ${nr} == 1
    ${NSD_CreateFirstRadioButton} 0 ${y}u 100% 10u "${title}"
  !else
    ${NSD_CreateAdditionalRadioButton} 0 ${y}u 100% 10u "${title}"
  !endif
  Pop $HausRadio${nr}
  StrCpy $HausChoice${nr} "${kind}"
  ${NSD_OnClick} $HausRadio${nr} HausPick
  !define /redef /math HAUS_Y ${y} + 11
  ${NSD_CreateLabel} 12u ${HAUS_Y}u -12u 18u "${text}"
  Pop $0
!macroend
!define HausOption "!insertmacro HausOption"

Function HausInstalledPage
  StrCpy $HausChoice ""
  ReadRegStr $0 SHCTX "${UNINSTKEY}" "UninstallString"
  ${If} $0 == ""
    Abort ; not installed: no page
  ${EndIf}
  ReadRegStr $ExistingVersion SHCTX "${UNINSTKEY}" "DisplayVersion"
  ${If} $ExistingVersion == ""
    StrCpy $HausOld "an unknown version"
    StrCpy $VersionCompareResult 1
  ${Else}
    StrCpy $HausOld "v$ExistingVersion"
    nsis_tauri_utils::SemverCompare "${VERSION}" $ExistingVersion
    Pop $VersionCompareResult
  ${EndIf}
  ${If} $PassiveMode = 1
  ${OrIf} $UpdateMode = 1
    StrCpy $HausChoice "upgrade"
    Abort ; nobody to ask: go on and replace the program
  ${EndIf}

  !insertmacro MUI_HEADER_TEXT "Haus is already installed" "Choose what to do. Nothing changes until you press the button below."
  nsDialogs::Create 1018
  Pop $0
  ${NSD_CreateLabel} 0 0 100% 10u "On this PC: Haus $HausOld. In this installer: Haus v${VERSION}."
  Pop $0

  StrCpy $HausChoice3 ""
  ${If} $VersionCompareResult = 0
    ${HausOption} 1 24 "reinstall" "Reinstall v${VERSION}" "Removes the program and installs it again. Try this if Haus does not start. Your room, keys and settings stay as they are."
    ${HausOption} 2 60 "uninstall" "Uninstall" "Removes the program from this PC. Your room, keys and settings stay in $APPDATA\Haus until you delete that folder."
  ${ElseIf} $VersionCompareResult = -1
    ${HausOption} 1 24 "keep" "Keep $HausOld, which is newer (recommended)" "Closes this installer. Nothing changes."
    ${HausOption} 2 60 "reinstall" "Go back to v${VERSION}" "Removes $HausOld, then installs v${VERSION}. An older Haus may lose what only a newer one can save: copy the folder $APPDATA\Haus first."
    ${HausOption} 3 96 "uninstall" "Uninstall $HausOld" "Removes the program from this PC. Your room, keys and settings stay in $APPDATA\Haus until you delete that folder."
  ${Else}
    ${HausOption} 1 24 "upgrade" "Upgrade to v${VERSION} (recommended)" "Replaces the program with the new version. Your room, keys and settings stay as they are."
    ${HausOption} 2 60 "reinstall" "Reinstall" "Removes $HausOld first, then installs v${VERSION}. Try this if Haus does not start. Your room, keys and settings stay as they are."
    ${HausOption} 3 96 "uninstall" "Uninstall" "Removes $HausOld and installs nothing. Your room, keys and settings stay in $APPDATA\Haus until you delete that folder."
  ${EndIf}
  ${NSD_Check} $HausRadio1
  ${NSD_SetFocus} $HausRadio1
  Call HausReadChoice
  nsDialogs::Show
FunctionEnd

Function HausPick
  Pop $0
  Call HausReadChoice
FunctionEnd

; Keeps the choice, and says it on the button that starts it.
Function HausReadChoice
  StrCpy $HausChoice $HausChoice1
  ${NSD_GetState} $HausRadio2 $0
  ${IfThen} $0 = ${BST_CHECKED} ${|} StrCpy $HausChoice $HausChoice2 ${|}
  ${If} $HausChoice3 != ""
    ${NSD_GetState} $HausRadio3 $0
    ${IfThen} $0 = ${BST_CHECKED} ${|} StrCpy $HausChoice $HausChoice3 ${|}
  ${EndIf}
  ${If} $HausChoice == "upgrade"
    StrCpy $0 "Upgrade"
  ${ElseIf} $HausChoice == "reinstall"
    StrCpy $0 "Reinstall"
  ${ElseIf} $HausChoice == "uninstall"
    StrCpy $0 "Uninstall"
  ${Else}
    StrCpy $0 "Close"
  ${EndIf}
  SendMessage $mui.Button.Next ${WM_SETTEXT} 0 "STR:$0"
FunctionEnd

Function HausInstalledLeave
  ${If} $HausChoice == "keep"
    Quit
  ${EndIf}
  Call GetPreviousInstallLocation
  ; Ask before closing anything that runs. Cancel comes back to this page.
  !insertmacro CheckIfAppIsRunning "$PreviousInstallDir\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
  !insertmacro CheckIfAppIsRunning "$PreviousInstallDir\service\Haus.exe" "${PRODUCTNAME}"
  !insertmacro CheckIfAppIsRunning "$PreviousInstallDir\service\haus-mcp.exe" "${HAUS_HELPER}"
  ${If} $HausChoice == "upgrade"
    Return
  ${EndIf}

  ReadRegStr $HausCommand SHCTX "${UNINSTKEY}" "UninstallString"
  StrCpy $HausCommand "$HausCommand /P"
  ${IfThen} $HausChoice == "reinstall" ${|} StrCpy $HausCommand "$HausCommand /UPDATE" ${|}
  HideWindow
  ClearErrors
  ExecWait '$HausCommand _?=$PreviousInstallDir' $HausExit ; _?= makes it run in place, so this waits for it
  ${IfThen} ${Errors} ${|} StrCpy $HausExit 2 ${|}
  ShowWindow $HWNDPARENT ${SW_SHOW}
  BringToFront
  ${If} $HausExit <> 0
  ${OrIf} ${FileExists} "$PreviousInstallDir\${MAINBINARYNAME}.exe"
  ${OrIf} ${FileExists} "$PreviousInstallDir\service\Haus.exe"
    MessageBox MB_ICONEXCLAMATION "Haus could not be removed completely. Quit Haus and the AI apps that use it, then try again. Your room, keys and settings were not touched."
    Abort
  ${EndIf}
  ; Run in place, the uninstaller can't delete itself.
  Delete "$PreviousInstallDir\uninstall.exe"
  RMDir "$PreviousInstallDir"
  ${If} $HausChoice == "uninstall"
    MessageBox MB_ICONINFORMATION "Haus is uninstalled.$\n$\nYour room, keys and settings are still in $APPDATA\Haus. If you install Haus again, it uses them. To delete them too, delete that folder yourself.$\n$\nAI apps you connected to Haus still list it in their own settings."
    Quit
  ${EndIf}
FunctionEnd

; Haus stays where it is: the page that asks for a folder is only for a first install.
Function HausSkipDirectory
  ${If} $PassiveMode = 1
  ${OrIf} $HausChoice != ""
    Abort
  ${EndIf}
FunctionEnd
