# XFCE: whichever locker runs in this session. xfce4-screensaver (Xubuntu,
# Kali) keeps its settings in xfconf; light-locker (Debian's XFCE task) locks
# when the X screen saver starts, whose live timeout `xset q` shows.
# Collects raw output only; parsing and the lock time are in
# lib/screenLock/linux.js. Every step uses tryExec, and each read ends with
# `remove buffer` because tryExec runs its input as the command.

# this user's lockers, matched on the executable: the process name of
# xfce4-screensaver is cut to 15 characters, so -x can't match it
tryExec sh -c 'pgrep -a -u \"$(id -u)\" -f \"^([^ ]*/)?(xfce4-screensaver|light-locker)( |$)\"'
save screen.lockers
remove buffer

# a channel with every value at its default prints no lines and exits 0; the
# exit code tells that apart from a failed read
tryExec sh -c 'xfconf-query -c xfce4-screensaver -lv 2>&1; echo \"exit=$?\"'
save screen.xfconf
remove buffer

tryExec gsettings list-recursively apps.light-locker
save screen.lightLocker
remove buffer

tryExec xset q
save screen.xset
