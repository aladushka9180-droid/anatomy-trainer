# Sourced after capture/unexport/unset of two workflow values only.
set +x
set -euo pipefail
umask 077
test -z "${KMSG+x}${MMSG+x}"
test -n "$messages_backup"; test -n "$messages_metadata"
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
test "$(git cat-file commit HEAD | sed -n '/^$/q; s/^parent //p')" = dfa77d634137b389abb8c85c487a2580fe8ba99b
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-metadata.py")" = a814bbbdd22e885b44a097f9659e4b68936d3e7e
test "$(sha256sum ".github/scripts/eldion-messages-metadata.py" | cut -d' ' -f1)" = 4dc51bd800311db288fe036c8212e1985f12da9598edfc5b6dab6a394ff084e6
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
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-driver.sh")" = c80aac404e21f47bb9f2c6898854f296a846d83e
test "$(sha256sum ".github/scripts/eldion-messages-driver.sh" | cut -d' ' -f1)" = 4a0c27eae39b0c8e0f7f0c344f25e7e89464ab08ccfbc1b888b2fe33f28114c1
test "$(git rev-parse "HEAD:.github/scripts/eldion-messages-supervise.py")" = 13aabaae7c40c9fa38eba6b7de5cf8a4b9a5bba9
test "$(sha256sum ".github/scripts/eldion-messages-supervise.py" | cut -d' ' -f1)" = 45708127dfddbfa7946c73efad1efaec243f946b7d3b44c918c9f7010b71d5bd
MESSAGES_METADATA_TOKEN="$messages_metadata" python3 -I -S -B .github/scripts/eldion-messages-metadata.py
unset messages_metadata
git fetch --no-tags --depth=1 origin dfa77d634137b389abb8c85c487a2580fe8ba99b d868fd2f9959287e8309816b4484460750765ed2 c188090c835e7378616023686e1470155942ec49 >/dev/null 2>&1
test "$(git rev-parse dfa77d634137b389abb8c85c487a2580fe8ba99b:.github/workflows/eldion-full-recovery-check.yml)" = eb4f170bfbd4170164ec26b32d1ccac2116a0737
test "$(git diff --name-only dfa77d634137b389abb8c85c487a2580fe8ba99b HEAD)" = "$(printf '%s\n' .github/scripts/eldion-messages-driver.sh .github/scripts/eldion-messages-entry.sh .github/scripts/eldion-messages-metadata.py .github/scripts/eldion-messages-supervise.py .github/workflows/eldion-full-recovery-check.yml)"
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
