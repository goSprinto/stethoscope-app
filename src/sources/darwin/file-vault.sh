#!/usr/bin/env kmd
tryExec /usr/bin/fdesetup status
extract FileVault is (Off|On).
save fileVaultEnabled
