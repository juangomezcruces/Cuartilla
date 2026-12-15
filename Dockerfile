# syntax=docker/dockerfile:1

# ---------- build the browser bundle ----------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY client ./client
COPY public ./public
COPY scripts ./scripts
RUN npm run build

# ---------- runtime with TeX Live ----------
FROM node:22-bookworm-slim

# TeX Live comes from TUG's installer, not Debian's packages: Debian ships an older release
# (bookworm has TeX Live 2022), which lacks recent kernel features such as the
# \DocumentMetadata tagging key. The installer fetches the current release.
# Set TEXLIVE=full for every TeX Live package (about 5 GB), or override TL_PACKAGES.
ARG TEXLIVE=standard
ARG TL_MIRROR=https://mirror.ctan.org/systems/texlive/tlnet
ARG TL_PACKAGES="collection-latexrecommended collection-latexextra collection-fontsrecommended \
  collection-xetex collection-luatex collection-bibtexextra collection-mathscience \
  collection-pictures collection-publishers collection-plaingeneric \
  collection-langenglish collection-langgerman collection-langeuropean latexmk synctex \
  fontawesome fontawesome5 fontawesome6 academicons roboto sourcesans sourceserif \
  sourcecodepro lato opensans raleway montserrat fira inter ebgaramond libertine \
  librebaskerville crimson crimsonpro merriweather xcharter cabin carlito noto"
# yb-book alone would pull in all of collection-fontsextra (about 2.3 GB); the list above
# keeps the font packages common in CV and article templates instead.
ARG TL_EXCLUDE="collection-fontsextra yb-book"

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends perl wget xz-utils fontconfig ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY scripts/install-texlive.sh /tmp/install-texlive.sh
RUN TEXLIVE="$TEXLIVE" TL_MIRROR="$TL_MIRROR" TL_PACKAGES="$TL_PACKAGES" TL_EXCLUDE="$TL_EXCLUDE" \
  sh /tmp/install-texlive.sh && rm /tmp/install-texlive.sh

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server ./server
COPY public ./public
COPY --from=build /app/public/build ./public/build

RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
