#!/usr/bin/env kmd
tryExec system_profiler SPHardwareDataType
save line
save hardware
remove line

tryExec /usr/bin/fdesetup status
save output
save fdesetupOutput
remove output

tryExec sw_vers
save output
save os
remove output

pathResolve /mac-screenlock-check/screenlock-check
save path
template '{path}'
tryExec
save output
save screenlock
remove path
remove output

tryExec defaults -currentHost read com.apple.screensaver
save output
save screensaver
remove output

tryExec ps axc -o comm=
trim
save output
save processes
remove output
