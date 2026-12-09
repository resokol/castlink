# Project instructions


## Workstation project storage policy (owner decision, 2026-12-05)

This owner decision supersedes all earlier local storage-location instructions for these four projects.

Applies to CastLink, DeadlockHUD, DeadlockPOV and DeadlockSTAT on this PC.
Canonical project roots: D:\CastLink, D:\DeadlockHUD, D:\DeadlockPOV, D:\DeadlockSTAT.
Store all project source, worktrees, artifacts, tests, logs, downloads, scratch files, and project-specific caches under the corresponding project root. Do not create new project directories in C:\Temp, C:\tmp, C:\, or the root of D:\. D:\GitHub legacy paths are compatibility junctions, not destinations for new scattered project folders.

- Reuse the primary source repository or one existing worktree. The three Deadlock products share source where practical; do not clone or duplicate dependencies for every release.
- Use one shared build environment per project, one Work directory, and a Temp directory. Set TEMP and TMP to the project's Temp directory for each build/agent process; set tool-specific caches on D:. Do not change global Windows TEMP for unrelated apps.
- Keep current work, one verified previous stable rollback package where necessary, unique unpushed commits and patches, essential configuration/credentials (private), databases, user assets, and small release manifests/test summaries. Reuse shared dependency stores.
- After every task/release, remove disposable builds, transport chunks, duplicate archives, temporary profiles, logs that are not needed for diagnosis, and disposable QA WSL/VM instances when verified unused. Do not keep full per-version workspaces. Prefer remote Git history and published release assets for reproducible outputs.
- Verify remote ancestry and uncommitted/untracked/ignored user data before deleting a repository. Never delete active work, live runtime data, the only backup, unique source, private historical archives that cannot be reproduced, or registered VM/WSL data without verifying purpose and inactivity. Preserve compatibility links while existing scripts require them.
- No automatic hourly console cleanup tasks. Use explicit cleanup at the end of builds; if background housekeeping is ever needed, require a genuinely windowless launcher and test it.
- Before a large download/build, check free space. If it would leave less than 20 GiB on C: or 100 GiB on D:, stop and clean reproducible project artifacts first. Do not fill the user's computer with duplicate build data.

## Build workstation entry points (2026-12-09)

- On DESKTOP-J85GSE8, use D:\DeadlockHUD\Work\shared-source as the shared Deadlock source checkout and D:\CastLink\Source as the CastLink checkout. Reuse existing verified tooling and do not create per-version clones. If a checkout contains unique work, preserve it rather than resetting it.
- Before downloading or running any build command (including manually assembled PowerShell commands), resolve the working, output, cache, and transport destinations. A bare D:\DL-* or project directory outside the canonical roots is forbidden even for a one-off release.
- Write published installers into the corresponding project's Releases directory, retain current and one known rollback package, and remove generated staging directories after validation. Keep test evidence and unique local commits/patches, not duplicate source checkouts.
- A task is not complete until a root-directory check confirms that it created no new real project folders in D:\ or C:\. Do not add recurring cleanup jobs, delete unrelated files, or remove compatibility junctions without checking their consumers.
