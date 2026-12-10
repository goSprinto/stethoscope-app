#/usr/bin/env kmd
# Name               : LAPTOP-345F8N6C\Jaya Jha
# ScreenSaverActive  : True
# ScreenSaverSecure  : True
# ScreenSaverTimeout : 1200
# ScreenSaverExecutable : C:\Windows\system32\scrnsave.scr

tryExec powershell -NoProfile -NonInteractive 'Get-CimInstance win32_desktop | where name -eq (whoami) | Format-List Name,ScreenSaverActive,ScreenSaverSecure,ScreenSaverTimeout,ScreenSaverExecutable'
trim
save output

extract ScreenSaverActive\s+:\s+(.*)
save screensaverEnabled

load output
extract ScreenSaverSecure\s+:\s+(.*)
save screenlockEnabled

load output
extract ScreenSaverTimeout\s+:\s+([0-9]*)
defaultTo -1
save screenlockDelay

# blank when the user picked "(None)": no screen saver runs then, even with
# ScreenSaverActive and ScreenSaverSecure still True
load output
extract ScreenSaverExecutable\s+:[ \t]*(\S.*)
save screensaverExecutable

remove output