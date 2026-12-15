# dsh-vibe-math 2.9.0 — Release notes

[中文](./RELEASE-NOTES-2.9.0.md) · [Download the package](https://github.com/FelixJiashengFu/Vibe-Mathematics-DSH/releases/download/v2.9.0/dsh-vibe-math-2.9.0.tgz) · [Installation guide](../../README.en.md#install-or-upgrade)

## Overview

This is the first independent release maintained by FelixJiashengFu. It supports DSH `0.3.0-rc.1` and `0.3.0-rc.2`. The original [ChongCyrus/Vibe-Mathematics](https://github.com/ChongCyrus/Vibe-Mathematics) is licensed under MIT, © 2026 ChongCyrus.

## Added

One package includes the four classic presets from upstream [v2.8.5](https://github.com/ChongCyrus/Vibe-Mathematics/tree/v2.8.5) and both VMU seats from [main at e4afda59](https://github.com/ChongCyrus/Vibe-Mathematics/tree/e4afda59f865f16c180052f74870304b646dfefc). The classic presets retain probability scheduling in v2, the planner and Markdown knowledge base in v3, self-organising residents in v4 and the institute with a chair and voting members in v5.

## Changed

The package name `dsh-vibe-math` and original preset IDs stay the same. This distribution ships through GitHub Releases in this repository. Resolving the same package name on npm selects upstream.

## Fixed

Both DSH engine declarations and the optional `@deepseek-ai/dsh-base` peer now agree. The previous `<0.3.0-0` ceiling caused the host to disable the plugin. Subagent startup supports the newer `startActivation` API and keeps the previous path for older hosts.

The classic prompts now use workspace-relative paths so an unavailable template variable cannot block the first turn. Child agents receive their tool restrictions and persona at creation. VMU now supports the updated descendant, tool visibility and PTC registry APIs.

## Compatibility & Migration

- The declared upstream `0.1.x` and `0.2.x` ranges remain available, including `0.2.1-rc.2`. See `package.json` for exact bounds.
- Upgrade in the existing profile and keep your sessions and project directories. Back up local changes to managed presets before upgrading. Restart DSH and resume with the original preset and workspace.
- Use the built-in plugin manager on Desktop. The app reserves the `desktop` profile. CLI users can follow the `web` example in the installation guide.

## Known Limitations

The directory installer manages five directories. The sixth ID, `vibe-math-vmu-member`, is a restricted VMU child seat that requires composition rows. Classic projects do not automatically convert to VMU projects.

## Verification

From the source checkout, check the declared ranges, the installer’s version decisions and the generated preset list.

```sh
node tests/audit-market-metadata.test.mjs
node tests/audit-installer-compat.test.mjs
node scripts/build-preset-rows.mjs --check
```

After restarting DSH 0.3, check that version 2.9.0 is enabled in the target profile. Open a new session and check registration of v2 through v5 and both VMU seats. Select the VMU framework seat and ask the agent to inspect the settings using `vibe_vmu_status`.

The repository's 'scripts/ci/dsh-smoke.mjs' installs the packed plugin in a disposable profile and checks first turns and visible tools for all six presets with a local model adapter. This test does not assess mathematical quality or external proof engines.

## Dependencies

Node.js `^22.19.0 || >=24.0.0` and, for CLI installation, `pnpm`. DSH supplies model access. Lean verification requires Lean 4 and PDF compilation requires a LaTeX engine.
