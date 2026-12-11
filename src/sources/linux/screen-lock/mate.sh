# MATE: mate-session goes idle after org.mate.session idle-delay, then
# mate-screensaver locks after its lock-delay.
# Collects raw output only; parsing and the lock time are in
# lib/screenLock/linux.js. Every step uses tryExec: a failing read must leave
# the others intact, and `exec` failing makes kmd return `true` instead of
# the data. `save` passes its value on and tryExec runs its input as the
# command, so each read ends with `remove buffer`.

tryExec gsettings list-recursively org.mate.session
save screen.session
remove buffer

tryExec gsettings list-recursively org.mate.screensaver
save screen.screensaver
remove buffer

tryExec gsettings list-recursively org.mate.lockdown
save screen.lockdown
