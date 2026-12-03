#!/bin/bash
# setup-vendor.sh — Downloads OnlyOffice vendor assets for the Editors plugin.
#
# The OnlyOffice editor requires ~700MB of static assets (JS, CSS, fonts, WASM).
# These are NOT vendored in git. This script extracts them from the official
# Docker image into web/vendor/.
#
# Usage:
#   ./scripts/setup-vendor.sh           # uses latest
#   ./scripts/setup-vendor.sh 9.4.0     # specific version
#
# Requirements: docker (or podman aliased as docker)

set -euo pipefail

VERSION="${1:-9.4.0}"
IMAGE="onlyoffice/documentserver:${VERSION}"
VENDOR_DIR="$(cd "$(dirname "$0")/.." && pwd)/web/vendor"
CONTAINER_NAME="oo-extract-$$"

echo "=== OnlyOffice Vendor Setup ==="
echo "Version:  ${VERSION}"
echo "Image:    ${IMAGE}"
echo "Target:   ${VENDOR_DIR}"
echo ""

# Check docker
if ! command -v docker &>/dev/null; then
    echo "Error: docker is required. Install Docker or set up podman as 'docker'."
    exit 1
fi

# Pull image if not cached
echo "Pulling image (may take a few minutes on first run)..."
docker pull "${IMAGE}"

# Create a temporary container (don't start it)
echo "Creating extraction container..."
docker create --name "${CONTAINER_NAME}" "${IMAGE}" /bin/true >/dev/null

# Extract the assets
echo "Extracting vendor assets..."
mkdir -p "${VENDOR_DIR}"

# The assets live at /var/www/onlyoffice/documentserver/ in the container
# We need: web-apps/ (editor UI), sdkjs/ (editor kernel), sdkjs-plugins/ (optional)
docker cp "${CONTAINER_NAME}:/var/www/onlyoffice/documentserver/web-apps" "${VENDOR_DIR}/web-apps"
docker cp "${CONTAINER_NAME}:/var/www/onlyoffice/documentserver/sdkjs" "${VENDOR_DIR}/sdkjs"

# Also grab fonts and the x2t converter for client-side format conversion
if docker cp "${CONTAINER_NAME}:/var/www/onlyoffice/documentserver/server/FileConverter/bin/x2t.wasm" "${VENDOR_DIR}/x2t.wasm" 2>/dev/null; then
    echo "  ✓ x2t.wasm (format conversion)"
fi
if docker cp "${CONTAINER_NAME}:/var/www/onlyoffice/documentserver/fonts" "${VENDOR_DIR}/fonts" 2>/dev/null; then
    echo "  ✓ fonts"
fi

# Clean up
docker rm "${CONTAINER_NAME}" >/dev/null
echo ""

# Report
VENDOR_SIZE=$(du -sh "${VENDOR_DIR}" | cut -f1)
echo "=== Done ==="
echo "Vendor directory: ${VENDOR_DIR}"
echo "Size: ${VENDOR_SIZE}"
echo ""
echo "The editor will load from: vendor/web-apps/apps/api/documents/api.js"
echo ""
echo "For production, serve vendor/ with gzip_static to keep x2t.wasm"
echo "load times under 60s (~62MB uncompressed → ~13MB gzipped)."
