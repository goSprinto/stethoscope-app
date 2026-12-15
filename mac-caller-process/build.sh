#!/bin/sh
# Builds caller-process as a universal binary for macOS 13+, the app's minimum (package.json build.mac).
# electron-builder ships it from extraResources and signs it with the app's Developer ID and hardened
# runtime, as it does mac-screenlock-check/screenlock-check.
set -eu
cd "$(dirname "$0")"
clang -Wall -Wextra -Werror -O2 -arch x86_64 -arch arm64 -mmacosx-version-min=13.0 -o caller-process caller-process.c
codesign --force --sign - caller-process
