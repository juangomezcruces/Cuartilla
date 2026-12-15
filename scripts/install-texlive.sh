#!/bin/sh
# Install the current TeX Live release from CTAN into /usr/local/texlive (Docker build only).
#
#   TEXLIVE      "standard" (the packages below) or "full" (scheme-full)
#   TL_MIRROR    CTAN tlnet URL
#   TL_PACKAGES  collections and packages to install, with everything they depend on
#   TL_EXCLUDE   packages or collections to leave out even when something depends on them
#
# tlmgr exits successfully even when a mirror fails to deliver some packages, so the list of
# installed packages is checked afterwards, missing ones are retried, and the build fails if
# any are still missing.
set -eu

work=/tmp/install-tl
mkdir -p "$work"
cd "$work"

fetch() {
  for _ in 1 2 3 4 5; do
    wget -q -O "$2" "$1" && return 0
    sleep 5
  done
  echo "Could not download $1" >&2
  return 1
}

fetch "$TL_MIRROR/install-tl-unx.tar.gz" install-tl.tar.gz
tar -xzf install-tl.tar.gz --strip-components=1

scheme=scheme-basic
[ "$TEXLIVE" = "full" ] && scheme=scheme-full
printf '%s\n' "selected_scheme $scheme" "instopt_adjustpath 0" "tlpdbopt_autobackup 0" \
  "tlpdbopt_install_docfiles 0" "tlpdbopt_install_srcfiles 0" > texlive.profile
perl ./install-tl --profile=texlive.profile --repository="$TL_MIRROR"

tlmgr="$(echo /usr/local/texlive/*/bin/*)/tlmgr"

if [ "$TEXLIVE" != "full" ]; then
  # Resolve the dependencies ourselves so that TL_EXCLUDE is honoured: tlmgr has no way to
  # skip a dependency, and yb-book alone would pull in collection-fontsextra (about 2.3 GB).
  fetch "$TL_MIRROR/tlpkg/texlive.tlpdb.xz" texlive.tlpdb.xz
  xz -d texlive.tlpdb.xz
  awk -v roots="$TL_PACKAGES" -v skip="$TL_EXCLUDE" '
    /^name / { name = $2 }
    /^depend / && $2 !~ /\.ARCH$/ { deps[name] = deps[name] " " $2 }
    END {
      split(skip, s, " "); for (i in s) excluded[s[i]] = 1
      n = split(roots, r, " ")
      for (i = 1; i <= n; i++) if (!(r[i] in excluded) && !(r[i] in seen)) { seen[r[i]] = 1; queue[++tail] = r[i] }
      for (head = 1; head <= tail; head++) {
        k = split(deps[queue[head]], d, " ")
        for (j = 1; j <= k; j++) if (!(d[j] in excluded) && !(d[j] in seen)) { seen[d[j]] = 1; queue[++tail] = d[j] }
      }
      # Collections are only lists; installing them would make "tlmgr update" fetch the
      # excluded packages again.
      for (p in seen) if (p !~ /^(collection|scheme)-/) print p
    }' texlive.tlpdb | sort > wanted

  for _ in 1 2 3 4; do
    "$tlmgr" info --only-installed --data name | sort > installed
    missing="$(comm -23 wanted installed | tr '\n' ' ')"
    [ -z "$missing" ] && break
    # --no-depends still installs each package's binaries for this platform.
    "$tlmgr" install --no-depends $missing || true
  done
  "$tlmgr" info --only-installed --data name | sort > installed
  missing="$(comm -23 wanted installed | tr '\n' ' ')"
  if [ -n "$missing" ]; then
    echo "These TeX Live packages could not be installed: $missing" >&2
    exit 1
  fi
fi

"$tlmgr" path add
cp /usr/local/texlive/*/texmf-var/fonts/conf/texlive-fontconfig.conf /etc/fonts/conf.d/09-texlive.conf
fc-cache -f
cd /
rm -rf "$work"
