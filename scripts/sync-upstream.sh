#!/bin/sh
# Sync raycast/extensions:extensions/<package.json name> into the `upstream` vendor branch, then merge it into the current branch.
#
# The `upstream` branch only ever holds pristine upstream snapshots, so `git merge upstream` gets a correct three-way
# merge base every time. If the branch is missing, it is created from `origin/upstream`, else from $UPSTREAM_BASE,
# else from the repo's root commit (a fork whose first commit is a verbatim copy of the upstream folder).
#
# Env: UPSTREAM_CACHE  where to keep the sparse clone (default: ~/.cache/raycast-extensions)
#      UPSTREAM_BASE   commit to start a missing `upstream` branch from, when it is not the root commit
#      NO_MERGE=1      only update the `upstream` branch
set -eu

REPO_URL=https://github.com/raycast/extensions
SUBDIR=extensions/$(jq -er .name "$(git rev-parse --show-toplevel)/package.json")
BRANCH=upstream
CACHE=${UPSTREAM_CACHE:-$HOME/.cache/raycast-extensions}

GIT_DIR_ABS=$(cd "$(git rev-parse --git-dir)" && pwd)
export GIT_DIR="$GIT_DIR_ABS"

# 0. Create the vendor branch if it is missing.
if ! git rev-parse --verify -q "refs/heads/$BRANCH" >/dev/null; then
    if git rev-parse --verify -q "refs/remotes/origin/$BRANCH" >/dev/null; then
        BASE=origin/$BRANCH
    elif [ -n "${UPSTREAM_BASE:-}" ]; then
        BASE=$UPSTREAM_BASE
    else
        BASE=$(git rev-list --max-parents=0 HEAD)
        [ "$(echo "$BASE" | wc -l)" -eq 1 ] || { echo "several root commits; set UPSTREAM_BASE to the pristine upstream copy" >&2; exit 1; }
        echo "assuming root commit $(git rev-parse --short "$BASE") is a verbatim copy of upstream $SUBDIR (else set UPSTREAM_BASE)"
    fi
    git branch "$BRANCH" "$BASE"
    echo "created branch '$BRANCH' from $(git rev-parse --short "$BASE")"
fi

# 1. Fetch the latest upstream snapshot of the subdirectory only (shallow, blobless, sparse).
if [ -d "$CACHE/.git" ]; then
    (unset GIT_DIR; cd "$CACHE" && git sparse-checkout add "$SUBDIR" && git fetch -q --depth 1 origin HEAD && git reset -q --hard FETCH_HEAD)
else
    mkdir -p "$(dirname "$CACHE")"
    (unset GIT_DIR; git clone -q --depth 1 --filter=blob:none --sparse "$REPO_URL" "$CACHE" && cd "$CACHE" && git sparse-checkout set "$SUBDIR")
fi
UP_SHA=$(unset GIT_DIR; cd "$CACHE" && git rev-parse HEAD)
UP_TREE=$(unset GIT_DIR; cd "$CACHE" && git rev-parse "HEAD:$SUBDIR")

# 2. Build a tree from the snapshot with a throwaway index, and check it matches upstream exactly.
IDX="$GIT_DIR_ABS/sync-upstream.index"; rm -f "$IDX"
trap 'rm -f "$IDX"' EXIT
TREE=$(cd "$CACHE/$SUBDIR" && GIT_WORK_TREE=. GIT_INDEX_FILE="$IDX" git add -A . && GIT_INDEX_FILE="$IDX" git write-tree)
[ "$TREE" = "$UP_TREE" ] || { echo "snapshot tree $TREE != upstream tree $UP_TREE (ignored files?)" >&2; exit 1; }

# 3. Commit it onto the vendor branch (unless nothing changed).
if [ "$TREE" = "$(git rev-parse "$BRANCH^{tree}")" ]; then
    echo "upstream unchanged ($(echo "$UP_SHA" | cut -c1-10))"
else
    COMMIT=$(git commit-tree "$TREE" -p "$BRANCH" -m "chore: sync upstream raycast/extensions@$(echo "$UP_SHA" | cut -c1-10)" -m "$REPO_URL/tree/$UP_SHA/$SUBDIR")
    git update-ref "refs/heads/$BRANCH" "$COMMIT" "$(git rev-parse "$BRANCH")"
    echo "$BRANCH -> $(git rev-parse --short "$COMMIT")"
fi

# 4. Merge into the current branch.
[ "${NO_MERGE:-}" = 1 ] && exit 0
unset GIT_DIR
git merge --no-edit "$BRANCH"
