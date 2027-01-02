# dsh-remote-control — 维护索引

## 命令

- `npm test` 跑 Node 测试；`npm run check` 只读校验内核产物、文档网络、文档与代码的一致性。

## 判断规则

- 单一 home：同一事实只维护一处；散文与代码冲突时以代码为准，并在同一个改动里同步它的 home。
- 事实源分工只写在 [docs/AGENTS.md](docs/AGENTS.md)；改任何事实前先按它找 home。
- 跨模块、鉴权、配置事务、代理、隧道或兼容层改动，先读 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 的不变量与防错清单。

## 安全红线

- 真实访问码、配对 token、设备 Cookie、隧道凭据、私钥与用户配置不得进入仓库、文档、日志或公开对话。
- 外发不可逆：推 tag 或发 Release 的动作先 `--dry-run`，真实运行需要维护者明确授权；失败后不要手动删除已推送的 tag 或已创建的 Release。

## 只有人能确认的事

- 自动化测试只到进程级：ArkWeb 文本/PDF 预览、手机高倍缩放 PDF、远程目录选择器交互仍需对应真机人工验收。

## 环境坑

- Windows 上运行中的 `dsh-remote-core.exe` 会锁住 `bin/`；替换或重建预编译内核前先停核心，重载插件即可恢复。
