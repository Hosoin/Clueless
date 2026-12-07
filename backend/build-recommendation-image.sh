#!/bin/sh
set -eu

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

CDPATH= cd -- "$(dirname -- "$0")"

sha=$(git rev-parse --short HEAD 2>/dev/null) || fail 'Cannot determine the Git short SHA.'
if [ -n "$(git status --porcelain --untracked-files=all)" ]; then
    image="clueless-recommendation:$sha-dirty"
    printf '%s\n' 'Warning: working tree has changes; tagging this image as dirty.' >&2
else
    image="clueless-recommendation:$sha"
fi

docker info >/dev/null 2>&1 || fail 'Docker daemon is unavailable.'
docker build -f recommendation-service/Dockerfile -t "$image" .
docker image inspect "$image" >/dev/null 2>&1 || fail 'Built image could not be found locally.'

printf 'Built image: %s\n' "$image"
