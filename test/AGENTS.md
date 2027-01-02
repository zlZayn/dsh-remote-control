# test/ — 规则层

继承根规则，见 [../AGENTS.md](../AGENTS.md)；运行方式与覆盖映射见 [README.md](README.md)。

## 隔离红线

- 绝不读写真实 DSH profile、`~/.dsh`、用户配置或凭据；需要 home 时用 `fs.mkdtempSync` 建临时目录，通过临时 `DSH_HOME` 或 `DSH_REMOTE_CORE` 指向隔离对象。
- 临时目录只允许放在 `os.tmpdir()` 或插件根的 `.test-tmp-*`；不要写到用户主目录、仓库受跟踪路径或固定共享目录。
- 网络只允许 loopback mock：服务与隧道 mock 绑定 `127.0.0.1` 的临时端口（`port: 0`），不访问真实 DSH、云服务、外网或 live 端口。
- 不得碰 live 插件或 live 端口，也不得依赖运行中 DSH 宿主、真实配对二维码或真实设备。
