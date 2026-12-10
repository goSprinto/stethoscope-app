# Collects the raw output of every screen lock setting; parsing and the lock
# time are in lib/screenLock/mac.js. Every step uses tryExec: a failing read
# must leave the others intact, and `exec` failing makes kmd return `true`
# instead of the data.
#
# `save` passes its value on and tryExec runs its input as the command, so
# each read ends with `remove buffer` to hand the next tryExec nothing.

pathResolve /mac-screenlock-check/screenlock-check
save path
template '{path}'
tryExec
save screen.helper
remove path

# prints to STDERR only. macOS has no `timeout`: perl's alarm survives both
# execs and kills sysadminctl after 5 s, and stdin is closed, so a hang or a
# prompt can't hold up the whole scan.
tryExec /usr/bin/perl -e 'alarm 5; exec @ARGV' sh -c 'exec sysadminctl -screenLock status 2>&1 </dev/null'
save screen.sysadminctl
remove buffer

# Screen saver preferences: a value a configuration profile forces, read with
# CFPreferences so every profile layer counts; otherwise the per-Mac (ByHost)
# value System Settings writes. Other user layers, e.g. `defaults write -g`,
# are left out because the screen saver may not honour them.
tryExec osascript -l JavaScript -e 'ObjC.import(\"Foundation\");var d=$(\"com.apple.screensaver\"),o={};[\"idleTime\",\"askForPassword\",\"askForPasswordDelay\"].forEach(function(k){var f=$.CFPreferencesAppValueIsForced($(k),d),v=ObjC.castRefToObject(f?$.CFPreferencesCopyAppValue($(k),d):$.CFPreferencesCopyValue($(k),d,$.kCFPreferencesCurrentUser,$.kCFPreferencesCurrentHost));o[k]={value:v.isNil()?null:ObjC.deepUnwrap(v),forced:f}});JSON.stringify(o)'
save screen.prefs
remove buffer

tryExec pmset -g
save screen.pmset
remove buffer

# display sleep for every power source: the active one alone can change
# between scans on a laptop
tryExec pmset -g custom
save screen.pmsetCustom
