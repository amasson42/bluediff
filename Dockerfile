# The standalone page, built from source and served as static files.
#
# Other targets write files instead of an image, with nothing to install but Docker:
#   docker build --target forge --output bluediff .        the files and the settings of a forge
#   docker build --target extension --output dist .        the browser extension
#   docker build --target release --output release .       the downloads of a version
#   docker build --target all --output . .                 what the tests need

# The first two stages make the same files for every processor, so they run on the one of the machine that builds.
FROM --platform=$BUILDPLATFORM rust:1.100 AS parser
RUN rustup target add wasm32-unknown-unknown
WORKDIR /app/parser
COPY parser/ ./
RUN cargo build --release --locked --lib --target wasm32-unknown-unknown

FROM --platform=$BUILDPLATFORM node:24 AS page
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY . .
COPY --from=parser /app/parser/target/wasm32-unknown-unknown/release/bluediff_parser.wasm parser/target/wasm32-unknown-unknown/release/
# The version of the extension, such as v1.2.3. Without it, the one in package.json.
ARG VERSION=
RUN [ -z "$VERSION" ] || npm version --no-git-tag-version --allow-same-version "$VERSION"
RUN npm run build

FROM scratch AS forge
COPY --from=page /app/dist/forge /forge
COPY --from=page /app/dist/install /install

FROM scratch AS extension
COPY --from=page /app/dist/extension /extension
COPY --from=page /app/dist/bluediff-extension.zip /

FROM --platform=$BUILDPLATFORM page AS archives
RUN mkdir /release \
  && tar -czf /release/bluediff-forge.tar.gz --owner=0 --group=0 -C dist forge install \
  && cp dist/bluediff-extension.zip /release/ \
  && cd /release && sha256sum * > SHA256SUMS

FROM scratch AS release
COPY --from=archives /release /

FROM scratch AS all
COPY --from=page /app/dist /dist
COPY --from=parser /app/parser/target/wasm32-unknown-unknown/release/bluediff_parser.wasm /parser/target/wasm32-unknown-unknown/release/

# Runs without root, on port 8080.
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=page /app/dist /usr/share/nginx/html
