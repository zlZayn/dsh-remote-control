# docs/ — 规则层

继承根规则，见 [../AGENTS.md](../AGENTS.md)。用户入口是 [README.md](README.md)。

## 事实源分工

- 配置字段、默认值、生效分类、契约常量、状态与生成文件、重置、本机管理接口：只在 [CONFIG.md](CONFIG.md)。
- 通用部署、安装、配对规则、安全默认值、反向代理要求、给 AI Agent 的部署规范、快速 FAQ：只在 [README.md](README.md)。
- 入口手册 `01`–`04`：只写本入口特有的命令、验证、维护、排障与安全提醒；通用规则链接回 README/CONFIG，不重抄。
- 升级、兼容承诺、备份恢复与回退、Agent 升级清单：只在 [UPGRADING.md](UPGRADING.md)。
- 设计决策、数据流、不变量、防错清单：只在 [ARCHITECTURE.md](ARCHITECTURE.md)。
- 根级 Node 模块、浏览器端、`lib/`、`locale/`、`package.json` 清单：只在 [NODE-HOST.md](NODE-HOST.md)。
- Rust 模块细节：只在 [../core/README.md](../core/README.md)；规则在 [../core/AGENTS.md](../core/AGENTS.md)。

## 易漂移的事实

- 不写易漂移的动态事实：版本以 `package.json` / Release 为准；第三方服务限制指向官方说明；不写精确时间估计，除非有自更新来源。
- 改标题前先查全部引用；`docs/README.md` 的编号标题与旧锚点也可能被外部引用，不轻易改名。
