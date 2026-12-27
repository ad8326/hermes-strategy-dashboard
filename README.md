# Hermes 策略工作台

Hermes Agent（个人 AI 助手）近一年（2026-05 ~ 2026-11）沉淀的策略、纸盘交易与运行记录的可视化工作台。

产品按工作区组织，而不是把所有模块堆在同一条长页面上：

- **总览**：纸盘结果、当前参数、运行状态、最近演化
- **纸盘账户**：净值、回撤、平仓分布、快照期末持仓、本地账户（可读时）
- **交易**：成交筛选与平仓回合
- **策略**：14 个策略/方法，可按类别过滤
- **演化**：里程碑时间线 + 129 次参数调优明细
- **任务**：14 个定时任务矩阵
- **实时**：分组行情、本地纸盘账户、格林美 RSI+KDJ 信号
- **回测**：纸盘区间绩效、FIFO 配对与基准对照

归档数据仍来自 `data.js` / `dashboard-data.json`。`strategy_config` 与 `tune_history` 现在会直接展示。涨红跌绿（A 股惯例）。

## 运行

### 快照模式（无需本地 API）

直接打开 `index.html`，或：

```bash
python3 -m http.server 8080
```

此模式下可查看归档净值、交易、策略、演化、任务和回测。实时行情、本地纸盘账户和格林美信号会明确提示需要本地服务，不会留下空白表格。

### 本地实时模式

```bash
python3 app.py
```

浏览器打开 http://127.0.0.1:8765 。服务提供：

- `/api/health`：确认本地实时模式
- `/api/quotes`：腾讯行情代理
- `/api/portfolio`：读取 `~/.hermes/paper_trader/portfolio.json`；文件不存在时返回 `{"available": false}`，不编造账户数据
- `/api/gm_strategy`：格林美指标、信号与回测

macOS 也可继续使用仓库中的 `HermesDashboard.app` 启动上述本地服务。原生 Swift 应用见 `README-SWIFT.md`。

## 数据来源

数据提取自 Hermes Agent 本地数据（`~/.hermes`）：
`paper_trader/`（交易与净值）、`cron/`（任务定义与输出）、`scripts/`（策略脚本）、`strategy_changelog.md`（演化记录）。

> 涨红跌绿（A股惯例）· 仅供策略研究参考，不构成投资建议
