# dsh-vibe-math 2.9.0 — 发布说明

[English](./RELEASE-NOTES-2.9.0.en.md) · [下载安装包](https://github.com/FelixJiashengFu/Vibe-Mathematics-DSH/releases/download/v2.9.0/dsh-vibe-math-2.9.0.tgz) · [安装指南](../../README.md#安装与升级)

## 概述

这是 FelixJiashengFu 独立维护的首个版本，支持 DSH `0.3.0-rc.1` 和 `0.3.0-rc.2`。原作 [ChongCyrus/Vibe-Mathematics](https://github.com/ChongCyrus/Vibe-Mathematics) 采用 MIT 许可证，© 2026 ChongCyrus。

## 新增

一个安装包同时提供上游 [v2.8.5](https://github.com/ChongCyrus/Vibe-Mathematics/tree/v2.8.5) 的四个经典预设和[主分支 e4afda59](https://github.com/ChongCyrus/Vibe-Mathematics/tree/e4afda59f865f16c180052f74870304b646dfefc) 的 VMU 框架及成员席。v2 保留概率调度，v3 保留 Markdown 知识库和规划代理，v4 支持常驻成员自主协作，v5 支持院士分派和表决。

## 变更

保留包名 `dsh-vibe-math` 和原预设 ID，独立版通过本仓库的 GitHub Releases 分发。从 npm 按同名包安装会指向上游。

## 修复

同步了插件的两处 DSH 版本声明和可选的 `@deepseek-ai/dsh-base` peer 依赖，解决旧版 `<0.3.0-0` 上限导致宿主停用插件的问题。子代理启动适配新版 `startActivation`，并保留旧宿主的启动方式。

DSH 0.3 不再提供旧提示词使用的工作目录变量。经典预设改用相对路径，避免第一轮对话在模型调用前失败。成员的工具权限和角色提示在子代理创建时生效。VMU 同步适配了成员列表、工具可见性和 PTC 模式。

## 兼容性与迁移

- 保留上游声明的 `0.1.x`、`0.2.x` 版本范围，包括 `0.2.1-rc.2`。具体范围见 `package.json`。
- 请在原 profile 中升级，保留会话和项目目录。升级前请备份自己修改过的受管预设。重启 DSH 后，使用原预设和工作目录继续项目。
- 桌面版请使用应用内置的插件管理器。`desktop` 是保留的 profile。命令行用户可参考安装指南中的 `web` 示例。

## 已知限制

旧式目录安装管理五个目录。第六个 ID `vibe-math-vmu-member` 是 VMU 子会话的受限成员席，需要 DSH 的组合声明机制。经典项目不会自动迁移为 VMU 项目。

## 验证方式

在源码目录运行以下检查，核对版本声明、安装器判断和预设清单。

```sh
node tests/audit-market-metadata.test.mjs
node tests/audit-installer-compat.test.mjs
node scripts/build-preset-rows.mjs --check
```

在 DSH 0.3 中重启后，确认目标 profile 启用了 2.9.0。新建会话，检查 v2 到 v5、VMU 框架席和成员席的注册情况。选择 VMU 框架席，再让代理调用 `vibe_vmu_status` 查看配置。

仓库中的 'scripts/ci/dsh-smoke.mjs' 会在临时 profile 中安装实际发布包，并使用本地模拟模型检查全部六个预设的首轮对话和可见工具。该测试不评估数学答案质量或外部证明器。

## 依赖

Node.js `^22.19.0 || >=24.0.0`，命令行安装需 `pnpm`。模型由 DSH 提供。运行相应功能时，Lean 验证需要 Lean 4，编译论文 PDF 需要 LaTeX 引擎。
