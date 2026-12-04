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

# Set TEXLIVE=full for every TeX Live package (about 5 GB), or override the list entirely.
ARG TEXLIVE=standard
ARG TEXLIVE_PACKAGES="texlive-latex-base texlive-latex-recommended texlive-latex-extra \
  texlive-fonts-recommended texlive-xetex texlive-luatex texlive-bibtex-extra biber latexmk \
  texlive-science texlive-pictures texlive-publishers texlive-plain-generic \
  texlive-lang-english texlive-lang-german texlive-lang-european lmodern"

RUN apt-get update \
  && if [ "$TEXLIVE" = "full" ]; then PKGS="texlive-full latexmk biber"; else PKGS="$TEXLIVE_PACKAGES"; fi \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends $PKGS fontconfig ca-certificates \
  && rm -rf /var/lib/apt/lists/* /usr/share/doc/texlive* /usr/share/texlive/texmf-dist/doc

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
