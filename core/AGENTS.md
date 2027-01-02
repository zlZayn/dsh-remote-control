# core/ — 规则层

继承根规则，见 [../AGENTS.md](../AGENTS.md)；文件职责与改动路由见 [README.md](README.md)。

## 结构判断

- [src/main.rs](src/main.rs) 的 `mod auth;` 必须保持最后：模块声明顺序影响 codegen-unit 布局，在 x86_64-pc-windows-gnu（rust-lld）下提前声明会产出 `main` 运行前即 STATUS_ACCESS_VIOLATION 退出的二进制。
- 调整模块、模块顺序或新增模块后必须实际启动一次内核验证：该崩溃只出现在链接后的产物里，`cargo test` 全绿也不能排除。
- 修改 Rust 后必须用仓库 GNU 工具链重建并提交 Windows 与 Linux 两个预编译内核；Windows 只用 GNU 工具链，不得依赖 `VCRUNTIME140.dll`。
- 不新增 `lib.rs` 或第二入口；新模块只在 `main.rs` 声明，跨模块共享用 `pub(crate)` 项与 `crate::App`。
- 新增或修改的函数保持 ≤50 行；既有超限函数不得继续增长，触及时在原文件内提取纯子函数并补测试。例外是 CSS、词典、模板数据等非逻辑常量与必须源码自包含的兼容层函数。

## 运行时契约

- stdout 只允许输出一行 ready JSON，且只在全部启动事务完成后输出；诊断、告警、错误一律走 stderr。
- 锁顺序固定为 `power.inner → config_lock → runtime`，不得反向取锁；运行时快照的 `config` 与 `public_entries` 只能经 `install_runtime` 原子成对替换。
- `DSH_REMOTE_UPSTREAM` 只是运行时回退，永不写回配置文件。
- 凭证不变量：配对 token 为 32 字节随机且使用后立即轮换；设备 secret 仅存哈希；admin API 只认 `x-dsh-core-secret`；`/access-code` 写接口只返回元数据，不回显访问码值。

## 配置存储

- 单写者：无效文档绝不覆盖；已有文档的字段写入必须经 `commit_patch`（baseRevision CAS、备份、回读校验、未知键保留），首次创建走 `write_new_document`，`apply` 规范化走 `canonicalize_for_apply`；`hkTunnelScript` / `hkTunnelPwsh` 保持读兼容，写回时迁移为规范键。
- 安全模式零派生写：配置整份无效时只在内存使用默认值，只把损坏原文另存为原样参考副本（不参与启动、不再被内核改写）；不生成访问码、不采纳 keep-awake override、不写状态文件、不持久化状态。
- Node relay 对配置只持 opaque 字节做失败重启回滚，不解析、不改写字段。
