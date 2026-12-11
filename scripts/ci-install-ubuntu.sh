#!/usr/bin/env bash
set -euo pipefail

# Some hosted images expose only the Microsoft repository on first boot.
options=(-o Acquire::Retries=3)
sudo apt-get "${options[@]}" update
if ! apt-cache show gettext 2>/dev/null | grep '^Package: gettext$' >/dev/null; then
  source /etc/os-release
  [[ "$ID" == ubuntu && "$VERSION_CODENAME" =~ ^[a-z]+$ ]]
  list=$(mktemp --suffix=.list)
  trap 'rm -f "$list"' EXIT
  for suite in "$VERSION_CODENAME" "$VERSION_CODENAME-updates" "$VERSION_CODENAME-security"; do
    echo "deb [signed-by=/usr/share/keyrings/ubuntu-archive-keyring.gpg] https://archive.ubuntu.com/ubuntu $suite main universe"
  done > "$list"
  chmod 644 "$list"
  options+=(-o "Dir::Etc::sourcelist=$list" -o Dir::Etc::sourceparts=-)
  sudo apt-get "${options[@]}" update --error-on=any
fi
sudo apt-get "${options[@]}" install -y "$@"
