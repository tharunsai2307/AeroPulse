# syntax=docker/dockerfile:1

FROM golang:1.23-alpine AS builder

WORKDIR /src

RUN apk add --no-cache git ca-certificates

COPY go.mod ./
COPY . .

# Resolve and verify dependencies inside the builder image so builds work
# even on hosts without a local Go toolchain.
RUN go mod tidy && go mod download

RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/telemetry-server ./cmd/server
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags="-s -w" -o /out/drone-simulator ./cmd/simulator

FROM alpine:3.20 AS runtime

RUN apk add --no-cache ca-certificates wget

WORKDIR /app

COPY --from=builder /out/telemetry-server /usr/local/bin/telemetry-server
COPY --from=builder /out/drone-simulator /usr/local/bin/drone-simulator
COPY migrations /app/migrations

ENTRYPOINT ["/usr/local/bin/telemetry-server"]
