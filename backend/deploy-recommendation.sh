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

for file in compose.closet.yaml compose.closet-https.yaml compose.recommendation.yaml; do
    [ -f "$file" ] || fail "Required Compose file not found: $file"
done

docker image inspect "$image" >/dev/null 2>&1 ||
    fail 'Target image is not available locally (or Docker is unavailable).'

compose() {
    docker compose -p clueless-closet-dev \
        -f compose.closet.yaml \
        -f compose.closet-https.yaml \
        -f compose.recommendation.yaml \
        "$@"
}

override=compose.recommendation-image.yaml
[ ! -d "$override" ] || fail 'Image override path is a directory.'

candidate=$(mktemp "$override.tmp.XXXXXX")
trap 'rm -f "$candidate"' 0
trap 'exit 1' HUP INT TERM

printf 'services:\n  recommendation-service:\n    image: "%s"\n' "$image" > "$candidate"

compose -f "$candidate" config --quiet ||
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
fi

mv -f "$candidate" "$override"

compose -f "$override" up -d --no-deps --force-recreate --no-build --pull never recommendation-service ||
    fail 'Compose up failed. The new override remains; retry or deploy the rollback image.'

printf 'Recommendation deployment completed. Verify its local /test endpoint.\n'
