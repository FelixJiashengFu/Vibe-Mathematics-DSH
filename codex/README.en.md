# Vibe Mathematics in Codex

[中文](README.md) · [Project home](../README.en.md)

Run V2–V5 and VMU in a local Codex project. The main conversation acts as the office. Each solver, reviewer and resident gets an independent Codex thread. The original presets own scheduling, votes, records, verification and paper preparation.

## Installation

Use a signed-in Codex CLI, Git, and Node.js 22.19 or later on the 22.x line, or Node 24+. The desktop app also needs `node` and `codex` on the local MCP server’s PATH. Check `codex login status` to confirm which account will run the members.

```sh
codex plugin marketplace add https://github.com/FelixJiashengFu/Vibe-Mathematics-DSH.git
codex plugin add vibe-math@vibe-math
codex mcp get vibe_math
```

Open a new local Codex thread and ask it to “Use Vibe Mathematics to call vibe_doctor. List the presets, execution mode and CLI path without creating a project or starting research.”

Expect `v2`, `v3`, `v4`, `v5`, `vmu`, `vmu-member` and `execMode=off`. If the CLI path is missing, set `VIBE_MATH_CODEX` to the absolute path of the executable in the environment that launches the client. Restart and check again. The local CLI manages authentication. The plugin needs no DeepSeek key.

Desktop and interactive CLI sessions can present MCP approval prompts. Non-interactive `codex exec` can cancel calls that require confirmation. For automation, limit permissions to the specific tools needed using [OpenAI's installed server policy](https://developers.openai.com/plugins/build/plugins#configure-installed-server-policy). Approval for `vibe_call` covers many operations, including project changes and starting research.

## Choose a preset

| Preset | Best for | First tools |
|---|---|---|
| V2 | Probability-driven scheduling and JSON problems | `vibe_math_new_project` and `vibe_math_add_problem` |
| V3 | A planner, Markdown proofs and reusable methods | Same as V2, plus `vibe_math_plan` |
| V4 | Self-organizing residents and consensus | `vibe_v4_configure` and `vibe_v4_start` |
| V5 | A chair, task assignments and a voting quorum | `vibe_v5_configure`, `vibe_v5_set` and `vibe_v5_start` |
| VMU | Configurable packs, governance and verification | `vibe_vmu_status`, `vibe_catalog` and `vibe_vmu_turn` |
| VMU member | Inspect a restricted participant’s research tools | `vmu-member`. Use `vmu` for the office. |

**Try a new proof**

> Use $vibe-math:vibe-math V3 in a dedicated directory under this project. Prove that the first n odd numbers sum to n². Use up to 12 member turns and 3 concurrent workers. Show the method library, the reviews and any remaining objections.

**Try an institute**

> Use V5 with a chair and two researchers. Give them at most 15 turns to prove that every eigenvalue of a real symmetric matrix is real. Distinguish the vote from any Lean checks.

**Check an existing project**

> Reopen my VMU research directory with the v5r pack. Only report the roster, task board and open questions. Do not start any turns.

### Usage and costs

The default `maxTurns=0` allows status checks and setup without worker requests. Starting or continuing a member uses one turn on the local Codex account or configured provider. A member turn may contain several model or tool requests. A turn budget does not cap tokens or cost. Inspect the job before granting extra turns or resuming a paused scheduler.

## Tool examples

Use an existing dedicated absolute directory inside the user's project. Replace `ID` with the actual ID returned by `vibe_open`. Each line is a separate MCP call.

```text
vibe_open     {"workspace":"/absolute/path/to/research","preset":"v3","session":"odd-sum","maxTurns":12,"parallel":3}
vibe_catalog  {"session":"ID","guidance":true}
vibe_call     {"session":"ID","tool":"vibe_math_new_project","args":{"name":"odd-sum"}}
vibe_call     {"session":"ID","tool":"vibe_math_add_problem","args":{"id":"q1","description":"Prove that the first n odd numbers sum to n²."}}
vibe_call     {"session":"ID","tool":"vibe_math_start"}
vibe_events   {"session":"ID","after":0,"waitMs":10000}
vibe_command  {"session":"ID","line":"/vibe status"}
vibe_call     {"session":"ID","tool":"vibe_math_report"}
```

Use the last `cursor` as `after` on the next poll. The event buffer holds the latest 256 entries. When a call returns `pending` and `job`, poll `vibe_result` for that operation. For large responses concatenate `text` pages using `offset=next` until `next` is null and parse the complete JSON. Resubmitting a write can duplicate it.

```text
vibe_result   {"session":"ID","job":"JOB","waitMs":20000}
vibe_catalog  {"session":"ID","query":"lean"}
vibe_catalog  {"session":"ID","tool":"vibe_math_lean_run"}
vibe_budget   {"session":"ID","turns":4}
vibe_call     {"session":"ID","tool":"vibe_math_pause"}
vibe_close    {"session":"ID"}
```

V2 and V3 share tool names. The session determines which implementation runs. Pass classic command lines such as `/vibe status`, `/v4 status` and `/v5 status` to `vibe_command`. They are not native Codex slash commands.

### VMU

```text
vibe_open     {"workspace":"/absolute/path/to/institute","preset":"vmu","packs":["v5r"],"maxTurns":6,"settings":{"vmu.turn.objective":"Prove that every eigenvalue of a real symmetric matrix is real."}}
vibe_call     {"session":"ID","tool":"vibe_vmu_status"}
vibe_call     {"session":"ID","tool":"vibe_v5_configure","args":{"project":"spectral","problem":"Prove that every eigenvalue of a real symmetric matrix is real."}}
vibe_call     {"session":"ID","tool":"vibe_v5_start","args":{"academician":true,"researcherCount":2}}
vibe_call     {"session":"ID","tool":"vibe_vmu_turn","args":{"op":"step"}}
vibe_call     {"session":"ID","tool":"vibe_v5_report"}
```

A `step` advances one member. For a bounded series use `drive` with `rounds`. Omit `packs` for a bare framework, or select shipped packs from `institute-min`, `research-core`, `v3`, `v3-core`, `v5r` and `example-data`. The applied ID for `v5r` is `v5r-core`. Pass dotted `vmu.*` keys in `settings`. The host controls path, safety and child-seat settings. Only bundled packs can be selected. Check the live schema for each pack before supplying arguments.

A setting marked `THIS PROCESS ONLY` expires at shutdown. Repeat the original `settings` on open, including the objective. Check `vibe_vmu_control` with `{"action":"status"}` before resuming. A restored roster can already have a running controller. Only a paused controller needs a resume call. A running controller is ready for the next requested step.

## Storage and recovery

To inspect an existing V5 institute, pass its `project` and `institute` names to `vibe_open`. This selects its saved state without reconfiguring it. Codex remembers the last successful V5 configuration for each session key.

- Use a dedicated directory. Classic state lives under `VibeMath/`. VMU uses `vmu/` and the research workspace. Opening a deployment can initialize state and lock files.
- One Codex deployment owns each data directory at a time. Before switching from DSH to Codex or back, pause, let work settle, close the old session and back up the project. The two hosts have independent locks. Avoid concurrent writers.
- Reopen the same workspace with the same preset, session key and packs. Inspect status, select the stored project or institute and use its resume tool. Choose model and provider IDs configured in Codex. Preset state survives restarts. The live member conversation is ephemeral.
- `vibe_close` cancels remaining members. Let reviews and compiler jobs settle before closing. Read reports and failures through `vibe_events`. Check the actual research files and preset reports for the final outcome. The plugin does not run as a daemon after Codex exits.

## External programs

`VIBE_MATH_EXEC=off` is the default. The research tools can manage files, debate, vote and draft proofs without a compiler. Install the desired executables on PATH. In a trusted project start a new local client as follows.

```sh
VIBE_MATH_EXEC=sandbox codex
```

Confirm the mode with `vibe_doctor`, then run a `math_computation` probe or a small calculation. The sandbox option uses `codex sandbox -P :workspace` and depends on platform support and local policy. The optional `trusted` mode executes local commands with your account’s permissions. Use it only with trusted code and data. MCP arguments cannot change this policy. Poll asynchronous Lean jobs with the corresponding `*_lean_job` tool and check the compiler exit code. Separate the vote, numerical evidence, machine checking and fidelity to the original statement.

## Updates and verification

```sh
codex plugin marketplace upgrade vibe-math
codex plugin add vibe-math@vibe-math
codex mcp get vibe_math
```

Run `node --test codex/test/*.test.mjs` from a checkout with Python 3 and the Codex CLI. Tests install the plugin in disposable homes. A local loopback provider supplies scripted model replies, so the tests need no online model credentials. With Lean installed, run `VIBE_TEST_LEAN=1 VIBE_TEST_EXEC=sandbox node --test codex/test/research.test.mjs`. These checks exercise the runtime, tools, storage and compiler interfaces. They do not evaluate model performance on research problems.
