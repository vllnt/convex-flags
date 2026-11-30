#!/usr/bin/env bash
#
# privacy-denylist.sh — fail when a tracked file matches a denylist pattern
# outside the allowlist.
#
# Patterns (extended regex, one per line, '#' comments; matched case-insensitively):
#   .privacy-denylist          required, tracked, structural patterns only
#   .privacy-denylist.local    optional, untracked, for names that must stay private
#   $PRIVACY_DENYLIST_EXTRA    optional, newline-separated; set it from a CI secret
# Allowlist (.privacy-allowlist): regexes matched against "path:line:token" for each
# matched token, so an allowed token never hides another match on the same line.
#
# Matched content and pattern text are never printed: CI logs of a public
# repository are public.
#
# Limits: only tracked files at the checked-out revision are scanned, not the
# commits of a pull request (gitleaks covers secret-shaped data in all history).
# UTF-16 text is not matched, and the allowlist file itself is not scanned.
#
# Exit codes: 0 clean, 1 match found, 2 misuse or invalid pattern.

set -u

cd "$(git rev-parse --show-toplevel)" || exit 2

DENY=.privacy-denylist
ALLOW=.privacy-allowlist
SELF=scripts/privacy-denylist.sh

tracked="$(mktemp)"
extra="$(mktemp)"
local_raw="$(mktemp)"
extra_raw="$(mktemp)"
patterns="$(mktemp)"
allow_patterns="$(mktemp)"
hits="$(mktemp)"
kept="$(mktemp)"
probe="$(mktemp -d)"
trap 'rm -f "$tracked" "$extra" "$local_raw" "$extra_raw" "$patterns" "$allow_patterns" "$hits" "$kept"; rm -rf "$probe"' EXIT
printf '\n' > "$probe/empty"
printf 'a b\n' > "$probe/text"

strip() { tr -d '\r' | sed -E '/^[[:space:]]*(#|$)/d'; }
# lines <file>: the file with a guaranteed final newline.
lines() { cat "$1"; printf '\n'; }

# Probes run a pattern with the engine and flags that later use it: git grep -iE for
# the denylist scan, grep -E for the allowlist filter. The two dialects differ.
# deny_probe/allow_probe <flag> <pattern> <probe file>
deny_probe() { (cd "$probe" && git grep --no-index -h -iE "$1" -e "$2" -- "$3" 2> /dev/null); }
allow_probe() { grep -E "$1" -e "$2" -- "$probe/$3" 2> /dev/null; }

# A backslash before a letter or 0, other than \b \B \s \S \w \W, is a PCRE-style
# escape (\d, \x41, \Q, \p{L}) that extended regex silently misreads.
UNSUPPORTED_ESCAPE='(^|[^\])(\\\\)*\\[AC-RT-VX-Zac-rt-vx-z0]'

# GNU regex (Linux) reads \b \B \< \> \w \W \s \S as word and space escapes. The
# macOS regex library behind git grep reads most of them as plain letters, so a
# pattern such as \bname\b silently stops matching, and it mishandles some
# alternations (grep there too). On macOS every pattern is rewritten or refused (see
# portable) before it is validated and used. Linux uses the patterns as written.
if deny_probe -q '^\<\w\b\s\S\>$' text; then GNU_ESCAPES=1; else GNU_ESCAPES=0; fi

# portable <pattern>: print the pattern for the macOS regex library, one line per
# variant, or return 1 when that library could match it differently from GNU regex.
# \w \W \s \S become POSIX classes and \< \> become [[:<:]] [[:>:]]. A \b next to a
# literal word character becomes the one it can be; any other \b doubles the
# variants, one with a word start and one with a word end, which together match
# what \b matches. Bracket expressions are copied unchanged.
# Refused: \B, back-references, \` and \', a { that does not start an interval
# such as {3} {1,} {1,3}, [[:<:]] and [[:>:]], more than 64 variants, and the
# shapes the library mishandles: two alternatives of one group (or of the whole
# pattern) that can match empty, such as (^|\b), and a group followed by * + ? or
# {} that contains a word boundary or an alternative that can match empty.
INTERVAL='^[{][0-9]+(,[0-9]*)?[}]'
portable() {
  local p="$1" i=0 d=0 c next add v kind q gnul gbnd
  local -a out=("") next_out cur=(1) nul=(0) bnd=(0)
  while (( i < ${#p} )); do
    c="${p:i:1}"
    add="$c"
    kind=consume
    if [[ "$c" == "\\" ]]; then
      next="${p:i+1:1}"
      i=$((i + 1))
      case "$next" in
        w) add='[[:alnum:]_]' ;;
        W) add='[^[:alnum:]_]' ;;
        s) add='[[:space:]]' ;;
        S) add='[^[:space:]]' ;;
        '<'|'>'|b)
          kind=assert
          bnd[d]=1
          if [[ "$next" == '<' ]]; then
            add='[[:<:]]'
          elif [[ "$next" == '>' ]]; then
            add='[[:>:]]'
          elif (( i >= 2 )) && [[ "${p:i-2:1}" == [[:alnum:]_] ]] && { (( i == 2 )) || [[ "${p:i-3:1}" != "\\" ]]; }; then
            add='[[:>:]]'
          elif [[ "${p:i+1:1}" == [[:alnum:]_] && "${p:i+2:1}" != [*?\{] ]]; then
            add='[[:<:]]'
          else
            next_out=()
            for v in "${out[@]}"; do next_out+=("${v}[[:<:]]" "${v}[[:>:]]"); done
            out=("${next_out[@]}")
            (( ${#out[@]} > 64 )) && return 1
            add=""
          fi ;;
        B|[1-9]|'`'|"'") return 1 ;;
        *) add="\\$next" ;;
      esac
    elif [[ "$c" == '[' ]]; then
      # Copy through the closing ], allowing a leading ^ and ] and [:class:] items.
      local j=$((i + 1))
      [[ "${p:j:1}" == '^' ]] && j=$((j + 1))
      [[ "${p:j:1}" == ']' ]] && j=$((j + 1))
      while (( j < ${#p} )) && [[ "${p:j:1}" != ']' ]]; do
        if [[ "${p:j:2}" == '[:' || "${p:j:2}" == '[=' || "${p:j:2}" == '[.' ]]; then
          local close="${p:j+1:1}]" rest="${p:j+2}"
          [[ "$rest" == *"$close"* ]] || break
          rest="${rest%%"$close"*}"
          j=$((j + 2 + ${#rest} + 2))
        else
          j=$((j + 1))
        fi
      done
      add="${p:i:j-i+1}"
      i=$j
      # [[:<:]] and [[:>:]] exist only in the macOS library and fail in CI.
      [[ "$add" == '[[:<:]]' || "$add" == '[[:>:]]' ]] && return 1
    elif [[ "$c" == '{' ]]; then
      # Only a whole interval such as {3} {1,} {1,3}; GNU regex rejects a stray {.
      [[ "${p:i}" =~ $INTERVAL ]] || return 1
      kind=quantifier
      add="${BASH_REMATCH[0]}"
      i=$((i + ${#add} - 1))
    elif [[ "$c" == [*+?] ]]; then
      kind=quantifier
    elif [[ "$c" == '^' || "$c" == '$' ]]; then
      kind=assert
    elif [[ "$c" == '|' ]]; then
      kind=quantifier
      (( cur[d] )) && nul[d]=$((nul[d] + 1))
      (( nul[d] > 1 )) && return 1
      cur[d]=1
    elif [[ "$c" == '(' ]]; then
      kind=quantifier
      d=$((d + 1))
      cur[d]=1 nul[d]=0 bnd[d]=0
    elif [[ "$c" == ')' ]] && (( d > 0 )); then
      (( cur[d] )) && nul[d]=$((nul[d] + 1))
      (( nul[d] > 1 )) && return 1
      gnul=${nul[d]} gbnd=${bnd[d]}
      d=$((d - 1))
      (( gbnd )) && bnd[d]=1
      [[ "${p:i+1:1}" == [*+?\{] ]] && (( gnul || gbnd )) && return 1
      (( gnul )) && kind=assert
    fi
    if [[ "$kind" == consume ]]; then
      q="${p:i+1:1}"
      [[ "$q" == '*' || "$q" == '?' || "$q" == '{' && "${p:i+2:1}" == 0 ]] || cur[d]=0
    fi
    for v in "${!out[@]}"; do out[v]="${out[v]}$add"; done
    i=$((i + 1))
  done
  (( cur[0] )) && nul[0]=$((nul[0] + 1))
  (( nul[0] > 1 )) && return 1
  printf '%s\n' "${out[@]}"
}

# valid_regexes <file> <source> <probe> <dest>: every pattern line must compile with
# its engine and must not match the empty string. Patterns are appended to dest in
# the form the scan uses. Errors name the source and line only.
valid_regexes() {
  local file="$1" source="$2" probe_with="$3" dest="$4" n=0 line status variant
  local -a variants
  while IFS= read -r line || [[ -n "$line" ]]; do
    n=$((n + 1))
    line="${line//$'\r'/}"
    [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
    if [[ "$line" =~ $UNSUPPORTED_ESCAPE ]]; then
      echo "error: $source pattern line $n uses an escape extended regex does not support" >&2
      return 1
    fi
    variants=("$line")
    if [[ "$GNU_ESCAPES" == 0 ]]; then
      if ! variant="$(portable "$line")"; then
        echo "error: $source pattern line $n uses a construct the regex library on this system cannot run like GNU regex" >&2
        return 1
      fi
      variants=()
      while IFS= read -r variant; do variants+=("$variant"); done <<< "$variant"
    fi
    for variant in "${variants[@]}"; do
      "$probe_with" -q "$variant" empty
      status=$?
      if (( status > 1 )); then
        echo "error: $source pattern line $n is not a valid regex" >&2
        return 1
      fi
      if (( status == 0 )); then
        echo "error: $source pattern line $n matches the empty string" >&2
        return 1
      fi
      # Zero-width patterns (\b, ^, $) match inside real text but report nothing.
      if [[ -z "$("$probe_with" -o "$variant" text)" ]] && "$probe_with" -q "$variant" text; then
        echo "error: $source pattern line $n is zero-width" >&2
        return 1
      fi
      printf '%s\n' "$variant" >> "$dest"
    done
  done < "$file"
}

if [[ ! -f "$DENY" ]]; then
  echo "error: $DENY is required" >&2
  exit 2
fi
[[ -f "$DENY.local" ]] && cat "$DENY.local" > "$local_raw"
[[ -n "${PRIVACY_DENYLIST_EXTRA:-}" ]] && printf '%s\n' "$PRIVACY_DENYLIST_EXTRA" > "$extra_raw"
lines "$DENY" | strip > "$tracked"
{ lines "$local_raw"; lines "$extra_raw"; } | strip > "$extra"

if [[ ! -s "$tracked" ]]; then
  echo "error: $DENY has no patterns" >&2
  exit 2
fi
valid_regexes "$DENY" "tracked" deny_probe "$patterns" || exit 2
valid_regexes "$local_raw" "local" deny_probe "$patterns" || exit 2
if ! valid_regexes "$extra_raw" "extra" deny_probe "$patterns"; then
  [[ "${CI:-}" == "true" ]] && echo "::error title=Privacy guard::PRIVACY_DENYLIST_EXTRA has an invalid pattern line (number above). Fix the Actions secret."
  exit 2
fi
[[ -f "$ALLOW" ]] && { valid_regexes "$ALLOW" "allowlist" allow_probe "$allow_patterns" || exit 2; }
if [[ -s "$allow_patterns" ]] && [[ -z "$(printf '%s\n' 'zz/canary.md:1:canary.ts''.net' | grep -avEf "$allow_patterns")" ]]; then
  echo "error: allowlist is too broad; it would hide an obvious match" >&2
  exit 2
fi

# -a scans binary files as text; -o reports each matched token on its own line.
git grep -naoiE -f "$patterns" -- . ":(exclude)$DENY" ":(exclude)$ALLOW" ":(exclude)$SELF" > "$hits" 2> /dev/null
status=$?
if (( status > 1 )); then
  echo "error: git grep failed" >&2
  exit 2
fi

if [[ -s "$allow_patterns" ]]; then
  grep -avEf "$allow_patterns" "$hits" > "$kept"
  status=$?
  if (( status > 1 )); then
    echo "error: allowlist filtering failed" >&2
    exit 2
  fi
  mv "$kept" "$hits"
fi

if [[ -s "$hits" ]]; then
  echo "FAIL privacy denylist: $(wc -l < "$hits" | tr -d ' ') match(es); content withheld"
  cut -d: -f1,2 "$hits" | sort -u | sed 's/^/  /'
  exit 1
fi

extra_count="$(wc -l < "$extra" | tr -d ' ')"
if [[ "${CI:-}" == "true" && "$extra_count" == "0" ]]; then
  echo "::warning title=Privacy guard::No private patterns loaded; only the tracked structural patterns were checked."
fi
echo "OK    privacy denylist: no matches ($(wc -l < "$tracked" | tr -d ' ') tracked + $extra_count private patterns)"
