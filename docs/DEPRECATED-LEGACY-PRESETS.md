# 经典预设与 VMU 的对应关系

**在独立版 2.9.0 中，v2、v3、v4 和 v5 均随包提供，可以直接选择。** 本文件沿用上游文件名，以便早期文档中的链接继续有效。英文说明见[下文](#classic-presets-and-vmu)。

[上游 v2.8.5](https://github.com/ChongCyrus/Vibe-Mathematics/tree/v2.8.5) 发布了四套经典预设。随后[上游主分支](https://github.com/ChongCyrus/Vibe-Mathematics/tree/e4afda59f865f16c180052f74870304b646dfefc)将它们归档，改为提供 VMU。独立版保留两条开发线的预设。上游验收记录仍描述各自当时的版本。

| 经典预设 | 适合继续使用它的场景 | 相关 VMU pack |
|---|---|---|
| [`vibe-math-v2`](../vibe-math-v2/实现方案.md) | 已有 `qs.json`、`Propos/` 和概率调度流程 | 无直接对应 |
| [`vibe-math-v3`](../vibe-math-v3/实现方案.md) | 论文式 Markdown 知识库、规划代理和方法库 | `v3` |
| [`vibe-math-v4`](../vibe-math-v4/实现方案.md) | 常驻成员自行分工并全员表决 | `v5r` 的部分流程相似 |
| [`vibe-math-v5`](../vibe-math-v5/实现方案.md) | 院士分派、成员投票、临时工和研究所状态 | `v5r` |

表中的对应关系仅用于比较工作方式。延续已有项目时，请用原预设打开原工作目录。若要试用 VMU，请单独创建项目，选择 `vibe-math-vmu`，再按需配置 pack。独立的实验预设 `vibe-math-v5r` 仍在归档中。

DSH ≥ 0.1.7 通过 `cordis.patch.yml` 注册四个经典预设和两个 VMU 席位。子会话成员席 `vibe-math-vmu-member` 与框架席共用目录，并限制可用的宿主工具。DSH ≤ 0.1.6 使用目录安装，提供四个经典预设和 VMU 框架席。

## Classic presets and VMU

This independent build ships all four classic presets from upstream v2.8.5 alongside VMU from upstream main. Older upstream acceptance records describe the release they tested.

- **v2** keeps the JSON problem library and probability scheduler. There is no direct VMU equivalent.
- **v3** uses a Markdown knowledge base and a planning agent. The VMU `v3` pack follows a similar workflow.
- **v4** keeps self-organising residents and unanimous verification. The VMU `v5r` pack overlaps with parts of this workflow.
- **v5** keeps the research institute with a chair, resident voters and temporary workers. Its closest counterpart is the VMU `v5r` pack. The separate experimental `vibe-math-v5r` preset remains archived.

Resume existing projects with their original preset and workspace. To try VMU, start a separate project with `vibe-math-vmu` and choose a pack. The workflow comparisons above do not imply data conversion.

DSH ≥ 0.1.7 registers six preset IDs. The restricted `vibe-math-vmu-member` child seat shares the VMU framework directory. DSH ≤ 0.1.6 installs five directories for the four classic presets and the VMU framework.
