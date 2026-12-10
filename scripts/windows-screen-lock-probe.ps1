# Prints the raw output of every command the agent runs to work out the screen
# lock time on Windows, plus a few extra reads we need to check the logic.
# Read-only: it changes no setting. It writes one text file to %TEMP%.
#
# Run it as yourself in a normal (not "Run as administrator") PowerShell,
# because the agent runs unelevated too:
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-screen-lock-probe.ps1
#
# If scripts are blocked on the PC, paste this whole file into a PowerShell
# window instead. It sticks to plain cmdlets and arrays so that it also runs
# under Constrained Language Mode, as on WDAC/AppLocker-managed PCs.
#
# The "agent:" sections must stay in step with src/sources/win32/screen-lock.sh
# and the Win32_Desktop query in src/lib/win32Batch.js. The output still
# describes the PC's lock and power settings, so send it privately, not on the
# PR (the repository is public). User and computer names and the profile path
# are replaced, and the policy dumps keep only the values the check needs.

$ErrorActionPreference = 'Continue'
$script:out = @()

function Add($line) { $script:out += $line }

function Section($id, $label) {
  Add ''
  Add "##### $id #####"
  if ($label) { Add "# $label" }
}

# operators only: [regex] and most other .NET types are blocked under
# Constrained Language Mode, so the names are escaped by hand. The profile
# path goes first, since it contains the user name.
function Scrub([string]$text) {
  $names = @(@($env:USERPROFILE, '%USERPROFILE%'), @($env:COMPUTERNAME, '%COMPUTERNAME%'), @($env:USERDOMAIN, '%USERDOMAIN%'), @($env:USERNAME, '%USERNAME%'))
  foreach ($pair in $names) {
    if ($pair[0]) {
      $pattern = $pair[0] -replace '([\\.\[\](){}^$|?*+])', '\$1'
      $text = $text -ireplace $pattern, $pair[1]
    }
  }
  $text
}

# $keep: a pattern for the reg value names to print; key lines always stay
function Exec($exe, [string[]]$argList, $keep) {
  Add "`$ $exe $($argList -join ' ')"
  $text = & $exe @argList 2>&1 | Out-String
  Add "exit: $LASTEXITCODE"
  if ($keep) {
    $lines = @($text -split "`r?`n" | Where-Object { $_ -match '^HKEY_' -or $_ -match $keep })
    $text = $lines -join "`n"
  }
  Add (Scrub $text.TrimEnd())
}

function Run($id, $label, $exe, [string[]]$argList, $keep) {
  Section $id $label
  Exec $exe $argList $keep
}

function Cim($id, $label, $class, [string[]]$props) {
  Section $id $label
  try {
    $rows = @(Get-CimInstance $class -ErrorAction Stop)
    if ($rows.Count -eq 0) { Add '(no instances)' }
    foreach ($row in $rows) {
      Add ($row | Select-Object -Property $props | Format-List | Out-String).TrimEnd()
    }
  } catch {
    Add "error: $($_.Exception.Message)"
  }
}

# --- context -------------------------------------------------------------

Section 'context'
Add 'probe: 1'
Add "languageMode: $($ExecutionContext.SessionState.LanguageMode)"
Add "culture: $((Get-Culture).Name)  uiCulture: $((Get-UICulture).Name)"
Add "elevated: $([bool](whoami /groups 2>$null | Select-String 'S-1-16-12288'))"
Cim 'context.os' '' Win32_OperatingSystem @('Caption', 'Version', 'BuildNumber', 'OSArchitecture', 'OSLanguage', 'MUILanguages')
Cim 'context.computer' 'PCSystemType 1 = desktop, 2 = mobile' Win32_ComputerSystem @('Manufacturer', 'Model', 'PCSystemType', 'PartOfDomain')
Cim 'context.enclosure' 'ChassisTypes 8-14 and 30-32 are portable' Win32_SystemEnclosure @('ChassisTypes')
Cim 'context.battery' '' Win32_Battery @('Name', 'BatteryStatus', 'Availability')

# --- what the agent runs ---------------------------------------------------

Section 'agent:screensaver' 'win32Batch.js: the Win32_Desktop row of the current user'
try {
  $me = "$env:USERDOMAIN\$env:USERNAME"
  $all = @(Get-CimInstance Win32_Desktop -ErrorAction Stop)
  $desk = $all | Where-Object { $_.Name -eq $me } | Select-Object -First 1
  $matched = 'exact'
  if (-not $desk) {
    $matched = 'by user name'
    $mine = @($all | Where-Object { $_.Name -like ('*\' + $env:USERNAME) })
    if ($mine.Count -eq 1) { $desk = $mine[0] }
  }
  Add "rows: $($all.Count)"
  if ($desk) {
    Add "matched: $matched"
    Add (Scrub ($desk | Select-Object ScreenSaverActive, ScreenSaverSecure, ScreenSaverTimeout, ScreenSaverExecutable | Format-List | Out-String).TrimEnd())
  } else {
    Add 'matched: none'
  }
} catch {
  Add "error: $($_.Exception.Message)"
}

Run 'agent:lock.inactivity' 'Interactive logon: Machine inactivity limit' 'reg' @('query', 'HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System', '/v', 'InactivityTimeoutSecs')
Run 'agent:lock.desktopPolicy' 'screen saver Group Policy' 'reg' @('query', 'HKCU\Software\Policies\Microsoft\Windows\Control Panel\Desktop')
Run 'agent:lock.powerPolicy' 'power Group Policy' 'reg' @('query', 'HKLM\SOFTWARE\Policies\Microsoft\Power\PowerSettings', '/s')
Run 'agent:lock.videoIdle' '' 'powercfg' @('/query', 'SCHEME_CURRENT', 'SUB_VIDEO', 'VIDEOIDLE')
Run 'agent:lock.standbyIdle' '' 'powercfg' @('/query', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE')
Run 'agent:lock.consoleLock' '' 'powercfg' @('/qh', 'SCHEME_CURRENT', 'SUB_NONE', 'CONSOLELOCK')
Run 'agent:lock.sleepStates' '' 'powercfg' @('/a')
Run 'agent:lock.userDesktop' 'DelayLockInterval: "If you''ve been away, when should Windows require you to sign in again?"' 'reg' @('query', 'HKCU\Control Panel\Desktop') '^\s+(DelayLockInterval|ScreenSave|SCRNSAVE)'
Run 'agent:lock.battery' 'laptop detection' 'reg' @('query', 'HKLM\SYSTEM\CurrentControlSet\Enum\ACPI\PNP0C0A')

# --- extra reads to check the logic ----------------------------------------

Run 'extra.consoleLockQuery' 'same setting without /qh: empty where it is hidden' 'powercfg' @('/query', 'SCHEME_CURRENT', 'SUB_NONE', 'CONSOLELOCK')
Run 'extra.hibernateIdle' '' 'powercfg' @('/query', 'SCHEME_CURRENT', 'SUB_SLEEP', 'HIBERNATEIDLE')
Run 'extra.activeScheme' '' 'powercfg' @('/getactivescheme')

Run 'extra.systemPolicy' 'AllowDomainDelayLock, which lets users pick the delay' 'reg' @('query', 'HKLM\SOFTWARE\Policies\Microsoft\Windows\System') '^\s+(AllowDomainDelayLock|InactivityTimeoutSecs)\s'
Run 'extra.mdmDeviceLock' 'Intune DeviceLock CSP, e.g. MaxInactivityTimeDeviceLock' 'reg' @('query', 'HKLM\SOFTWARE\Microsoft\PolicyManager\current\device\DeviceLock') '^\s+(MaxInactivityTimeDeviceLock|DevicePasswordEnabled)\s'
Run 'extra.mdmSecurityOptions' 'Intune LocalPoliciesSecurityOptions CSP' 'reg' @('query', 'HKLM\SOFTWARE\Microsoft\PolicyManager\current\device\LocalPoliciesSecurityOptions') '^\s+InteractiveLogon_MachineInactivityLimit\s'
Run 'extra.mdmPower' 'Intune Power CSP' 'reg' @('query', 'HKLM\SOFTWARE\Microsoft\PolicyManager\current\device\Power') '^\s+\w+\s+REG_DWORD'
Run 'extra.easPolicies' 'Exchange ActiveSync device policies' 'reg' @('query', 'HKLM\SYSTEM\CurrentControlSet\Control\EAS\Policies', '/s') '^\s+\S*(Inactivity|Password)\S*\s'

# --- write it out -----------------------------------------------------------

$file = Join-Path $env:TEMP 'screen-lock-probe.txt'
$script:out | Out-File -FilePath $file -Encoding utf8
$script:out
''
"Saved to $file. Please send that file privately (a direct message, not the PR, which is public)."
