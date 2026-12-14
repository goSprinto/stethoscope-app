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
# values may be quoted (ID="rhel"); the quote is not part of the value
extract \nID="*([^"\n]*)"*\n
save system.distroId

load output
extract \nID_LIKE="*([^"\n]*)"*\n
save system.distroIdLike

load output
extract \nVERSION="([^\s"]+)
save system.version

# Sprinto looks up the release by codename: a derivative such as Linux Mint
# names the Ubuntu (UBUNTU_CODENAME) or Debian (DEBIAN_CODENAME) release it is
# built on, and Debian itself names its own (VERSION_CODENAME)
load output
extract \nUBUNTU_CODENAME="*([^"\n]*)"*\n
save system.ubuntuCodename

load output
extract \nDEBIAN_CODENAME="*([^"\n]*)"*\n
save system.debianCodename

load output
extract \nVERSION_CODENAME="*([^"\n]*)"*\n
save system.versionCodename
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
# the file ends in a newline, which made the version "12.15\n.0"
trim
save output
save system.debian_version
remove output
