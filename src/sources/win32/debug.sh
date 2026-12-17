#/usr/bin/env kmd
tryExec powershell -NoProfile -NonInteractive 'Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct'
save output
trim
save debug.avProducts
remove output

pathResolve \\bitlocker-status\\bitlocker-status.exe
shellQuote
tryExec
save output
save debug.bitlocker
remove output

tryExec powershell -NoProfile -NonInteractive 'Get-CimInstance win32_operatingsystem | select Caption,Version | Format-List'
save output
trim
save debug.os
remove output

tryExec powershell -NoProfile -NonInteractive 'Get-CimInstance win32_desktop | where name -eq (whoami) | Format-List'
save output
trim
save debug.screensaver
remove output

pathResolve \\verastatus\\VeraStatus.exe
shellQuote
tryExec
save output
save debug.verastatus
remove output
