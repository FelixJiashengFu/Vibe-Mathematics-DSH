# 在 Codex 中使用 Vibe Mathematics

[English](README.en.md) · [返回项目首页](../README.md)

在本机用 Codex 运行 V2–V5 和 VMU。Codex 对话承担所办的工作，负责选择项目、安排研究、查看证据和汇报。求解器、复核员和常驻成员各有独立的 Codex 线程。原预设继续负责调度、投票、归档和论文流程。

## 安装

需要本地 Codex CLI、Git 和 Node.js 22.19 以上的 22.x 或 24 以上版本。桌面版同样需要能找到 `node` 和 `codex`。先在终端确认 `codex login status` 使用的是你准备给研究员使用的账户。

```sh
codex plugin marketplace add https://github.com/FelixJiashengFu/Vibe-Mathematics-DSH.git
codex plugin add vibe-math@vibe-math
codex mcp get vibe_math
```

新开本地 Codex 对话。先发送下面这条提示词。

> 用 Vibe Mathematics 调用 vibe_doctor，列出可用预设、执行模式和 Codex CLI 路径。不要启动模型或创建项目。

应该看到 `v2`、`v3`、`v4`、`v5`、`vmu`、`vmu-member` 和默认的 `execMode=off`。如果 CLI 路径为空，先将 Codex CLI 放到宿主的 PATH，或在启动客户端前把 `VIBE_MATH_CODEX` 设为 CLI 的绝对路径。冷启动后再检查。会员登录和模型列表由本地 CLI 管理。插件不需要 DeepSeek API 密钥。

桌面版和交互式 CLI 可以逐次确认 MCP 工具调用。非交互式 `codex exec` 无法弹出确认界面，需要审批的调用可能被取消。自动化环境应按[官方插件权限说明](https://developers.openai.com/plugins/build/plugins#configure-installed-server-policy)限定允许的工具。`vibe_call` 能修改项目并启动研究，授予它的权限覆盖多项操作。

## 开始研究

| 选择 | 适合的问题 | 第一组操作 |
|---|---|---|
| V2 | 有多个待解题目，需要根据置信度排优先级 | `vibe_math_new_project`、`vibe_math_add_problem` |
| V3 | 想把证明、引理和方法库留成 Markdown | 同 V2，可用 `vibe_math_plan` 查看规划 |
| V4 | 让常驻研究员自主提出方法并讨论 | `vibe_v4_configure`、`vibe_v4_start` |
| V5 | 需要院士分工、投票和最终论文 | `vibe_v5_configure`、`vibe_v5_set`、`vibe_v5_start` |
| VMU | 自选 pack、议事规则和验证流程 | `vibe_vmu_status`、`vibe_catalog`、`vibe_vmu_turn` |
| VMU 成员席 | 核对受限成员可用的研究工具 | `vmu-member`。管理研究所用 `vmu` |

**可以直接发给 Codex**

> 用 $vibe-math:vibe-math 的 V3，在当前项目下新建一个专用目录，证明前 n 个奇数之和等于 n²。允许 12 个成员回合，最多 3 个同时运行。给我看方法库、复核意见和剩余疑点。

> 用 V5 建立一个研究所，设置 1 位院士、2 位研究员，讨论实对称矩阵的特征值为何都是实数。最多执行 15 个成员回合。汇报时区分成员共识与 Lean 验证。

> 打开已有的 VMU 研究目录，使用上次的 v5r pack。只查当前成员、任务板和未决事项，不开始新回合。

**预算与计费**　默认 `maxTurns=0`，查询状态、整理资料和配置项目都不需要成员调用。研究会占用本机 Codex 账户或指定 provider 的额度。每次启动或唤醒成员消耗一个回合。一个回合可能有多次工具或模型调用。回合数不等于费用或 token 上限。预算用完时先检查状态，按需增加预算并恢复调度。

## 工具调用实例

先让 Codex 在当前项目下建一个专用空目录。将示例中的绝对路径换成这个目录，把后续 `session` 换成 `vibe_open` 返回的实际 ID。下面是 MCP 工具参数，每行对应一次调用。

```text
vibe_open     {"workspace":"/absolute/path/to/research","preset":"v3","session":"odd-sum","maxTurns":12,"parallel":3}
vibe_catalog  {"session":"ID","guidance":true}
vibe_call     {"session":"ID","tool":"vibe_math_new_project","args":{"name":"odd-sum"}}
vibe_call     {"session":"ID","tool":"vibe_math_add_problem","args":{"id":"q1","description":"证明前 n 个奇数之和等于 n²。"}}
vibe_call     {"session":"ID","tool":"vibe_math_start"}
vibe_events   {"session":"ID","after":0,"waitMs":10000}
vibe_command  {"session":"ID","line":"/vibe status"}
vibe_call     {"session":"ID","tool":"vibe_math_report"}
```

每次读取事件后，把上一批的 `cursor` 传给 `after`。事件缓冲保留最近 256 项。执行时间较长时，`vibe_call` 返回 `pending` 和 `job`。用 `vibe_result` 继续读同一项操作。若结果分段，按 `offset=next` 依次取回并拼接 `text`，最后解析完整 JSON。重复提交写操作可能产生重复任务。

```text
vibe_result   {"session":"ID","job":"JOB","waitMs":20000}
vibe_catalog  {"session":"ID","query":"lean"}
vibe_catalog  {"session":"ID","tool":"vibe_math_lean_run"}
vibe_budget   {"session":"ID","turns":4}
vibe_call     {"session":"ID","tool":"vibe_math_pause"}
vibe_close    {"session":"ID"}
```

V2 和 V3 共享一组工具名，实际调用由会话选择。经典命令通过 `vibe_command` 运行，例如 `/vibe status`、`/v4 status`、`/v5 status`。它们不会注册成 Codex 聊天框的原生斜杠命令。

### VMU

```text
vibe_open     {"workspace":"/absolute/path/to/institute","preset":"vmu","packs":["v5r"],"maxTurns":6,"settings":{"vmu.turn.objective":"证明实对称矩阵的特征值为实数。"}}
vibe_call     {"session":"ID","tool":"vibe_vmu_status"}
vibe_call     {"session":"ID","tool":"vibe_v5_configure","args":{"project":"spectral","problem":"证明实对称矩阵的特征值为实数。"}}
vibe_call     {"session":"ID","tool":"vibe_v5_start","args":{"academician":true,"researcherCount":2}}
vibe_call     {"session":"ID","tool":"vibe_vmu_turn","args":{"op":"step"}}
vibe_call     {"session":"ID","tool":"vibe_v5_report"}
```

`step` 推进一个成员。`drive` 的 `rounds` 限制推进次数。打开 VMU 时省略 `packs` 可用基础框架。要使用附带的机制，可选择 `institute-min`、`research-core`、`v3`、`v3-core`、`v5r` 或 `example-data`。`v5r` 安装后会显示内部名称 `v5r-core`。`settings` 接受点分的 `vmu.*` 键，安全策略、路径和成员席设置由宿主管理。仅接受随插件提供的 pack。不同 pack 的参数有区别，请先查询对应工具的定义。

回执中标记为 `THIS PROCESS ONLY` 的设置只在当前进程生效。重新打开时传入原来的 `settings`，尤其是研究目标 `vmu.turn.objective`。先用 `vibe_vmu_control` 查询 `{"action":"status"}`。若显示 `paused`，再调用恢复工具。若已经是 `running`，可按用户要求直接推进下一步。

## 数据与恢复

首次查看已有的 V5 研究所时，在 `vibe_open` 中指定 `project` 和 `institute` 即可读取其状态，无需重新配置。Codex 会按会话键记住上次配置成功的 V5 项目和研究所。

- `workspace` 必须是已有的专用绝对目录。经典研究数据保存在 `VibeMath/`，VMU 使用 `vmu/` 及其工作目录。使用自己的项目时保留这些目录。首次读取可能初始化状态和锁文件。
- 同一数据目录同时只允许一个 Codex 宿主拥有写入权。切换 DSH 和 Codex 前，先暂停、等待落盘、关闭旧会话并备份。两个宿主的锁相互独立。不要让它们同时写一份项目。
- 重新打开时保持工作目录、预设、会话键和 pack 不变，先查状态，再按原预设选回项目或研究所并调用 `resume`。旧项目中的模型和 provider 名要换成 Codex 已配置的标识。跨进程恢复依靠预设保存的状态。成员线程的对话上下文只在当前宿主进程内保留。
- `vibe_close` 会终止剩余线程。不要在投票或编译中途直接关闭。报告推送和错误从 `vibe_events` 读取，最终结果以研究目录和预设报告为准。退出 Codex 后没有后台守护进程。

## 外部计算

默认 `VIBE_MATH_EXEC=off`。管理题库、成员讨论、投票和写入证明草稿都可以独立运行。要启用本机 Python、Lean、LaTeX 等程序，先安装所需工具链，再在可信项目中从终端启动新的 Codex 实例。

```sh
VIBE_MATH_EXEC=sandbox codex
```

用 `vibe_doctor` 确认 `execMode`，再用 `math_computation` 的 `probe` 或一个简单算式检查。`sandbox` 调用本机 `codex sandbox -P :workspace`，受平台和本机策略限制。`trusted` 将以当前用户权限直接运行外部命令，只适合明确受信任的代码和数据。模型无法通过 MCP 参数改变执行模式。Lean 异步作业要继续查询对应的 `*_lean_job`，检查退出码和命题是否忠实。投票通过、程序算出数值、Lean 通过和证明原命题是四件不同的事。

## 更新与验证

```sh
codex plugin marketplace upgrade vibe-math
codex plugin add vibe-math@vibe-math
codex mcp get vibe_math
```

从仓库根目录运行 `node --test codex/test/*.test.mjs` 可以在临时主目录里安装、测试和清理。测试需要 Codex CLI 和 Python 3。模型由本机回环服务提供预设回复，不需要线上密钥。若本机已有 Lean，可运行 `VIBE_TEST_LEAN=1 VIBE_TEST_EXEC=sandbox node --test codex/test/research.test.mjs`。这些测试检验调度、工具、状态与编译链路，数学论证质量仍需对实际题目单独评估。
