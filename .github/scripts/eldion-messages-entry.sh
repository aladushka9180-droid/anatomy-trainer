# Sourced after capture/unexport/unset of two workflow values only.
set +x
set -euo pipefail
umask 077
test -z "${KMSG+x}${MMSG+x}"
test -n "$messages_backup"; test -n "$messages_metadata"
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
test "$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p')" = 7ef46cdd9288a91749aa45d88782647ae367a558
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-metadata.py")" = 269eee4d47e4ffe65525d522903c89d593131378
test "$(sha256sum ".github/scripts/eldion-messages-metadata.py" | cut -d' ' -f1)" = aaafaa08e240e4cdbee145762ffdc9a7bf428071e55bf21c99b59c3257c09ecc
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-checkpoint.py")" = 14a4ede3e00bc82606441e02dbf25c90fa192652
test "$(sha256sum ".github/scripts/eldion-messages-checkpoint.py" | cut -d' ' -f1)" = 83d0edf8c9896ba439a07cd1d7ad69973e5ba1fe543714a3daa541f677b96563
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-checkpoint-source.py")" = de59f5d5decbdf196797ce30952f27bee344edf9
test "$(sha256sum ".github/scripts/eldion-messages-checkpoint-source.py" | cut -d' ' -f1)" = 1ac63a3b2e82f3c0c2a4b2b5b5dbd4b8b59e87fdfafe0bb70dab6b5aefd371a0
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-mounts.py")" = bb42ef562ec1b40d8b312dcc1741ef8f4977db0d
test "$(sha256sum ".github/scripts/eldion-messages-mounts.py" | cut -d' ' -f1)" = 925dbd08f023454e572d1b868e83914b07081153e3fa38b0ee1b97e239051f3b
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-inner.sh")" = e960f541db04c00160707624257125fd50540d57
test "$(sha256sum ".github/scripts/eldion-messages-inner.sh" | cut -d' ' -f1)" = 46f58df1788c55bc1e2aaec94be54643275ef9da8dd01d668585236c6d7e3f15
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-post.py")" = 942fbe23c028fa741bc3ffb4c0ab14abf2b5e944
test "$(sha256sum ".github/scripts/eldion-messages-post.py" | cut -d' ' -f1)" = 0c2120ff5d3c63075c83294cf55d71dbfb1e314197f204b932fc54d57fcde4ed
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-inputs.py")" = dd14f98157be650313b0305bde6b36bd03f0f599
test "$(sha256sum ".github/scripts/eldion-messages-inputs.py" | cut -d' ' -f1)" = 92b31de264199a63d3efcdd5c1450671618a9850e92fce3bbc11627c57eb535f
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-driver.sh")" = 0a65dec7f2022d1d859258fab14cb4c96819990d
test "$(sha256sum ".github/scripts/eldion-messages-driver.sh" | cut -d' ' -f1)" = 2b246c13446ea2a5045b7eedda5ff2226ce3a45e80c6b569438ffa70391d0e48
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-supervise.py")" = e20ba5d03e41b1fdb51abdc6720641a8c9bf7677
test "$(sha256sum ".github/scripts/eldion-messages-supervise.py" | cut -d' ' -f1)" = 1c79fa8da921c2366cb5cb90edef57e77ad7a614c3166d739c210da6a3bde320
MESSAGES_METADATA_TOKEN="$messages_metadata" python3 -I -S -B .github/scripts/eldion-messages-metadata.py
unset messages_metadata
git fetch --no-tags --depth=1 origin 7ef46cdd9288a91749aa45d88782647ae367a558 d868fd2f9959287e8309816b4484460750765ed2 c188090c835e7378616023686e1470155942ec49 >/dev/null 2>&1
test "$(git rev-parse 7ef46cdd9288a91749aa45d88782647ae367a558:.github/workflows/eldion-full-recovery-check.yml)" = c3ac64df567240b8c30b1f5563e19f4a01e54184
test "$(git diff --name-only 7ef46cdd9288a91749aa45d88782647ae367a558 HEAD)" = "$(printf '%s\n' .github/scripts/eldion-messages-checkpoint-source.py .github/scripts/eldion-messages-checkpoint.py .github/scripts/eldion-messages-driver.sh .github/scripts/eldion-messages-entry.sh .github/scripts/eldion-messages-inner.sh .github/scripts/eldion-messages-inputs.py .github/scripts/eldion-messages-metadata.py .github/scripts/eldion-messages-mounts.py .github/scripts/eldion-messages-post.py .github/scripts/eldion-messages-supervise.py .github/workflows/eldion-full-recovery-check.yml)"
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
