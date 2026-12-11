#!/usr/bin/env kmd
tryExec cat /etc/machine-id
save output
trim
save systemUUID
remove output

tryExec cat /etc/os-release
save output
save osRelease
remove output

tryExec uname -r
save output
save systemBuild
remove output

tryExec lsblk -f
save output
trim
save disks
remove output

tryExec gsettings list-recursively org.gnome.desktop.session
save output
trim
save desktopSession
remove output

tryExec gsettings list-recursively org.gnome.desktop.screensaver
save output
trim
save desktopScreensaver
remove output

tryExec ps axh -o comm 
save output
trim
save processes
remove output
