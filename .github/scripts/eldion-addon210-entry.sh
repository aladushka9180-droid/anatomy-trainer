# Sourced after the step captures/unexports/unsets its two values.
set +x
set -euo pipefail
umask 077
test -z "${K210+x}${M210+x}"
test -n "$addon210_backup"; test -n "$addon210_metadata"
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
test "$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p')" = 16c012aee6f08ceb72baeff468714ea60ec4e0c5
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-metadata.py")" = 84a27f0a78752347f7f16e4bbe8e5c0e0b23bb7d
test "$(sha256sum ".github/scripts/eldion-addon210-metadata.py" | cut -d' ' -f1)" = d13822d4c18183a45871a042d704d14fb77b6fcb0c219f082ed84b0f2b3182d2
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-checkpoint.py")" = 187757cfa4b450d869220eb35c11fb7e831c90c8
test "$(sha256sum ".github/scripts/eldion-addon210-checkpoint.py" | cut -d' ' -f1)" = 6dd036961318094289f7dbba0e084080148c4f5fbbd3e2f3c3e987a70b6d1b79
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-checkpoint-source.py")" = de59f5d5decbdf196797ce30952f27bee344edf9
test "$(sha256sum ".github/scripts/eldion-addon210-checkpoint-source.py" | cut -d' ' -f1)" = 1ac63a3b2e82f3c0c2a4b2b5b5dbd4b8b59e87fdfafe0bb70dab6b5aefd371a0
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-inputs.py")" = ae7daf06627f4cbb9a2ab452bd74a75987c0be87
test "$(sha256sum ".github/scripts/eldion-addon210-inputs.py" | cut -d' ' -f1)" = ccb13a5e2df26ba90b2bfc8ac1cc9a6a89e8d5ce5433d3f79df565875689b7ec
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-result.py")" = dfa8648a71204eb23e5ac8040dee5467d6ada806
test "$(sha256sum ".github/scripts/eldion-addon210-result.py" | cut -d' ' -f1)" = e311b71027d63244f10e5604ce84978603e6a000979b91edfb390d7e1c4d32a8
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-mounts.py")" = 8c6fcd40b9e27584e0ae004f49acf81b46a6ac6b
test "$(sha256sum ".github/scripts/eldion-addon210-mounts.py" | cut -d' ' -f1)" = f3d48781ea8330aaa29e16056b94e330da8d79c34d77f2ec8e4433b5b9f248d4
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-driver.sh")" = fabc7546d400f205281e30d87e1da9d223cd9ba5
test "$(sha256sum ".github/scripts/eldion-addon210-driver.sh" | cut -d' ' -f1)" = c4096a1f5c304422bfe45079008445c248e52becc2062a911c2a8c8489751483
test "$(git rev-parse "HEAD:.github/scripts/eldion-addon210-supervise.py")" = 76c75092898c3e3c998c38fdf1aa2a8dd00a7fab
test "$(sha256sum ".github/scripts/eldion-addon210-supervise.py" | cut -d' ' -f1)" = 1de8ec0cc45e72b6274f4a17382322ec53cc90ea046a14eb9b807d7700483592
ADDON210_METADATA_TOKEN="$addon210_metadata" python3 -I -S -B .github/scripts/eldion-addon210-metadata.py
unset addon210_metadata
git fetch --no-tags --depth=1 origin 16c012aee6f08ceb72baeff468714ea60ec4e0c5 24b6114550c08b0e699aaa764e7b5c57da5a69b2 >/dev/null 2>&1
test "$(git rev-parse 16c012aee6f08ceb72baeff468714ea60ec4e0c5:.github/workflows/eldion-full-recovery-check.yml)" = e694121ff98526b4aa9c2992692b52f8ee58d83b
test "$(git diff --name-only 16c012aee6f08ceb72baeff468714ea60ec4e0c5 HEAD)" = "$(printf '%s\n' .github/scripts/eldion-addon210-checkpoint-source.py .github/scripts/eldion-addon210-checkpoint.py .github/scripts/eldion-addon210-driver.sh .github/scripts/eldion-addon210-entry.sh .github/scripts/eldion-addon210-inputs.py .github/scripts/eldion-addon210-metadata.py .github/scripts/eldion-addon210-mounts.py .github/scripts/eldion-addon210-result.py .github/scripts/eldion-addon210-supervise.py .github/workflows/eldion-full-recovery-check.yml)"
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
