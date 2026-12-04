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

# prints to STDERR only
tryExec sh -c 'sysadminctl -screenLock status 2>&1'
save screen.sysadminctl
remove buffer

# Screen saver preferences as macOS applies them: CFPreferences resolves every
# layer (configuration profile, user, ByHost) and says whether a profile forces
# the value, which reading the plists ourselves would have to re-implement.
tryExec osascript -l JavaScript -e 'ObjC.import(\"Foundation\");var d=$(\"com.apple.screensaver\"),o={};[\"idleTime\",\"askForPassword\",\"askForPasswordDelay\"].forEach(function(k){var v=ObjC.castRefToObject($.CFPreferencesCopyAppValue($(k),d));o[k]={value:v.isNil()?null:ObjC.deepUnwrap(v),forced:$.CFPreferencesAppValueIsForced($(k),d)}});JSON.stringify(o)'
save screen.prefs
remove buffer

tryExec pmset -g
save screen.pmset
remove buffer

# display sleep for every power source: the active one alone can change
# between scans on a laptop
tryExec pmset -g custom
save screen.pmsetCustom
