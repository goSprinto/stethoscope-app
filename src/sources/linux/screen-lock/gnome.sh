# GNOME and desktops built on it (Budgie): org.gnome.desktop.* keys.
# Collects raw output only; parsing and the lock time are in
# lib/screenLock/linux.js. Every step uses tryExec: a failing read must leave
# the others intact, and `exec` failing makes kmd return `true` instead of
# the data. `save` passes its value on and tryExec runs its input as the
# command, so each read ends with `remove buffer`.

tryExec gsettings list-recursively org.gnome.desktop.session
save screen.session
remove buffer

tryExec gsettings list-recursively org.gnome.desktop.screensaver
save screen.screensaver
remove buffer

tryExec gsettings list-recursively org.gnome.desktop.lockdown
save screen.lockdown
