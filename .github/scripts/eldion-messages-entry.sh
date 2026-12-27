# Sourced after capture/unexport/unset of two workflow values only.
set +x
set -euo pipefail
umask 077
test -z "${KMSG+x}${MMSG+x}"
test -n "$messages_backup"; test -n "$messages_metadata"
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
test "$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p')" = 494ac1414c28ae21ff059046231e1c5a3ea5bf8a
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-metadata.py")" = 590eb789e96bfc9f1fe41b90558d1b1a70d64c80
test "$(sha256sum ".github/scripts/eldion-messages-metadata.py" | cut -d' ' -f1)" = d8c4b9726367e97ecfd14bc56f2bbe84ff811dfadef73da6419d875c3c26e5b5
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-checkpoint.py")" = 14a4ede3e00bc82606441e02dbf25c90fa192652
test "$(sha256sum ".github/scripts/eldion-messages-checkpoint.py" | cut -d' ' -f1)" = 83d0edf8c9896ba439a07cd1d7ad69973e5ba1fe543714a3daa541f677b96563
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-checkpoint-source.py")" = de59f5d5decbdf196797ce30952f27bee344edf9
test "$(sha256sum ".github/scripts/eldion-messages-checkpoint-source.py" | cut -d' ' -f1)" = 1ac63a3b2e82f3c0c2a4b2b5b5dbd4b8b59e87fdfafe0bb70dab6b5aefd371a0
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-mounts.py")" = bb42ef562ec1b40d8b312dcc1741ef8f4977db0d
test "$(sha256sum ".github/scripts/eldion-messages-mounts.py" | cut -d' ' -f1)" = 925dbd08f023454e572d1b868e83914b07081153e3fa38b0ee1b97e239051f3b
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-inner.sh")" = 351ba136674e82dfd0fcfb31959b5af7e4653d2d
test "$(sha256sum ".github/scripts/eldion-messages-inner.sh" | cut -d' ' -f1)" = 01759241e7cf00de6421324578d83ad71932ebc484a8b49cb4c37ae38fc26c8d
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-post.py")" = 942fbe23c028fa741bc3ffb4c0ab14abf2b5e944
test "$(sha256sum ".github/scripts/eldion-messages-post.py" | cut -d' ' -f1)" = 0c2120ff5d3c63075c83294cf55d71dbfb1e314197f204b932fc54d57fcde4ed
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-inputs.py")" = bb6ec86b7610f718718c8d460d0cf50693be312b
test "$(sha256sum ".github/scripts/eldion-messages-inputs.py" | cut -d' ' -f1)" = a598ab0ff82dd4912e0e130ddc6014987aa6e9fc66307d62f02aede87fd0a014
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-driver.sh")" = b6b2a7714cb7723ea8c200efa8e0c3e5718130e7
test "$(sha256sum ".github/scripts/eldion-messages-driver.sh" | cut -d' ' -f1)" = 114c9f4f37470349bf043b4f9adb041d7d4e672abc863426e9151d5ad97bceb3
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-supervise.py")" = d575e23e59b9f604c35ccd541280963c9a9a8255
test "$(sha256sum ".github/scripts/eldion-messages-supervise.py" | cut -d' ' -f1)" = dc8bfb445d769ca2c61b372f24184e17cf70ed70820e9914ac5e10ca0fdd4f63
MESSAGES_METADATA_TOKEN="$messages_metadata" python3 -I -S -B .github/scripts/eldion-messages-metadata.py
unset messages_metadata
git fetch --no-tags --depth=1 origin 494ac1414c28ae21ff059046231e1c5a3ea5bf8a d868fd2f9959287e8309816b4484460750765ed2 c188090c835e7378616023686e1470155942ec49 >/dev/null 2>&1
test "$(git rev-parse 494ac1414c28ae21ff059046231e1c5a3ea5bf8a:.github/workflows/eldion-full-recovery-check.yml)" = 47c78a276d22d66405581cd6f6f1c0bcfff3e44b
test "$(git diff --name-only 494ac1414c28ae21ff059046231e1c5a3ea5bf8a HEAD)" = "$(printf '%s\n' .github/scripts/eldion-messages-entry.sh .github/scripts/eldion-messages-inner.sh .github/scripts/eldion-messages-inputs.py .github/scripts/eldion-messages-metadata.py .github/scripts/eldion-messages-supervise.py .github/workflows/eldion-full-recovery-check.yml)"
test "$(git rev-parse d868fd2f9959287e8309816b4484460750765ed2:minuta-online-booking/recovery/message-support-lifecycle-candidate.sql)" = 6a034ce3de02599fcc5124df5e7ae647f7253060
test "$(git rev-parse c188090c835e7378616023686e1470155942ec49:minuta-online-booking/recovery/message-support-lifecycle-candidate.sql)" = 6a034ce3de02599fcc5124df5e7ae647f7253060
test "$(git rev-parse d868fd2f9959287e8309816b4484460750765ed2:minuta-online-booking/recovery/message-support-lifecycle-rollback.sql)" = ae2ea35373c8dbcb4af0cfe56f6de47b56224729
test "$(git rev-parse c188090c835e7378616023686e1470155942ec49:minuta-online-booking/recovery/message-support-lifecycle-rollback.sql)" = ae2ea35373c8dbcb4af0cfe56f6de47b56224729
test "$(git rev-parse d868fd2f9959287e8309816b4484460750765ed2:minuta-online-booking/recovery/message-support-lifecycle-inspect.sql)" = a9b6afe3135385d21b84f38c47c1798c6f66068d
test "$(git rev-parse c188090c835e7378616023686e1470155942ec49:minuta-online-booking/recovery/message-support-lifecycle-inspect.sql)" = a9b6afe3135385d21b84f38c47c1798c6f66068d
test "$(git rev-parse d868fd2f9959287e8309816b4484460750765ed2:minuta-online-booking/recovery/message-support-lifecycle-rehearse.psql)" = 49b66d022855579b84e841f95796d39d6a8dd06f
test "$(git rev-parse c188090c835e7378616023686e1470155942ec49:minuta-online-booking/recovery/message-support-lifecycle-rehearse.psql)" = 49b66d022855579b84e841f95796d39d6a8dd06f
owned_fd=0
backup_writer=''
finish_entry(){
 rc=$?
 trap - EXIT HUP INT TERM
 unset messages_backup messages_metadata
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
exec 4< <(printf '%s' "$messages_backup")
backup_writer=$!
owned_fd=1
unset messages_backup
env -i PATH="$PATH" HOME="$HOME" RUNNER_TEMP="$RUNNER_TEMP" GITHUB_WORKSPACE="$GITHUB_WORKSPACE" GITHUB_REPOSITORY="$GITHUB_REPOSITORY" GITHUB_REF="$GITHUB_REF" GITHUB_EVENT_NAME="$GITHUB_EVENT_NAME" GITHUB_SHA="$GITHUB_SHA" GITHUB_RUN_ID="$GITHUB_RUN_ID" GITHUB_RUN_ATTEMPT="$GITHUB_RUN_ATTEMPT" python3 -I -S -B .github/scripts/eldion-messages-supervise.py 4<&4 < /dev/null
