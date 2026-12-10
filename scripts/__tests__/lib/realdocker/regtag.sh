# reg_tag <service> <digest> <tag>...: point registry tags at an image through the registry's
# own HTTP API (localhost:5000 inside the dind container). It changes no local Docker
# record. The manifest is copied as exact bytes through a file, so its digest is unchanged.
reg_tag() {
  local repo="accelerator-$1" d="$2" t f
  shift 2
  f="$(mktemp)"
  curl -fsS -o "$f" -H 'Accept: application/vnd.oci.image.manifest.v1+json' \
    "http://localhost:5000/v2/$repo/manifests/$d" || { rm -f "$f"; return 1; }
  for t in "$@"; do
    curl -fsS -X PUT -H 'Content-Type: application/vnd.oci.image.manifest.v1+json' --data-binary "@$f" \
      "http://localhost:5000/v2/$repo/manifests/$t" >/dev/null || { rm -f "$f"; return 1; }
  done
  rm -f "$f"
}
