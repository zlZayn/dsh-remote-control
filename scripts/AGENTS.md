# scripts/ — 规则层

继承根规则，见 [../AGENTS.md](../AGENTS.md)；文件职责与命令见 [README.md](README.md)。

## 判断规则

- `release.mjs` 真实运行是不可逆外发：会打 annotated tag、推送 tag 到 `origin`，并调用 `gh release create`。只认 `--dry-run` 与 `--publish` 两种模式，两个都不带时在任何 git 命令之前以退出码 2 拒绝执行；`--publish` 前必须先 `--dry-run` 并由维护者明确授权，失败后不要手动删除已推送的 tag 或已创建的 Release。
- Windows 工具链逻辑只维护在 `rust-env.ps1`；`build.ps1` 与 `test-rust.ps1` 只 dot-source 并调用它。非 ASCII 路径的 `rust-lld` 与 dlltool shim 逻辑属于 `rust-env.ps1`，不要另写一套或绕过 `DSH_DLLTOOL_SHIM_DIR`、`DSH_REAL_DLLTOOL`。
- `build-rust.mjs` 与 `run-rust-tests.mjs` 只做跨平台转发，不复制工具链判断；Unix 上 `build-rust.mjs` 自己把产物复制进 `bin/`。
- 除 `install-rust.ps1` 与 `release.mjs` 外，脚本自身不发起网络请求。
- 不跳过工具链、构建、测试或发布校验；失败时修复环境或代码后重跑。
