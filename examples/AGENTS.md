# examples/ — 规则层

继承根规则，见 [../AGENTS.md](../AGENTS.md)；模板清单、契约与日志说明见 [README.md](README.md)。

## 模板判断规则

- 保持内核监督契约：脚本接收 `-ParentPid <内核 PID>`、常驻并重连；由插件启动时只依赖该参数。
- 端口注入优先：读取顺序为 `DSH_REMOTE_EFFECTIVE_PORT` → `DSH_REMOTE_CONFIG_PATH`（或 `DSH_HOME`/用户目录下的 `remote-control/config.json`，缺失时再试 home 根旧名）→ 默认 `18765`；Cloudflare 命名隧道由 `config.yml` 的 `service` 固定端口，不读这两个变量。
- 模板注释不新增长部署流程；完整步骤属于 [部署总览](../docs/README.md) 与 `docs/01`–`04`。
- `start-cloudflare-tunnel.ps1` 的 `ConfigPath` 参数默认值为空串，实际默认值在脚本体内赋为 `%USERPROFILE%\.cloudflared\config.yml`，不要写成参数默认值。
- Cloudflare 模板只支持 `config.yml` 命名隧道，不支持 Zero Trust 面板的 Token 隧道模式。
- 示例脚本会常驻并连接外部服务；改动必须由维护者按对应手册人工干跑验证。
