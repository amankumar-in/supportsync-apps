#!/bin/bash
# get-tool.sh <name>: fetches one tool of the checks into .tools and refuses it when it is not the file we looked at. Linux only.
# A new version is a new line here: take the fingerprint from the release page of the tool.
set -euo pipefail
cd "$(dirname "$0")/.."
case "$1" in
  gitleaks) url=https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz; sum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  grype) url=https://github.com/anchore/grype/releases/download/v0.124.0/grype_0.124.0_linux_amd64.tar.gz; sum=eac3d7bfde660dcf286c32da3e470e1dd957fe5fe31bf4b32967587b35fb28fe ;;
  nixpacks) url=https://github.com/railwayapp/nixpacks/releases/download/v1.41.0/nixpacks-v1.41.0-x86_64-unknown-linux-musl.tar.gz; sum=0f55de7874507b9cf7502113120bd96f2ab6979f78d10eaf2eb2ade9207b3af6 ;;
  *) echo "Unknown tool: $1"; exit 1 ;;
esac
mkdir -p .tools; curl -fsSL --retry 3 -o ".tools/$1.tar.gz" "$url"
echo "$sum  .tools/$1.tar.gz" | sha256sum -c -
tar -xzf ".tools/$1.tar.gz" -C .tools; rm ".tools/$1.tar.gz"; chmod +x ".tools/$1"
