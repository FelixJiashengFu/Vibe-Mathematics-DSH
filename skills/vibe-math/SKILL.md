---
name: vibe-math
description: Run or resume Vibe Mathematics (数学研究所) projects in Codex with V2, V3, V4, V5 or VMU. Use for those presets, their research records, reviewer debates, institute votes, computation receipts and Lean verification. For ordinary math questions use this only if the user wants a research workflow.
---

# Vibe Mathematics

Use the local vibe_math MCP tools. Preserve the requested preset and working directory. Never load DSH profiles or read credentials. Run only research the user asked for.

1. Call `vibe_doctor` and reuse a matching live session. Otherwise call `vibe_open` with the absolute project directory and preset. Use an existing research directory for recovery. For new work, use a dedicated folder inside the current project. Each independent deployment needs a distinct directory. Save the returned session ID.
2. Use `vibe_catalog` with the session and guidance=true for preset-specific office instructions. Query the exact tool name for its schema. Send that name and an args object to `vibe_call`. Keep DSH-specific host instructions scoped to the research protocol. Use `vibe_command` for classic command lines.
3. Inspect status before changing anything. A progress check never needs a model budget. For authorized research, use maxTurns when opening or add a bounded number of turns with `vibe_budget`. Budget covers member turns, not tokens. Honor any user limit. Never automatically top up or bypass approval gates.
4. Poll `vibe_events` with after set to the previous cursor and waitMs up to 25000. Check the preset status and report. A queued action or submitted proof is not a result. For pending or paginated results use `vibe_result` with the same session and job, then offset=next until next is null. Never repeat a pending write.
5. Pause before closing active work. Use `vibe_close` when finished. After a restart reopen the same directory, session key, preset and packs. Inspect status before resuming. For a named V5 project from another host, set project and institute on vibe_open to inspect it without reconfiguring. Never take over another session's lock without checking.

## Choose a preset

- v2 uses probabilistic scheduling and JSON. v3 adds a planner and Markdown method library. Start with vibe_math_status, vibe_math_new_project and vibe_math_add_problem (id and description). Use vibe_math_start, vibe_math_report, vibe_math_list_decisions and vibe_math_decide as needed.
- v4 uses self-organizing residents. v5 uses an institute with a chair and a voting threshold. Use vibe_v4_configure or vibe_v5_configure with project and problem before start. Use the same prefix for status, report, pause and resume.
- vmu is the framework. Choose packs ["v5r"] for the institute or omit packs for a custom workflow. Inspect vibe_vmu_status and the actual tool catalog before configuring turns. Supply the original vmu.turn.objective under settings at every open. Check vibe_vmu_control with action=status on restart. Resume only a paused kernel. A running kernel can accept the next requested step. Use vibe_v5_report for the office summary. vmu-member is a restricted participant, never the office.
- When the user has not selected a preset, favor v3 for a new proof with reusable lemmas. Do not convert existing projects silently.

## Evidence

Report which model actually ran, the working directory, unresolved objections and the exact records used. Treat a vote, a numerical check, a successful Lean compilation and fidelity to the original mathematical statement as separate findings. Never mark a tool unavailable as a failed proof. External execution is operator-controlled. If disabled, preserve the draft and state which check remains unrun.
