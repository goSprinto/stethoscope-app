# Collects the raw output of the screen lock settings besides the user's
# screen saver (screensaver.sh); parsing and the lock time are in
# lib/screenLock/windows.js. reg and powercfg are native and start fast, unlike
# PowerShell. A missing key makes reg exit 1, which tryExec turns into ''.
#
# `save` passes its value on and tryExec runs its input as the command, so
# each read ends with `remove buffer` to hand the next tryExec nothing.

# machine inactivity limit (CIS, Intune, GPO "Interactive logon: Machine
# inactivity limit")
tryExec reg query 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System' /v InactivityTimeoutSecs
save lock.inactivity
remove buffer

# screen saver Group Policy, which overrides the user's screen saver
tryExec reg query 'HKCU\\Software\\Policies\\Microsoft\\Windows\\Control Panel\\Desktop'
save lock.desktopPolicy
remove buffer

# power Group Policy, which overrides the power plan
tryExec reg query 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Power\\PowerSettings' /s
save lock.powerPolicy
remove buffer

tryExec powercfg /query SCHEME_CURRENT SUB_VIDEO VIDEOIDLE
save lock.videoIdle
remove buffer

tryExec powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE
save lock.standbyIdle
remove buffer

# "Require sign-in when the PC wakes up". A hidden setting: /query leaves it
# out, /qh includes hidden settings.
tryExec powercfg /qh SCHEME_CURRENT SUB_NONE CONSOLELOCK
save lock.consoleLock
remove buffer

tryExec powercfg /a
save lock.sleepStates
remove buffer

# the whole key, which always exists, so that a missing DelayLockInterval
# ("If you've been away, when should Windows require you to sign in again?")
# can be told apart from a read that failed
tryExec reg query 'HKCU\\Control Panel\\Desktop'
save lock.userDesktop
remove buffer

# ACPI control-method battery: present on laptops only
tryExec reg query 'HKLM\\SYSTEM\\CurrentControlSet\\Enum\\ACPI\\PNP0C0A'
save lock.battery
