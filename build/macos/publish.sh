#!/bin/bash
# Invoked only by the release workflow after the installed-app smoke test.
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ "$GITHUB_REF" == refs/heads/main ]]
version=$(node -p "require('./package.json').version")
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
tag="v$version"
dmg="CrystalViz-$version-universal.dmg"
notes="docs/releases/$tag.md"
test -s "$notes"
grep -Fx "version: \"$version\"" CITATION.cff
if [[ "$GITHUB_EVENT_NAME" == push ]]; then
  test "$(git log -1 --format=%s)" = "Release CrystalViz $tag"
else
  test "$GITHUB_EVENT_NAME" = workflow_dispatch
fi

# Never reuse a previous version or publish from a superseded commit.
api="repos/$GITHUB_REPOSITORY"
test "$(gh api "$api/commits/main" --jq .sha)" = "$GITHUB_SHA"
existing=$(git ls-remote "https://github.com/$GITHUB_REPOSITORY.git" "refs/tags/$tag")
test -z "$existing"
(cd dist && shasum -a 256 "$dmg" | cmp - "$dmg.sha256")
gh release create "$tag" "dist/$dmg" "dist/$dmg.sha256" \
  --target "$GITHUB_SHA" --latest --title "CrystalViz $tag" --notes-file "$notes"

test "$(gh api "$api/commits/$tag" --jq .sha)" = "$GITHUB_SHA"
gh api "$api/releases/tags/$tag" > "$RUNNER_TEMP/release.json"
node - "$RUNNER_TEMP/release.json" "$tag" "$dmg" <<'NODE'
const assert = require('node:assert/strict');
const [file, tag, dmg] = process.argv.slice(2);
const release = JSON.parse(require('node:fs').readFileSync(file, 'utf8'));
assert.equal(release.tag_name, tag);
assert.equal(release.draft, false);
assert.equal(release.prerelease, false);
assert.ok(release.published_at);
assert.deepEqual(release.assets.map(asset => asset.name).sort(), [dmg, dmg + '.sha256']);
NODE
gh release download "$tag" --dir verified
cmp "dist/$dmg.sha256" "verified/$dmg.sha256"
(cd verified && shasum -a 256 -c "$dmg.sha256" && hdiutil verify "$dmg")
gh api "$api/releases/tags/$tag" --jq '.assets[].browser_download_url' >> "$GITHUB_STEP_SUMMARY"
