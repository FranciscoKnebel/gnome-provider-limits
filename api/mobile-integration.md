# Mobile integration and rollback

This is a rehearsal for maintainers. Integration, extension publication and
Android publication each need explicit approval. The commands below only
inspect revisions or run local checks.

## Before integration

1. Record the current `origin/main`, the integration branch
   `feat/mobile-remote-monitoring`, the reviewed tip and its tree ID.
   Check every base and head again on GitHub. Resolve drafts, outstanding
   reviews and failing checks with their owners. A skipped deployment job
   is expected on pull requests.
2. Review the [implementation evidence](mobile-review.md) and the
   [physical checks](mobile-e2e.md#remaining-validation). With private
   repository access, verify that the proposed tree pins the `docs`
   submodule to the merged ADR-0025 and Mobile plan at `b04c1e6`.
3. Agree on the disposition of each open criterion in #103, #104, #114,
   #124, #127, #128, #129 and #184. Keep unresolved issues open. Check
   closing references again on the final pull request. Review #167 for the
   Android release workflow and #174 for the implementation review. Keep
   production artifact verification and publication in #128 and final
   security and privacy approval in #129.

## Integration order

The December 14 rehearsal started with both branches at `c40f5ea`.
The following order follows the base relationships. The landing page
belongs after #213.

1. #143, #144, #145, #146, #147, #148, #149, #150, #151, #152 and #153.
2. #155, #156, #158, #159, #160, #161, #162, #163, #164, #165 and #166.
3. #167, #174, #190, #196, #199, #200, #204, #205 and #207.
4. #208, #209, #210, #211, #212, #213, #202, #214, #215 and #216.
5. #217 includes the large text fixes and physical LG checks.

After approval, integrate from the bottom up into the integration branch.
Retarget each next layer to that branch after its parent lands. Preserve
intermediate ancestry with merge commits. Retain the source branches until
all dependents have been retargeted. Stop if a diff reintroduces earlier
changes, GitHub dismisses a review, a check fails or a base changes.

The December 22 rebase carried the LG evidence commit `6cf7fa1` from
#166 into #167 and every later branch. The original #190 had already
incorporated those measurements. Verify that #166 is an ancestor of
#167 and that the LG trial appears once in `api/mobile-e2e.md`.
Rehearse again if any head moves.

Use a final pull request from the integration branch to `main`. Review
the entire diff, compare its proposed tree to the reviewed tree, run CI
again and obtain explicit authorization before merging. A push to `main`
also runs the Pages deployment after coverage succeeds. Verify the custom
domain, preview links, assets and coverage badge after deployment.

## Rehearsal checks

Use a fresh checkout with the [development prerequisites](../AGENTS.md#prerequisites),
GJS, a display and the [Android build tools](../android/README.md#build-and-test).
Use the API contract dependencies from the CI workflow.

```sh
git rev-parse 'HEAD^{tree}'
git diff --check origin/main...HEAD
npm ci
npm run check:all
npm run test:api-contract
npm run pack
cd android
./gradlew clean lintDebug testDebugUnitTest assembleDebug assembleDebugAndroidTest
```

Inspect the output for skipped suites. Repeat the widget checks at the
minimum sizes with large text on both sides of Android 12, including
[legacy paging](../android/README.md#test-the-next-button-through-the-android-widget-service).
Recheck opt-in, pairing, authenticated reads, revocation and listener
shutdown on a disposable profile. A Mobile read must never trigger a
Provider Refresh.

## Rollback

- Before integration into `main`, stop at the first bad layer. Preserve
  both heads and investigate on a separate branch.
- After integration, turn off the Mobile server in preferences and verify
  the socket has closed. Revoke affected devices before downgrade if a
  credential may have been exposed. Disabling alone preserves pairings.
- Prepare a revert pull request against the actual integration commit.
  For a merge commit verify which parent represents the prior mainline
  before selecting it. For multiple commits revert newest first. Compare
  the tree with the recorded baseline, preserving unrelated later changes.
  Recheck packaging, schema compilation, Shell startup and Pages. Request
  approval for the revert. Never reset the shared branch.
- For a distributed Android build, stop distribution of the affected
  artifact. Prepare a corrected build with a higher version code and
  the same trusted signer. Preserve local data and widget bindings. Do
  not uninstall, clear app data or attempt an in-place downgrade.

## Publication

Review the [GNOME release notes](gnome-release.md) and publish the extension
only with separate approval. For Android, verify the four repository
[signing secrets](../android/README.md#release-and-install), protected key
backup, version code and signing identity before requesting approval.
The `android-vMAJOR.MINOR.PATCH` tag must point to a commit reachable from
`main`. Pushing it starts a workflow that can publish a release.

Verify the downloaded APK and checksum with the
[artifact checker](../android/README.md#verify-a-download-or-upgrade).
Test clean installation and QR pairing, then a compatible signed upgrade
on a device with the prior trusted build. Record the signer, version,
checksum and results on #128. A separately signed local test installation
cannot establish production upgrade compatibility.
