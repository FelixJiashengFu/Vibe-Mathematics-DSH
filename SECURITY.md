# Security Policy

## Current integration points

| Distribution | Execution boundary |
|---|---|
| DSH 2.9.0 | The DSH profile loads the package and its preset declarations. |
| Codex plugin 1.0.0 | The local Codex CLI launches a stdio MCP server. Each deployment runs in a separate Node process. |

## Reporting a vulnerability

Please **do not** open a public issue for a security problem. Use GitHub's private vulnerability
reporting on this repository (Security → Report a vulnerability), or contact the maintainer through
the profile linked from <https://github.com/FelixJiashengFu>.

Please include the affected plugin and host versions, a minimal reproduction, the impact you
believe it has, and whether you are willing to be credited.

We aim to acknowledge a report within 7 days and to ship a fix or a documented mitigation within 30
days for anything rated high or critical. If the report turns out to concern the DSH host itself
rather than this package, we will say so and point you at the right project.

## DeepSeek Harness

- **What it is.** `dsh-vibe-math` is a DeepSeek Harness plugin bundle. It ships V2–V5, VMU, a member seat and an installer. It runs **inside** the DSH host process with whatever permissions
  the user granted that host — it does not add privileges of its own.
- **No dynamic code execution.** The package contains no `eval` and no `new Function`. Its behaviour
  is fixed at install time; nothing in a session can inject code into it.
- **Filesystem.** The presets read and write only inside the session workspace (the project directory
  that DSH hands to the session) — `VibeMath/…` — through the host's `fs` service, so the host's
  sandbox policy applies there. The **installer** additionally syncs preset files for hosts it does
  not detect as using composition rows (the DSH ≤ 0.1.6 directory line) into the legacy
  `<DSH_HOME>/.agent-presets/` directory (default `~/.dsh/.agent-presets/`), including its
  `.vibe-math-installed.json` state file and `.vibe-math-backup/` copies of replaced files. That sync
  uses Node's own `fs` **inside the host process**, not the host `fs` service, so only the host's
  OS-level sandbox applies to it.
- **No network, no credentials, no telemetry.** The package itself makes no outbound requests and
  reads no secrets or tokens. Model traffic, if any, is the host's own LLM service.
- **Subprocesses.** The Lean toolchain and shell helpers are invoked only when a preset tool is
  actually called, through the host's `subprocess` service under the host's sandbox policy.
- **Prompts are data.** The preset prompts, corpora and documentation are inert text shipped with
  the package; the repository's own suites verify that model-facing text matches the implementation.

## Codex

- The MCP server accepts a project directory from Codex. Use a dedicated trusted workspace, avoid symlinks and keep secrets outside it. It can initialize state and lock files even on first inspection.
- A deployment uses Node file permissions for plugin and project reads and project writes. The parent process starts Codex App Server and routes member calls. The Node permission model is defense in depth. It cannot isolate hostile code or protect against a local process swapping paths.
- Member turns send prompts, project context and tool results to the configured Codex provider. They consume that account's quota. Member threads have a restricted research tool list and no inherited plugin, shell or MCP tools. Debug output can contain project details.
- External processes are disabled by default. Setting VIBE_MATH_EXEC to sandbox allows computation through the local Codex sandbox. Setting it to trusted allows code execution with your user's permissions. Never enable trusted mode on untrusted input. The plugin cannot change this setting through a tool call.
- A deployment lock protects against another Codex deployment using that store. DSH has its own locking rules. Pause and close one client before opening the same research data in another.

## Verifying what you install

For DSH compare the tarball against SHA256SUMS.txt in this repository's GitHub release. The npm registry name belongs to the upstream distribution. For Codex review the marketplace source, the checked-out commit and the MCP command. To pin a reviewed Git revision, pass the CLI marketplace add command its --ref option.
