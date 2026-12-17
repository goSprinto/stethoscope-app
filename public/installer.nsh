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

# electron-builder 26 looks for the running app with a PowerShell command that
# fails for an install path with an apostrophe, and misses an app that is a
# single process, such as 4.0.8 showing its crash message. The install then
# stops because the old files are in use. This uses its other check instead:
# tasklist, by file name.
!include "getProcessInfo.nsh"
Var pid
!macro customCheckAppRunning
  Var /GLOBAL IsPowerShellAvailable
  StrCpy $IsPowerShellAvailable 1
  !insertmacro _CHECK_APP_RUNNING
!macroend
