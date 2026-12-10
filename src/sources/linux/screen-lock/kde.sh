# KDE Plasma: kscreenlocker's [Daemon] settings in kscreenlockerrc, read with
# kreadconfig so that system-wide (/etc/xdg) and locked-down values count.
# Plasma 6 ships kreadconfig6, Plasma 5 kreadconfig5. A key set nowhere
# prints "unset": kscreenlocker then uses its built-in default. A missing tool
# prints nothing, so it can't be mistaken for defaults.
# Collects raw output only; parsing and the lock time are in
# lib/screenLock/linux.js. Every step uses tryExec, and each read ends with
# `remove buffer` because tryExec runs its input as the command.

tryExec sh -c 'for k in Autolock Timeout Lock LockGrace RequirePassword; do printf \"%s=%s\\n\" \"$k\" \"$(kreadconfig6 --file kscreenlockerrc --group Daemon --key \"$k\" --default unset)\"; done'
save screen.kreadconfig6
remove buffer

tryExec sh -c 'for k in Autolock Timeout Lock LockGrace RequirePassword; do printf \"%s=%s\\n\" \"$k\" \"$(kreadconfig5 --file kscreenlockerrc --group Daemon --key \"$k\" --default unset)\"; done'
save screen.kreadconfig5
