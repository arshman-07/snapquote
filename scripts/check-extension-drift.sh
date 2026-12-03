#!/usr/bin/env bash
#
# SnapQuote — is the devbox running the extension code in this repo?
#
# The devbox only gets code by scp, so nothing stops a folder there falling
# behind (that's how an old quote-item-owner-guard stayed live). This compares
# every file in directus/extensions with ~/directus/extensions over ssh and
# prints what differs. It changes nothing on either side.
#
#   bash scripts/check-extension-drift.sh                  # asks for the ssh password once
#   DEVBOX=user@host bash scripts/check-extension-drift.sh
#
# Exits 0 when everything matches, 1 on drift, 2 if the devbox can't be read.
# A match means the files are the same, not that Directus has restarted since
# they were copied.

DEVBOX="${DEVBOX:-100.64.144.41}"
REMOTE_DIR="${REMOTE_DIR:-directus/extensions}" # relative to the home folder there
LOCAL_DIR="$(cd "$(dirname "$0")/../directus/extensions" && pwd)"

# Prints "<hash> <path>" for every file under the current folder. Line endings
# are ignored: git on Windows rewrites them, and that isn't a code change.
HASH_FILES='find . -type f | while IFS= read -r file; do
  printf "%s %s\n" "$(tr -d "\r" < "$file" | sha256sum | cut -c1-64)" "${file#./}"
done'

# Also prints "copied <folder> <date>": the newest file time in each folder,
# which is when scp last wrote to it.
COPY_DATES='for dir in */; do
  newest="$(find "$dir" -type f -exec stat -c %Y {} + | sort -n | tail -1)"
  [ -n "$newest" ] && printf "copied %s %s\n" "${dir%/}" "$(date -d "@$newest" "+%Y-%m-%d %H:%M")"
done'

remote="$(ssh "$DEVBOX" 'bash -s' <<< "cd ~/'$REMOTE_DIR' || exit 1
$HASH_FILES
$COPY_DATES")" || { echo "Could not read ~/$REMOTE_DIR on $DEVBOX." >&2; exit 2; }

declare -A local_hash remote_hash copied
while read -r hash path; do
  local_hash["$path"]="$hash"
done < <(cd "$LOCAL_DIR" && eval "$HASH_FILES")
while read -r first second rest; do
  if [[ "$first" == copied ]]; then copied["$second"]="$rest"; else remote_hash["$second${rest:+ $rest}"]="$first"; fi
done <<< "$remote"

drift=0
for dir in "$LOCAL_DIR"/*/; do
  name="$(basename "$dir")"
  problems=()
  for path in "${!local_hash[@]}"; do
    [[ "$path" == "$name"/* ]] || continue
    if [[ -z "${remote_hash[$path]:-}" ]]; then problems+=("missing on devbox: $path")
    elif [[ "${remote_hash[$path]}" != "${local_hash[$path]}" ]]; then problems+=("different: $path"); fi
  done
  # scp never deletes, so a file removed from the repo stays behind there.
  for path in "${!remote_hash[@]}"; do
    [[ "$path" == "$name"/* && -z "${local_hash[$path]:-}" ]] && problems+=("only on devbox: $path")
  done

  status=OK
  if [[ ${#problems[@]} -gt 0 ]]; then status=DRIFT; drift=1; fi
  printf '%-6s %-26s last copied %s\n' "$status" "$name" "${copied[$name]:-never}"
  [[ ${#problems[@]} -gt 0 ]] && printf '         %s\n' "${problems[@]}" | sort
done

# Folders Directus would load there that this repo knows nothing about.
for name in "${!copied[@]}"; do
  if [[ ! -d "$LOCAL_DIR/$name" ]]; then printf '%-6s %s is not in this repo\n' DRIFT "$name"; drift=1; fi
done

exit "$drift"
