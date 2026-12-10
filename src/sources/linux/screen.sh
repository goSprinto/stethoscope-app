#!/usr/bin/env kmd
# Collects the raw output of the GNOME screen lock settings; the desktop check,
# parsing and the lock time are in lib/screenLock/linux.js. Every step uses
# tryExec: a missing gsettings or schema must leave the other reads intact,
# and `exec` failing makes kmd return `true` instead of the data.
#
# `save` passes its value on and tryExec runs its input as the command, so
# each read ends with `remove buffer` to hand the next tryExec nothing.

tryExec gsettings list-recursively org.gnome.desktop.session
save screen.session
remove buffer

tryExec gsettings list-recursively org.gnome.desktop.screensaver
save screen.screensaver
remove buffer

tryExec gsettings list-recursively org.gnome.desktop.lockdown
save screen.lockdown
remove buffer

# the session's desktop, from logind: only used when the agent's own
# environment has none of the XDG desktop variables
tryExec loginctl show-session auto --property=Desktop --value
save screen.loginctlDesktop
