#!/usr/bin/env kmd
tryExec ps axh -o comm 
trim
lines
  save appName
noEmpty
save processList
