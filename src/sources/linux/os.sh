#!/usr/bin/env kmd
# /etc/os-release is on every systemd distro and is the main source; the
# commands below only add detail, so each is read with tryExec and a missing
# one (lsb_release on Fedora/Arch, debian_version off Debian) leaves its field
# empty instead of failing the scan
tryExec cat /etc/os-release
save output
extract NAME="(.*)"\n
save system.platform

load output
extract \nID="*(.*)"*\n
save system.distroId

load output
extract \nID_LIKE="*(.*)"*\n
save system.distroIdLike

load output
extract \nVERSION="([^\s]+)
save system.version
remove output

tryExec uname -r
save output
save system.build
remove output

# only Manjaro needs this (its os-release has no VERSION)
tryExec lsb_release -a
save output
extract \nRelease:\s*([\d\.]+)[^\n]*\n
save system.lsb_version
remove output

tryExec cat /etc/debian_version
save output
save system.debian_version
remove output
