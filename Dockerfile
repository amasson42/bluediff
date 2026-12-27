# The standalone page, built from source and served as static files.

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
RUN npm run build

# The files to copy into a forge: docker build --target forge --output dist/forge .
FROM scratch AS forge
COPY --from=page /app/dist/forge /

# The browser extension: docker build --target extension --output dist .
FROM scratch AS extension
COPY --from=page /app/dist/extension /extension
COPY --from=page /app/dist/bluediff-extension.zip /

# Runs without root, on port 8080.
FROM nginxinc/nginx-unprivileged:stable-alpine
COPY --from=page /app/dist /usr/share/nginx/html
