# Sourced after capture/unexport/unset of two workflow values only.
set +x
set -euo pipefail
umask 077
test -z "${KO197+x}${MO197+x}"
test -n "$owner197_backup"; test -n "$owner197_metadata"
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
test "$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p')" = a7ec437644fccd9b16bdacf620047a28e3d5feb3
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git rev-parse "HEAD:.github/scripts/eldion-owner197-metadata.py")" = b886f3cc6715b14b30ea80a50ad9d0acac51c751
test "$(sha256sum ".github/scripts/eldion-owner197-metadata.py" | cut -d' ' -f1)" = 82dcc36566c1b04f8b001884ceaf13f30677d79474ece160ca11472ccbf83a4e
test "$(git rev-parse "HEAD:.github/scripts/eldion-owner197-checkpoint.py")" = 0e2a41fb98fb0a0568bf51e8b5d37c70b6a536bd
test "$(sha256sum ".github/scripts/eldion-owner197-checkpoint.py" | cut -d' ' -f1)" = f7b11969418eca8ff6274684ceadd2a8b86cd16e59ac0f4957849dc6e3f6d4a8
test "$(git rev-parse "HEAD:.github/scripts/eldion-owner197-checkpoint-source.py")" = de59f5d5decbdf196797ce30952f27bee344edf9
test "$(sha256sum ".github/scripts/eldion-owner197-checkpoint-source.py" | cut -d' ' -f1)" = 1ac63a3b2e82f3c0c2a4b2b5b5dbd4b8b59e87fdfafe0bb70dab6b5aefd371a0
test "$(git rev-parse "HEAD:.github/scripts/eldion-owner197-mounts.py")" = ab4ec98c9f88ed14122d8d356d7ccb96b3afdf1e
test "$(sha256sum ".github/scripts/eldion-owner197-mounts.py" | cut -d' ' -f1)" = 8afe4b45d287f8329f41a9919f0ef22e373e9e3a1fc8d5c29723c3916fc6a87e
test "$(git rev-parse "HEAD:.github/scripts/eldion-owner197-inner.sh")" = 944ae66342f5cae58781a36dfe299d4ea82dcba8
test "$(sha256sum ".github/scripts/eldion-owner197-inner.sh" | cut -d' ' -f1)" = 5a15347e1c2d01fdd5715b5b952aeaac7f16681503f1e83046ca206a1a66a8fe
test "$(git rev-parse "HEAD:.github/scripts/eldion-owner197-inputs.py")" = b4da4ea156eb20c2d11b8737acaf5ba1908b91a5
test "$(sha256sum ".github/scripts/eldion-owner197-inputs.py" | cut -d' ' -f1)" = ca6be3ae79698d776b97b379168afbcde92df405671e556edf5d14763b999b80
test "$(git rev-parse "HEAD:.github/scripts/eldion-owner197-driver.sh")" = fb0434995a75d741451883622edfdb324a630953
test "$(sha256sum ".github/scripts/eldion-owner197-driver.sh" | cut -d' ' -f1)" = d7a9b78b37cfb44b8d006a585b3e0a5c9337023fbab6af8ed41506814b3764d0
test "$(git rev-parse "HEAD:.github/scripts/eldion-owner197-supervise.py")" = 24d35fdadd762d99355006cc42d63acff6604d0d
test "$(sha256sum ".github/scripts/eldion-owner197-supervise.py" | cut -d' ' -f1)" = 7faa822f505ee49a2dc35256e65e7b8eb78c16a409269b592dfa4464b5ad224e
test "$(git rev-parse HEAD:.github/scripts/eldion-owner197-result.py)" = e78a74bc72dc3d80ce93105a02388c474e36a910
test "$(sha256sum .github/scripts/eldion-owner197-result.py | cut -d' ' -f1)" = 1e207bbba99507019d6611cc63a61066ca8b1e4e58a366707eef439099cbd656
OWNER197_METADATA_TOKEN="$owner197_metadata" python3 -I -S -B .github/scripts/eldion-owner197-metadata.py
unset owner197_metadata
git fetch --no-tags --depth=1 origin a7ec437644fccd9b16bdacf620047a28e3d5feb3 0c11054c3dfad4b0ece92b011cc7d31b82ebc66e >/dev/null 2>&1
test "$(git rev-parse a7ec437644fccd9b16bdacf620047a28e3d5feb3:.github/workflows/eldion-full-recovery-check.yml)" = 9af2a90b7852a263179754725838c5d62d0dc917
test "$(git diff --name-only a7ec437644fccd9b16bdacf620047a28e3d5feb3 HEAD)" = "$(printf '%s\n' .github/scripts/eldion-owner197-checkpoint-source.py .github/scripts/eldion-owner197-checkpoint.py .github/scripts/eldion-owner197-driver.sh .github/scripts/eldion-owner197-entry.sh .github/scripts/eldion-owner197-inner.sh .github/scripts/eldion-owner197-inputs.py .github/scripts/eldion-owner197-metadata.py .github/scripts/eldion-owner197-mounts.py .github/scripts/eldion-owner197-result.py .github/scripts/eldion-owner197-supervise.py .github/workflows/eldion-full-recovery-check.yml)"
test "$(git rev-parse 0c11054c3dfad4b0ece92b011cc7d31b82ebc66e:minuta-online-booking/recovery/provider-series-plan-candidate.sql)" = 05420bb1406965c7c158220f9947881dfee65367
test "$(git rev-parse 0c11054c3dfad4b0ece92b011cc7d31b82ebc66e:minuta-online-booking/recovery/provider-series-plan-rollback.sql)" = a72e89d498e961aed1989de5287b68b442a828db
owned_fd=0
backup_writer=''
finish_entry(){
 rc=$?
 trap - EXIT HUP INT TERM
 unset owner197_backup owner197_metadata
 if test "$owned_fd" = 1; then exec 4<&-; fi
 if test -n "$backup_writer"; then wait "$backup_writer" 2>/dev/null || true; fi
 exit "$rc"
}
trap finish_entry EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
if ( : <&3 ) 2>/dev/null; then exit 1; fi
if ( : <&4 ) 2>/dev/null; then exit 1; fi
exec 4< <(printf '%s' "$owner197_backup")
backup_writer=$!
owned_fd=1
unset owner197_backup
env -i PATH="$PATH" HOME="$HOME" RUNNER_TEMP="$RUNNER_TEMP" GITHUB_WORKSPACE="$GITHUB_WORKSPACE" GITHUB_REPOSITORY="$GITHUB_REPOSITORY" GITHUB_REF="$GITHUB_REF" GITHUB_EVENT_NAME="$GITHUB_EVENT_NAME" GITHUB_SHA="$GITHUB_SHA" GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" python3 -I -S -B .github/scripts/eldion-owner197-supervise.py 4<&4 < /dev/null
