#!/bin/sh
set -eu

fail() {
    printf '%s\n' "$1" >&2
    exit 1
}

[ "$#" -eq 1 ] || fail 'Usage: deploy-recommendation.sh IMAGE'

CDPATH= cd -- "$(dirname -- "$0")"

image=$1
case "$image" in
    ''|-*|*[!a-zA-Z0-9._:/@-]*)
        fail 'Invalid image reference.'
        ;;
esac

[ -f compose.recommendation.yaml ] || fail 'Required Compose file not found: compose.recommendation.yaml'
docker network inspect clueless-closet-dev_default >/dev/null 2>&1 ||
    fail 'Shared Docker network clueless-closet-dev_default is unavailable.'

docker image inspect "$image" >/dev/null 2>&1 ||
    fail 'Target image is not available locally (or Docker is unavailable).'

compose() {
    docker compose -p clueless-closet-dev \
        -f compose.recommendation.yaml \
        "$@"
}

override=compose.recommendation-image.yaml
[ ! -d "$override" ] || fail 'Image override path is a directory.'

candidate=$(mktemp "$override.tmp.XXXXXX")
trap 'rm -f "$candidate"' 0
trap 'exit 1' HUP INT TERM

printf 'services:\n  recommendation-service:\n    image: "%s"\n' "$image" > "$candidate"

compose -f "$candidate" config --quiet >/dev/null 2>&1 ||
    fail 'Compose validation failed; existing override and containers were not changed.'

container=$(compose -f "$candidate" ps --status running -q recommendation-service) ||
    fail 'Cannot inspect the recommendation-service container.'

if [ -n "$container" ]; then
    current_id=$(docker container inspect --format '{{.Image}}' "$container") ||
        fail 'Cannot inspect the running recommendation-service image.'

    rollback="clueless-recommendation:rollback-${current_id#sha256:}"
    docker image tag "$current_id" "$rollback" >/dev/null 2>&1 ||
        fail 'Cannot preserve the running image; deployment stopped.'

    printf 'Rollback image preserved: %s\n' "$rollback"
else
    printf '%s\n' 'No running recommendation-service container to preserve (first deployment).'
fi

mv -f "$candidate" "$override"

compose -f "$override" up -d --no-deps --force-recreate --no-build --pull never recommendation-service ||
    fail 'Compose up failed. The new override remains; retry or deploy the rollback image.'

printf '%s\n' 'Recommendation deployment completed. Verify /test from the Compose network.'
