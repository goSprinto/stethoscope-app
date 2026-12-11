#!/usr/bin/env kmd
tryExec lsblk -f
trim
contains crypt
save disks.encryption
