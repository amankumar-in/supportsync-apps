#!/bin/bash
# get-tool.sh <name>: fetches one tool of the checks into .tools and refuses it when it is not the file we looked at. Linux only.
# A new version is a new line here: take the fingerprint from the release page of the tool.
set -euo pipefail
cd "$(dirname "$0")/.."
case "$1" in
  gitleaks) url=https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz; sum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  grype) url=https://github.com/anchore/grype/releases/download/v0.124.0/grype_0.124.0_linux_amd64.tar.gz; sum=eac3d7bfde660dcf286c32da3e470e1dd957fe5fe31bf4b32967587b35fb28fe ;;
  railpack) url=https://github.com/railwayapp/railpack/releases/download/v0.43.0/railpack-v0.43.0-x86_64-unknown-linux-musl.tar.gz; sum=248a8f60f36854aabed6124113631078a802de3461660855fc4de9c26065c1fb ;;
  *) echo "Unknown tool: $1"; exit 1 ;;
esac
mkdir -p .tools; curl -fsSL --retry 3 -o ".tools/$1.tar.gz" "$url"
echo "$sum  .tools/$1.tar.gz" | sha256sum -c -
tar -xzf ".tools/$1.tar.gz" -C .tools; rm ".tools/$1.tar.gz"; chmod +x ".tools/$1"
