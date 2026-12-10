# COSMIC: cosmic-idle turns the screen off after screen_off_time and locks
# right after. cosmic-config reads the user's file, else the first system
# default along the XDG data dirs, else its built-in default; "absent" marks
# a file that isn't there, so a failed read can't pass as the default.
# The dirs are joined first: the shell splits only expanded text on IFS, so
# a literal : between two expansions would glue them into one path.
# cosmic-idle is what locks, so its process is read first.
# Collects raw output only; parsing and the lock time are in
# lib/screenLock/linux.js. Every step uses tryExec, and each read ends with
# `remove buffer` because tryExec runs its input as the command.

tryExec sh -c 'pgrep -a -u \"$(id -u)\" -f \"^([^ ]*/)?cosmic-idle( |$)\"'
save screen.idle
remove buffer

tryExec sh -c 'f=\"${XDG_CONFIG_HOME:-$HOME/.config}/cosmic/com.system76.CosmicIdle/v1/screen_off_time\"; if [ -e \"$f\" ]; then cat \"$f\"; else echo absent; fi'
save screen.user
remove buffer

tryExec sh -c 'dirs=\"${XDG_DATA_HOME:-$HOME/.local/share}:${XDG_DATA_DIRS:-/usr/local/share:/usr/share}\"; IFS=:; for d in $dirs; do f=\"$d/cosmic/com.system76.CosmicIdle/v1/screen_off_time\"; if [ -e \"$f\" ]; then cat \"$f\"; exit; fi; done; echo absent'
save screen.system
