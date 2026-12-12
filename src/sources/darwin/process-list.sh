#!/usr/bin/env kmd
tryExec ps axc -o comm=
trim
lines
  save appName
noEmpty
save processList
