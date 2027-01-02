# 已知未修缺陷

状态：生效

这份清单收留原来写在根 `AGENTS.md`「待办」段的缺陷。那段文字每次会话都被注入，却只在极少数任务里有用，已删除；缺陷本身没有修，只是搬到了这里。

## 本机管理接口的写盘失败仍是静默的

- 只有 `/device-panel` 在状态写失败时返回 503；`/revoke` 与配对流程仍然吞掉写失败并返回成功。
- 后果：撤销写不进磁盘时，重启会让设备复活。

## 回退期两个 DSH home 共用一份 `.runtime` 活动状态

- 两个 DSH home 共用同一插件安装目录、且同时处于回退期时，会写同一份 `.runtime` 活动状态并互相覆盖。
- 现有标记只过滤遗留文件；根治需要按 home 指纹拆分文件名。

## Windows 侧不解析 ACL

- 隔离依赖 `%LOCALAPPDATA%` 按用户划分（回退目录已从 `%TEMP%` 迁走）。
- 祖先目录被并发替换的 TOCTOU 窗口仍在；叶文件已按句柄校验（Unix `O_NOFOLLOW` + fstat）。

## 工程配套仍缺三项

- 没有本地 pre-commit 钩子：`npm run check` 与 `npm test` 目前靠人或 CI 记得跑。
- `package-lock.json` 未跟踪且内容陈旧，CI 因此用 `npm install` 解析最新版本，构建不可完全复现。
- 没有 `.node-version`，也没有独立的 lint/format 配置；只读 CI 已由 `.github/workflows/check.yml` 补上。

## 来源与状态

- 条目来自 2027-01-03 的 agent 文本审计：搬迁时原样复制，没有重新验证。
- 修复前先按当前位置复核，修好后删除对应小节。
