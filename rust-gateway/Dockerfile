FROM rust:1-alpine AS builder

WORKDIR /app
RUN apk add --no-cache musl-dev pkgconfig openssl-dev

COPY Cargo.toml Cargo.lock ./
COPY src ./src

RUN cargo build --release --locked

FROM alpine:3.20
RUN apk add --no-cache ca-certificates wget
COPY --from=builder /app/target/release/aeropulse-analytics /usr/local/bin/aeropulse-analytics

EXPOSE 8081
ENTRYPOINT ["/usr/local/bin/aeropulse-analytics"]
