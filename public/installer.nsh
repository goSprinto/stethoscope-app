!macro customInstall
  DetailPrint "Register Stethoscope URI Handler"
  DeleteRegKey HKCR "stethoscope"
  WriteRegStr HKCR "stethoscope" "" "URL:stethoscope"
  WriteRegStr HKCR "stethoscope" "URL Protocol" ""
  WriteRegStr HKCR "stethoscope\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  WriteRegStr HKCR "stethoscope\shell" "" ""
  WriteRegStr HKCR "stethoscope\shell\Open" "" ""
  WriteRegStr HKCR "stethoscope\shell\Open\command" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME} %1"
!macroend

# electron-builder 24 starts its "is the app running" commands from
# %SYSTEMROOT%\..., which nsExec doesn't expand, so they never ran. Installing
# over an open app, or over its crash message, then stopped with "Failed to
# uninstall old application files". These are the same commands from $SYSDIR.
!include "getProcessInfo.nsh"
Var pid
!macro findRunningApp
  nsExec::Exec `"$SYSDIR\cmd.exe" /c tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO csv | "$SYSDIR\find.exe" "${APP_EXECUTABLE_FILENAME}"`
  Pop $R0
!macroend
!macro customCheckAppRunning
  ${GetProcessInfo} 0 $pid $1 $2 $3 $4
  ${if} $3 != "${APP_EXECUTABLE_FILENAME}"
    ${if} ${isUpdated}
      # the app is closing itself
      Sleep 1300
    ${endIf}
    !insertmacro findRunningApp
    ${if} $R0 == 0
      ${ifNot} ${isUpdated}
        MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK closeApp
        Quit
      ${endIf}
      closeApp:
      nsExec::Exec `"$SYSDIR\cmd.exe" /c taskkill /f /im "${APP_EXECUTABLE_FILENAME}" /fi "PID ne $pid" /fi "USERNAME eq %USERNAME%"`
      Pop $R0
      Sleep 1000
      !insertmacro findRunningApp
      ${if} $R0 == 0
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY closeApp
        Quit
      ${endIf}
    ${endIf}
  ${endIf}
!macroend

# With no earlier install, electron-builder 24 asks Windows for the user's
# programs folder and reads past the end of the answer, which sometimes crashes
# the installer. It skips that when an install folder is already recorded.
!macro preInit
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${if} $0 == ""
    WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LOCALAPPDATA\Programs\${APP_FILENAME}"
  ${endIf}
!macroend
