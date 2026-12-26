# Sourced after the step captures/unexports/unsets its two values.
set +x
set -euo pipefail
umask 077
test -z "${K210+x}${M210+x}"
test -n "$addon210_backup"; test -n "$addon210_metadata"
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
test "$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p')" = 9e13a4aaf3b640090ee5636c488300585b3fc6de
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-metadata.py")" = bf2e13b94788b101d0c938ef7327c445fd4b6fdd
test "$(sha256sum ".github/scripts/eldion-addon210-metadata.py" | cut -d' ' -f1)" = 700d2e7604da92e747cef0c0104d1f6815ca0c64f4a0c9c42ed1f09379eea645
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-checkpoint.py")" = 187757cfa4b450d869220eb35c11fb7e831c90c8
test "$(sha256sum ".github/scripts/eldion-addon210-checkpoint.py" | cut -d' ' -f1)" = 6dd036961318094289f7dbba0e084080148c4f5fbbd3e2f3c3e987a70b6d1b79
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-checkpoint-source.py")" = de59f5d5decbdf196797ce30952f27bee344edf9
test "$(sha256sum ".github/scripts/eldion-addon210-checkpoint-source.py" | cut -d' ' -f1)" = 1ac63a3b2e82f3c0c2a4b2b5b5dbd4b8b59e87fdfafe0bb70dab6b5aefd371a0
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-inputs.py")" = ae7daf06627f4cbb9a2ab452bd74a75987c0be87
test "$(sha256sum ".github/scripts/eldion-addon210-inputs.py" | cut -d' ' -f1)" = ccb13a5e2df26ba90b2bfc8ac1cc9a6a89e8d5ce5433d3f79df565875689b7ec
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-result.py")" = dfa8648a71204eb23e5ac8040dee5467d6ada806
test "$(sha256sum ".github/scripts/eldion-addon210-result.py" | cut -d' ' -f1)" = e311b71027d63244f10e5604ce84978603e6a000979b91edfb390d7e1c4d32a8
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-mounts.py")" = 8fabaf6207c8b3f6c90aee178b8f6b5a7e9d9f2e
test "$(sha256sum ".github/scripts/eldion-addon210-mounts.py" | cut -d' ' -f1)" = 57b4bb423cc68ba01d2afb703f830c287495152f698794575d2994a4d73c51c5
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-driver.sh")" = 448b7e7e33dee7825e1849b3277cd35f9c053a0e
test "$(sha256sum ".github/scripts/eldion-addon210-driver.sh" | cut -d' ' -f1)" = 1b628142a6f8ec96dce02c248824652e0930c0f49023d95d537e211b157bdc63
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-supervise.py")" = c8c2f9a7dda08232adee15ef8e36758b35d8343c
test "$(sha256sum ".github/scripts/eldion-addon210-supervise.py" | cut -d' ' -f1)" = 710679b5c4448bd45cc7e11b1022631b44b79d39a1eb1e84f6c9d63e1c11cd6d
ADDON210_METADATA_TOKEN="$addon210_metadata" python3 -I -S -B .github/scripts/eldion-addon210-metadata.py
unset addon210_metadata
git fetch --no-tags --depth=1 origin 9e13a4aaf3b640090ee5636c488300585b3fc6de 24b6114550c08b0e699aaa764e7b5c57da5a69b2 >/dev/null 2>&1
test "$(git rev-parse 9e13a4aaf3b640090ee5636c488300585b3fc6de:.github/workflows/eldion-full-recovery-check.yml)" = 36febfc699dd3473e362fd0bc509eaa238ebc8f5
test "$(git diff --name-only 9e13a4aaf3b640090ee5636c488300585b3fc6de HEAD)" = "$(printf '%s\n' .github/scripts/eldion-addon210-entry.sh .github/scripts/eldion-addon210-metadata.py .github/scripts/eldion-addon210-mounts.py .github/scripts/eldion-addon210-supervise.py .github/workflows/eldion-full-recovery-check.yml)"
test "$(git rev-parse 24b6114550c08b0e699aaa764e7b5c57da5a69b2:minuta-online-booking/addon-slot-fix/preflight.sql)" = 5c3bfbc4afd1333d1464856571c209db3b551409
test "$(git rev-parse 24b6114550c08b0e699aaa764e7b5c57da5a69b2:minuta-online-booking/addon-slot-fix/apply.sql)" = ace771b46c0c01c2e75fcf4aa95540674be3ee48
test "$(git rev-parse 24b6114550c08b0e699aaa764e7b5c57da5a69b2:minuta-online-booking/addon-slot-fix/readback.sql)" = d703757727aa662528d54af6ca8b3ed6a56249a9
test "$(git rev-parse 24b6114550c08b0e699aaa764e7b5c57da5a69b2:minuta-online-booking/addon-slot-fix/undo.sql)" = a67774212c0e97c5aa00f04e06638c580518972e
owned_fd=0
backup_writer=''
finish_entry(){
 rc=$?
 trap - EXIT HUP INT TERM
 unset addon210_backup addon210_metadata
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
exec 4< <(printf '%s' "$addon210_backup")
backup_writer=$!
owned_fd=1
unset addon210_backup
env -i PATH="$PATH" HOME="$HOME" RUNNER_TEMP="$RUNNER_TEMP" GITHUB_WORKSPACE="$GITHUB_WORKSPACE" GITHUB_REPOSITORY="$GITHUB_REPOSITORY" GITHUB_REF="$GITHUB_REF" GITHUB_EVENT_NAME="$GITHUB_EVENT_NAME" GITHUB_SHA="$GITHUB_SHA" GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" python3 -I -S -B .github/scripts/eldion-addon210-supervise.py 4<&4 < /dev/null
