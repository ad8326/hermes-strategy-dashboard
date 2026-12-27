(() => {
  const TABS = ["overview", "account", "trades", "strategies", "evolution", "jobs", "live", "backtest"];
  const LIVE_STOCKS = [
    { code: "sh000001", name: "上证指数", group: "指数" },
    { code: "sz399006", name: "创业板指", group: "指数" },
    { code: "sh000922", name: "中证红利", group: "指数" },
    { code: "sh600219", name: "南山铝业", group: "持仓复盘" },
    { code: "sz002340", name: "格林美", group: "持仓复盘" },
    { code: "sh603155", name: "新亚强", group: "红塔创新" },
    { code: "sh605287", name: "德才股份", group: "红塔创新" },
    { code: "sz000811", name: "冰轮环境", group: "红塔创新" },
    { code: "sh688591", name: "煜邦电力", group: "红塔创新" },
    { code: "sz300355", name: "武汉天源", group: "红塔创新" }
  ];
  const CONFIG_LABELS = {
    max_positions: "最大持仓数",
    max_position_pct: "单票仓位上限",
    min_signal_score: "最低信号分",
    stop_loss_pct: "硬止损",
    take_profit_pct: "止盈",
    trailing_stop_active_pct: "移动止盈启动",
    trailing_stop_pct: "移动止盈回撤",
    max_daily_drawdown_pct: "单日回撤熔断",
    davis_weight: "戴维斯权重",
    tech_weight: "技术权重",
    industry_weight: "行业权重",
    min_tech_score: "最低技术分",
    no_st_stocks: "排除 ST",
    dynamic_stop_enabled: "动态止损",
    tiered_position_enabled: "分层仓位",
    industry_momentum_enabled: "行业动量"
  };

  const charts = {};
  const state = {
    tab: "overview",
    liveMode: false,
    livePaused: false,
    liveSeconds: 10,
    livePending: false,
    lastQuotes: [],
    gmLoaded: false,
    strategyCategory: "全部",
    accountChartsReady: false
  };

  const fmt = (n, digits = 1) => Number(n).toLocaleString("zh-CN", { maximumFractionDigits: digits });
  const yuan = n => "¥" + Number(n).toLocaleString("zh-CN", { maximumFractionDigits: 1 });
  const cls = n => n > 0 ? "up" : (n < 0 ? "down" : "");
  const pct = (n, digits = 1) => Number.isFinite(n) ? `${n > 0 ? "+" : ""}${fmt(n, digits)}%` : "—";
  const tuneNumber = value => Number(value).toLocaleString("zh-CN", { maximumFractionDigits: 4 });
  const ratioPct = n => Number.isFinite(n) ? pct(n * 100) : "—";
  const hasNumber = value => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value));
  const liveNumber = value => hasNumber(value)
    ? Number(value).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : "—";

  function kpiCard(label, value, sub = "", className = "") {
    return `<div class="kpi"><div class="label">${label}</div><div class="value ${className}">${value}</div><div class="sub">${sub}</div></div>`;
  }

  function setMode(live) {
    state.liveMode = live;
    const pill = document.getElementById("mode-pill");
    const note = document.getElementById("mode-note");
    pill.dataset.mode = live ? "live" : "snapshot";
    pill.textContent = live ? "本地实时模式" : "快照模式";
    note.textContent = live
      ? "已连接本地服务，可刷新行情、纸盘账户和格林美信号。"
      : "当前展示归档快照。实时行情、纸盘账户与格林美信号需要运行 python3 app.py。";
  }

  function currentTab() {
    const hash = (location.hash || "#overview").slice(1);
    return TABS.includes(hash) ? hash : "overview";
  }

  function showTab(tab) {
    state.tab = tab;
    document.querySelectorAll("[data-page]").forEach(page => {
      page.hidden = page.dataset.page !== tab;
    });
    document.querySelectorAll("[data-tab]").forEach(link => {
      link.classList.toggle("active", link.dataset.tab === tab);
    });
    if (tab === "account") renderAccountCharts();
    if (tab === "backtest") runBacktest();
    if (tab === "live") {
      renderLiveQuotes(state.lastQuotes);
      if (state.liveMode) refreshGmStrategy();
    }
  }

  function remainingLots(transactions) {
    const queues = new Map();
    transactions.forEach(tx => {
      if (tx.action === "BUY") {
        if (!queues.has(tx.code)) queues.set(tx.code, []);
        queues.get(tx.code).push({ name: tx.name, shares: tx.shares, price: tx.price, date: tx.date });
        return;
      }
      if (tx.action !== "SELL") return;
      let remaining = tx.shares;
      const queue = queues.get(tx.code) || [];
      while (queue.length && remaining > 0) {
        const lot = queue[0];
        const matched = Math.min(remaining, lot.shares);
        lot.shares -= matched;
        remaining -= matched;
        if (lot.shares <= 0) queue.shift();
      }
    });
    return [...queues.entries()].flatMap(([code, lots]) =>
      lots.filter(lot => lot.shares > 0).map(lot => ({ code, ...lot }))
    );
  }

  function roundTrips(transactions) {
    return transactions.filter(tx => tx.action === "SELL").map(tx => {
      const buyDate = tx.entry_date || "—";
      const holdingDays = tx.entry_date
        ? Math.max(0, (Date.parse(`${tx.date}T00:00:00Z`) - Date.parse(`${tx.entry_date}T00:00:00Z`)) / 86400000)
        : null;
      return {
        buyDate,
        sellDate: tx.date,
        name: tx.name,
        code: tx.code,
        holdingDays,
        pnlPct: tx.pnl_pct,
        reason: tx.reason
      };
    });
  }

  function renderOverview() {
    const k = DATA.kpis;
    document.getElementById("overview-kpis").innerHTML = [
      kpiCard("系统运行天数", k.days, "自 2026-05-17"),
      kpiCard("纸盘累计收益", pct(k.nav.return_pct), `${yuan(k.nav.current)} / 初始 ${yuan(k.nav.initial)}`, cls(k.nav.return_pct)),
      kpiCard("最大回撤", pct(k.nav.max_dd), "归档口径，2026-07-31 低点", "down"),
      kpiCard("纸盘胜率", k.trades.win_rate + "%", `${k.trades.sells} 笔平仓 · 已实现 ${yuan(k.trades.realized)}`, "gold"),
      kpiCard("最佳单笔", "+" + k.trades.best.pct + "%", `${k.trades.best.name} ${yuan(k.trades.best.pnl)}`, "up"),
      kpiCard("隔夜预测准确率", k.overnight_acc.rate + "%", `${k.overnight_acc.hits}/${k.overnight_acc.total} 次闭环验证`, "gold"),
      kpiCard("Demon Scout 胜率", k.demon.rate + "%", `${k.demon.picks} 次选股 · +¥${k.demon.pnl}`, "gold"),
      kpiCard("策略调优次数", k.tunes, "完整记录见演化页")
    ].join("");

    const config = DATA.strategy_config || {};
    document.getElementById("overview-config").innerHTML = Object.entries(config).map(([key, value]) => {
      const label = CONFIG_LABELS[key] || key;
      let shown = value;
      if (typeof value === "boolean") shown = value ? "开启" : "关闭";
      else if (typeof value === "number" && Math.abs(value) <= 1 && key.includes("pct")) shown = pct(value * 100);
      else if (typeof value === "number" && key.includes("weight")) shown = pct(value * 100, 0);
      return `<div class="config-item"><span>${label}</span><strong>${shown}</strong></div>`;
    }).join("");

    const jobRuns = DATA.jobs.reduce((sum, job) => sum + job.runs, 0);
    const running = DATA.strategies.filter(item => item.status.includes("运行")).length;
    document.getElementById("overview-status").innerHTML = `
      <li><span>策略卡片</span><strong>${DATA.strategies.length} 个，其中运行中 ${running} 个</strong></li>
      <li><span>定时任务矩阵</span><strong>${DATA.jobs.length} 个 · 合计 ${fmt(jobRuns, 0)} 次</strong></li>
      <li><span>KPI 记录执行次数</span><strong>${fmt(k.total_runs, 0)} 次</strong></li>
      <li><span>净值区间</span><strong>${DATA.nav_series[0].date} ~ ${DATA.nav_series[DATA.nav_series.length - 1].date}</strong></li>
      <li><span>最近成交</span><strong>${DATA.transactions[DATA.transactions.length - 1].date}</strong></li>
    `;

    document.getElementById("overview-timeline").innerHTML = DATA.timeline.slice(-3).map(item => `
      <div class="tl-item">
        <div class="date">${item.date}</div>
        <div class="title">${item.title}<span class="tag2">${item.tag}</span></div>
        <div class="desc">${item.desc}</div>
      </div>`).join("");
  }

  function renderAccount() {
    const k = DATA.kpis;
    document.getElementById("account-kpis").innerHTML = [
      kpiCard("初始资金", yuan(k.nav.initial), DATA.nav_series[0].date),
      kpiCard("期末净值", yuan(k.nav.current), DATA.nav_series[DATA.nav_series.length - 1].date, cls(k.nav.return_pct)),
      kpiCard("累计收益", pct(k.nav.return_pct), "相对初始资金", cls(k.nav.return_pct)),
      kpiCard("最大回撤", pct(k.nav.max_dd), "使用归档回撤口径", "down"),
      kpiCard("已实现盈亏", yuan(k.trades.realized), `${k.trades.sells} 笔平仓`, cls(k.trades.realized)),
      kpiCard("最差单笔", pct(k.trades.worst.pct), `${k.trades.worst.name} ${yuan(k.trades.worst.pnl)}`, "down")
    ].join("");

    const lots = remainingLots(DATA.transactions);
    const lastSell = [...DATA.transactions].reverse().find(tx => tx.action === "SELL");
    document.getElementById("snapshot-holdings").innerHTML = lots.length
      ? `<div class="table-scroll"><table><thead><tr><th>标的</th><th>买入日</th><th class="num">股数</th><th class="num">成本价</th></tr></thead><tbody>${
          lots.map(lot => `<tr><td>${lot.name} (${lot.code})</td><td>${lot.date}</td><td class="num">${lot.shares}</td><td class="num">${lot.price}</td></tr>`).join("")
        }</tbody></table></div>`
      : `<p class="empty">按成交记录回放后，快照期末没有剩余持仓。最后一笔平仓是 ${lastSell.date} ${lastSell.name}。这里不补造现金余额。</p>`;

    renderPortfolioBox({ available: false, pending: true });
  }

  function renderAccountCharts() {
    if (typeof Chart === "undefined") return;
    const nav = DATA.nav_series;
    if (charts.nav) charts.nav.destroy();
    charts.nav = new Chart(document.getElementById("navChart"), {
      type: "line",
      data: {
        labels: nav.map(d => d.date.slice(5)),
        datasets: [{
          label: "NAV (¥)",
          data: nav.map(d => d.nav),
          borderColor: "#4e8ef7",
          backgroundColor: "rgba(78,142,247,.12)",
          fill: true,
          pointRadius: 0,
          borderWidth: 2,
          tension: 0.25
        }]
      },
      options: {
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: c => yuan(c.parsed.y) + "  (" + pct(nav[c.dataIndex].ret) + ")" } }
        },
        scales: {
          x: { ticks: { color: "#8b949e", maxTicksLimit: 12 }, grid: { color: "#21262d" } },
          y: { ticks: { color: "#8b949e", callback: v => "¥" + (v / 1000).toFixed(1) + "k" }, grid: { color: "#21262d" } }
        }
      }
    });

    if (charts.dd) charts.dd.destroy();
    charts.dd = new Chart(document.getElementById("ddChart"), {
      type: "line",
      data: {
        labels: nav.map(d => d.date.slice(5)),
        datasets: [{
          label: "回撤 %",
          data: nav.map(d => d.dd),
          borderColor: "#2ea86e",
          backgroundColor: "rgba(46,168,110,.14)",
          fill: true,
          pointRadius: 0,
          borderWidth: 2,
          tension: 0.2
        }]
      },
      options: {
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: "#8b949e", maxTicksLimit: 8 }, grid: { color: "#21262d" } },
          y: { ticks: { color: "#8b949e", callback: v => v + "%" }, grid: { color: "#21262d" } }
        }
      }
    });

    const sells = DATA.transactions.filter(t => t.action === "SELL").slice().reverse();
    if (charts.pnl) charts.pnl.destroy();
    charts.pnl = new Chart(document.getElementById("pnlChart"), {
      type: "bar",
      data: {
        labels: sells.map(t => t.name),
        datasets: [{
          data: sells.map(t => t.pnl_pct),
          backgroundColor: sells.map(t => t.pnl_pct >= 0 ? "#f0506e" : "#2ea86e"),
          borderRadius: 3
        }]
      },
      options: {
        indexAxis: "y",
        plugins: { legend: { display: false } },
        scales: {
          x: { ticks: { color: "#8b949e", callback: v => v + "%" }, grid: { color: "#21262d" } },
          y: { ticks: { color: "#8b949e", font: { size: 10 } }, grid: { display: false } }
        }
      }
    });
    state.accountChartsReady = true;
  }

  function renderPortfolioBox(payload) {
    const box = document.getElementById("live-portfolio");
    if (!payload || payload.pending) {
      box.innerHTML = `<p class="empty">正在检查本地纸盘账户…</p>`;
      return;
    }
    if (payload.available === false) {
      box.innerHTML = `<p class="empty">未读取到 ~/.hermes/paper_trader/portfolio.json。快照页继续使用归档净值与成交，不填写虚构账户余额。</p>`;
      return;
    }
    const holdings = Array.isArray(payload.holdings) ? payload.holdings : [];
    const holdingRows = holdings.map(item => {
      if (item && typeof item === "object") {
        const name = item.name || item.code || "持仓";
        const shares = item.shares ?? item.volume ?? item.qty ?? "—";
        const price = item.price ?? item.cost ?? item.market_value ?? "—";
        return `<tr><td>${name}</td><td class="num">${shares}</td><td class="num">${price}</td></tr>`;
      }
      return `<tr><td colspan="3">${String(item)}</td></tr>`;
    }).join("");
    box.innerHTML = `
      <div class="kpis">
        ${kpiCard("可用现金", payload.cash == null ? "—" : yuan(payload.cash))}
        ${kpiCard("账户总值", payload.total_value == null ? "—" : yuan(payload.total_value))}
        ${kpiCard("持仓条数", holdings.length)}
        ${kpiCard("更新时间", payload.updated_at || "—")}
      </div>
      ${holdings.length ? `<div class="table-scroll" style="margin-top:12px"><table><thead><tr><th>标的</th><th class="num">数量</th><th class="num">价格/成本</th></tr></thead><tbody>${holdingRows}</tbody></table></div>` : `<p class="empty" style="margin-top:10px">账户文件可读，但当前没有持仓明细。</p>`}
    `;
  }

  function renderTrades() {
    const side = document.getElementById("trade-side").value;
    const query = document.getElementById("trade-query").value.trim().toLowerCase();
    const rows = DATA.transactions.filter(tx => {
      if (side !== "all" && tx.action !== side) return false;
      if (!query) return true;
      return `${tx.code} ${tx.name} ${tx.reason}`.toLowerCase().includes(query);
    });
    document.getElementById("tx-body").innerHTML = rows.length ? rows.map(tx => {
      if (tx.action === "BUY") {
        return `<tr><td>${tx.date}</td><td class="up">买入</td><td>${tx.name} (${tx.code})</td><td class="num">${tx.price}</td><td class="num">${tx.shares}</td><td class="num">—</td><td class="num">—</td><td>${tx.reason}</td></tr>`;
      }
      return `<tr><td>${tx.date}</td><td class="${tx.pnl >= 0 ? "up" : "down"}">卖出</td><td>${tx.name} (${tx.code})</td><td class="num">${tx.price}</td><td class="num">${tx.shares}</td><td class="num ${cls(tx.pnl)}">${tx.pnl > 0 ? "+" : ""}${fmt(tx.pnl)}</td><td class="num ${cls(tx.pnl)}">${pct(tx.pnl_pct)}</td><td>${tx.reason}</td></tr>`;
    }).join("") : `<tr><td colspan="8">没有符合筛选条件的成交。</td></tr>`;

    const trips = roundTrips(DATA.transactions).filter(item => {
      if (!query) return true;
      return `${item.code} ${item.name} ${item.reason}`.toLowerCase().includes(query);
    });
    document.getElementById("roundtrip-body").innerHTML = trips.length ? trips.map(item => `
      <tr>
        <td>${item.buyDate}</td>
        <td>${item.sellDate}</td>
        <td>${item.name} (${item.code})</td>
        <td class="num">${item.holdingDays == null ? "—" : fmt(item.holdingDays, 0)}</td>
        <td class="num ${cls(item.pnlPct)}">${pct(item.pnlPct)}</td>
        <td>${item.reason}</td>
      </tr>`).join("") : `<tr><td colspan="6">没有符合筛选条件的平仓回合。</td></tr>`;
  }

  function renderStrategies() {
    const categories = ["全部", ...new Set(DATA.strategies.map(item => item.category))];
    document.getElementById("strategy-filters").innerHTML = categories.map(category =>
      `<button type="button" class="chip ${state.strategyCategory === category ? "active" : ""}" data-category="${category}">${category}</button>`
    ).join("");
    const list = DATA.strategies.filter(item => state.strategyCategory === "全部" || item.category === state.strategyCategory);
    document.getElementById("strategies").innerHTML = list.map(item => `
      <article class="card strategy-card">
        <div class="head"><span class="icon">${item.icon}</span><span class="name">${item.name}</span>
          <span class="tag ${item.status.includes("运行") ? "live" : ""}">${item.status}</span></div>
        <div class="desc">${item.desc}</div>
        <div class="methods">${item.method.map(method => `<span>${method}</span>`).join("")}</div>
        <div class="perf">${item.perf} · 记录运行 ${item.runs} 次</div>
      </article>`).join("");
  }

  function renderEvolution() {
    document.getElementById("timeline").innerHTML = DATA.timeline.map(item => `
      <div class="tl-item">
        <div class="date">${item.date}</div>
        <div class="title">${item.title}<span class="tag2">${item.tag}</span></div>
        <div class="desc">${item.desc}</div>
      </div>`).join("");

    const params = [...new Set(DATA.tune_history.flatMap(item => item.changes.map(change => change.param)))];
    const select = document.getElementById("tune-param");
    if (select.options.length === 1) {
      params.forEach(param => {
        const option = document.createElement("option");
        option.value = param;
        option.textContent = CONFIG_LABELS[param] || param;
        select.appendChild(option);
      });
    }
    renderTuneList();
  }

  function renderTuneList() {
    const param = document.getElementById("tune-param").value;
    const query = document.getElementById("tune-query").value.trim().toLowerCase();
    const rows = DATA.tune_history.filter(item => {
      const hitParam = param === "all" || item.changes.some(change => change.param === param);
      const haystack = `${item.date} ${item.changes.map(change => change.reason + change.param).join(" ")}`.toLowerCase();
      return hitParam && (!query || haystack.includes(query));
    });
    document.getElementById("tune-summary").textContent =
      `共 ${DATA.tune_history.length} 次调优、${DATA.tune_history.reduce((sum, item) => sum + item.changes.length, 0)} 条参数变更；当前显示 ${rows.length} 次。`;
    document.getElementById("tune-list").innerHTML = rows.map(item => `
      <article class="tune-item">
        <header>
          <strong>${item.date}</strong>
          <span class="muted">5 日收益 ${pct(item.return_5d)} · 回撤 ${pct(item.max_drawdown)} · 连亏 ${item.losses}</span>
        </header>
        <ul>${item.changes.length
          ? item.changes.map(change => `<li>${CONFIG_LABELS[change.param] || change.param}：${tuneNumber(change.old)} → ${tuneNumber(change.new)}。${change.reason}</li>`).join("")
          : "<li>当日复盘未改参数，仅记录收益、回撤与持仓结构。</li>"}</ul>
      </article>`).join("") || `<p class="empty">没有符合筛选条件的调优记录。</p>`;
  }

  function renderJobs() {
    const total = DATA.jobs.reduce((sum, job) => sum + job.runs, 0);
    const okCount = DATA.jobs.filter(job => job.ok).length;
    document.getElementById("job-kpis").innerHTML = [
      kpiCard("任务数", DATA.jobs.length, "归档矩阵"),
      kpiCard("矩阵累计运行", fmt(total, 0) + " 次", "各作业 runs 求和"),
      kpiCard("KPI 累计执行", fmt(DATA.kpis.total_runs, 0) + " 次", "与矩阵合计可能不同"),
      kpiCard("状态正常", `${okCount}/${DATA.jobs.length}`, "按 ok 字段统计", okCount === DATA.jobs.length ? "" : "gold")
    ].join("");
    document.getElementById("job-body").innerHTML = DATA.jobs.map(job => `
      <tr>
        <td>${job.name}</td>
        <td>${job.sched}</td>
        <td class="num">${job.runs}</td>
        <td><span class="pill ${job.ok ? "ok" : "bad"}">${job.ok ? "正常" : "异常"}</span></td>
      </tr>`).join("");
  }

  function renderLiveShell() {
    const groups = [...new Set(LIVE_STOCKS.map(item => item.group))];
    document.getElementById("live-groups").innerHTML = groups.map(group => `
      <div class="live-group">
        <h3>${group}</h3>
        <div class="table-scroll">
          <table>
            <thead><tr><th>名称</th><th>代码</th><th class="num">现价</th><th class="num">涨跌幅</th><th class="num">涨跌额</th><th class="num">开盘</th><th class="num">最高</th><th class="num">最低</th></tr></thead>
            <tbody data-live-group="${group}"></tbody>
          </table>
        </div>
      </div>`).join("");
    renderLiveQuotes([]);
  }

  function renderLiveQuotes(quotes) {
    const quoteMap = new Map((quotes || []).map(quote => [quote.code, quote]));
    document.querySelectorAll("[data-live-group]").forEach(body => { body.innerHTML = ""; });
    LIVE_STOCKS.forEach(stock => {
      const quote = quoteMap.get(stock.code);
      const row = document.createElement("tr");
      const nameCell = document.createElement("td");
      nameCell.textContent = quote && quote.name && quote.name !== stock.name
        ? `${quote.name}（监控名 ${stock.name}）`
        : (quote && quote.name ? quote.name : stock.name);
      const codeCell = document.createElement("td");
      codeCell.textContent = stock.code;
      row.append(nameCell, codeCell);
      const change = quote && hasNumber(quote.price) && hasNumber(quote.prevClose)
        ? Number(quote.price) - Number(quote.prevClose)
        : NaN;
      [quote ? quote.price : null, quote ? quote.changePct : null, change, quote ? quote.open : null, quote ? quote.high : null, quote ? quote.low : null]
        .forEach((value, index) => {
          const cell = document.createElement("td");
          cell.className = "num";
          cell.textContent = index === 1 && hasNumber(value) ? `${Number(value) > 0 ? "+" : ""}${liveNumber(value)}%` : liveNumber(value);
          if ((index === 1 || index === 2) && hasNumber(value)) cell.classList.add(Number(value) > 0 ? "up" : Number(value) < 0 ? "down" : "");
          row.appendChild(cell);
        });
      document.querySelector(`[data-live-group="${stock.group}"]`).appendChild(row);
    });
  }

  async function detectLiveMode() {
    try {
      const response = await fetch("/api/health", { cache: "no-store" });
      const payload = await response.json();
      setMode(Boolean(response.ok && payload && payload.ok));
    } catch (error) {
      setMode(false);
    }
  }

  async function refreshPortfolio() {
    if (!state.liveMode) {
      renderPortfolioBox({ available: false });
      return;
    }
    try {
      const payload = await (await fetch("/api/portfolio", { cache: "no-store" })).json();
      if (payload && payload.available === false) renderPortfolioBox(payload);
      else renderPortfolioBox({ available: true, ...payload });
    } catch (error) {
      renderPortfolioBox({ available: false });
    }
  }

  async function refreshLiveQuotes() {
    if (!state.liveMode) {
      document.getElementById("live-updated").textContent = "静态快照不拉取行情";
      document.getElementById("live-countdown").textContent = "需本地服务";
      document.getElementById("live-error").textContent = "";
      renderLiveQuotes([]);
      return;
    }
    if (state.livePending) return;
    state.livePending = true;
    try {
      const codes = LIVE_STOCKS.map(stock => stock.code).join(",");
      const response = await fetch(`/api/quotes?codes=${encodeURIComponent(codes)}`);
      const result = await response.json();
      if (!response.ok || !Array.isArray(result)) throw new Error(result.error || "行情响应格式错误");
      state.lastQuotes = result;
      renderLiveQuotes(result);
      document.getElementById("live-updated").textContent = `上次更新时间 ${new Date().toLocaleTimeString("zh-CN", { hour12: false })}`;
      document.getElementById("live-error").textContent = "";
    } catch (error) {
      document.getElementById("live-error").textContent = `行情获取失败：${error.message || "请检查本地服务"}`;
    } finally {
      state.livePending = false;
      state.liveSeconds = 10;
    }
  }

  async function refreshGmStrategy() {
    const updated = document.getElementById("gm-updated");
    const showGmUnavailable = (message, snapshotMode) => {
      updated.textContent = snapshotMode ? "静态快照" : "实时策略暂不可用";
      document.getElementById("gm-signal").textContent = message;
      if (!state.gmLoaded) {
        document.getElementById("gm-indicators").innerHTML = "";
        document.getElementById("gm-backtest-kpis").innerHTML = "";
        document.getElementById("gm-trades").innerHTML = `<tr><td colspan="7">${snapshotMode ? "静态快照不加载格林美回测明细。请运行 python3 app.py 后查看。" : "本次未能读取格林美回测明细，稍后会自动重试。"}</td></tr>`;
        document.getElementById("gm-chart-note").hidden = false;
        document.getElementById("gm-chart-note").textContent = snapshotMode
          ? "静态快照下不绘制实时指标曲线。"
          : "实时指标曲线暂不可用，保留页面等待下次刷新。";
        document.getElementById("gm-chart").hidden = true;
      }
    };
    if (!state.liveMode) {
      showGmUnavailable("格林美实时指标与信号回测需要本地服务。监控规则仍可在本页阅读。", true);
      return;
    }
    updated.textContent = "正在读取格林美信号…";
    try {
      const snap = await (await fetch("/api/gm_strategy")).json();
      if (snap.error) {
        showGmUnavailable(`格林美数据暂不可用：${snap.error}`, false);
        return;
      }
      updated.textContent = `更新于 ${new Date().toTimeString().slice(0, 8)} · ${snap.date} 收盘`;
      document.getElementById("gm-chart-note").hidden = true;
      document.getElementById("gm-chart").hidden = false;
      const styles = {
        buy: { bg: "rgba(240,80,110,.15)", color: "#f0506e" },
        sell: { bg: "rgba(46,168,110,.15)", color: "#2ea86e" },
        watch: { bg: "rgba(217,165,63,.15)", color: "#d9a53f" },
        neutral: { bg: "var(--panel2)", color: "var(--muted)" }
      };
      const sig = styles[snap.signal.state] || styles.neutral;
      const banner = document.getElementById("gm-signal");
      banner.style.background = sig.bg;
      banner.style.color = sig.color;
      banner.innerHTML = `<strong>${snap.signal.text}</strong>　<span style="color:var(--text)">现价 ¥${snap.close.toFixed(2)}</span>`;

      const ind = snap.indicators;
      document.getElementById("gm-indicators").innerHTML = [
        { label: "RSI(6)", value: ind.rsi, ref: 16, dir: "low" },
        { label: "J 值 (9,3,3)", value: ind.j, ref: 10, dir: "low" },
        { label: "WR(10)", value: ind.wr, ref: 20, dir: "low" },
        { label: "BR(26)", value: ind.br, ref: 160, dir: "high" }
      ].map(card => {
        const hit = card.dir === "low" ? card.value < card.ref : card.value > card.ref;
        return kpiCard(`${card.label} · 阈值 ${card.dir === "low" ? "<" : ">"}${card.ref}`, card.value, hit ? "触及阈值" : "未触及", hit ? (card.dir === "low" ? "up" : "down") : "");
      }).join("");

      const bt = snap.backtest;
      document.getElementById("gm-backtest-kpis").innerHTML = [
        kpiCard("交易次数", bt.count),
        kpiCard("胜率", bt.winRate == null ? "—" : bt.winRate + "%", "", "gold"),
        kpiCard("平均收益/笔", pct(bt.avgReturn), "", cls(bt.avgReturn)),
        kpiCard("最佳 / 最差", `${pct(bt.best)} / ${pct(bt.worst)}`),
        kpiCard("买入持有对比", pct(bt.buyHoldReturn), "", cls(bt.buyHoldReturn))
      ].join("");

      document.getElementById("gm-trades").innerHTML = (bt.trades || []).map(trade =>
        `<tr><td>${trade.entryDate}</td><td>${trade.exitDate}</td><td class="num">${trade.entryPrice}</td><td class="num">${trade.exitPrice}</td>
         <td class="num">${trade.holdingDays}</td><td class="num ${cls(trade.returnPct)}">${pct(trade.returnPct)}</td><td>${trade.exitReason}</td></tr>`
      ).join("") + (bt.openTrade ? `<tr><td>${bt.openTrade.entryDate}</td><td>持仓中</td><td class="num">${bt.openTrade.entryPrice}</td><td class="num">—</td>
       <td class="num">—</td><td class="num ${cls(bt.openTrade.floatReturnPct)}">${pct(bt.openTrade.floatReturnPct)}</td><td>浮动盈亏</td></tr>` : "");

      const labels = snap.series.map(point => point.date.slice(5));
      if (charts.gm) charts.gm.destroy();
      state.gmLoaded = true;
      charts.gm = new Chart(document.getElementById("gm-chart"), {
        type: "line",
        data: {
          labels,
          datasets: [
            { label: "RSI(6)", data: snap.series.map(point => point.rsi), borderColor: "#f0506e", borderWidth: 2, pointRadius: 0, tension: 0.3 },
            { label: "J 值", data: snap.series.map(point => point.j), borderColor: "#4e8ef7", borderWidth: 2, pointRadius: 0, tension: 0.3 },
            { label: "买入阈值 16", data: labels.map(() => 16), borderColor: "rgba(240,80,110,.4)", borderDash: [6, 4], borderWidth: 1, pointRadius: 0 },
            { label: "买入阈值 10", data: labels.map(() => 10), borderColor: "rgba(78,142,247,.4)", borderDash: [6, 4], borderWidth: 1, pointRadius: 0 }
          ]
        },
        options: {
          plugins: { legend: { labels: { color: "#8b949e", font: { size: 11 }, boxWidth: 14 } } },
          scales: {
            x: { ticks: { color: "#8b949e", maxTicksLimit: 10 }, grid: { color: "#21262d" } },
            y: { ticks: { color: "#8b949e" }, grid: { color: "#21262d" }, suggestedMin: -10 }
          }
        }
      });
    } catch (error) {
      showGmUnavailable(`格林美数据暂不可用：${error.message || "请稍后重试"}`, false);
    }
  }

  function runBacktest() {
    const startInput = document.getElementById("backtest-start");
    const endInput = document.getElementById("backtest-end");
    const errorBox = document.getElementById("backtest-error");
    const results = document.getElementById("backtest-results");
    errorBox.textContent = "";
    if (!startInput.value || !endInput.value || startInput.value > endInput.value) {
      errorBox.textContent = "请选择有效的回测日期区间。";
      results.hidden = true;
      return;
    }
    const result = Backtester.run(startInput.value, endInput.value);
    if (!result.range.nav_series.length) {
      errorBox.textContent = "所选区间内没有净值数据。";
      results.hidden = true;
      return;
    }
    const nav = result.nav;
    const trades = result.trades;
    const best = trades.bestTrade;
    const worst = trades.worstTrade;
    document.getElementById("backtest-kpis").innerHTML = [
      kpiCard("累计收益率", ratioPct(nav.cumulativeReturn), "", cls(nav.cumulativeReturn)),
      kpiCard("年化收益率", ratioPct(nav.annualizedReturn), "", cls(nav.annualizedReturn)),
      kpiCard("最大回撤", ratioPct(nav.maxDrawdown), nav.drawdownStart ? `按净值序列重算 · ${nav.drawdownStart} 至 ${nav.drawdownEnd}` : "区间内无回撤", "down"),
      kpiCard("年化波动率", ratioPct(nav.annualizedVolatility), "", "gold"),
      kpiCard("夏普比率", Number.isFinite(nav.sharpeRatio) ? fmt(nav.sharpeRatio) : "—", "无风险利率 1.5%", cls(nav.sharpeRatio)),
      kpiCard("卡玛比率", Number.isFinite(nav.calmarRatio) ? fmt(nav.calmarRatio) : "—", "", cls(nav.calmarRatio)),
      kpiCard("盈利日占比", ratioPct(nav.profitableDayRatio), "", "gold"),
      kpiCard("平仓交易次数", fmt(trades.count, 0)),
      kpiCard("交易胜率", ratioPct(trades.winRate), "", "gold"),
      kpiCard("平均盈利", pct(trades.averageWin), "", Number.isFinite(trades.averageWin) ? "up" : ""),
      kpiCard("平均亏损", pct(trades.averageLoss), "", Number.isFinite(trades.averageLoss) ? "down" : ""),
      kpiCard("盈亏比", Number.isFinite(trades.winLossRatio) ? fmt(trades.winLossRatio) : "—"),
      kpiCard("累计已实现盈亏", yuan(trades.realizedPnl), "", cls(trades.realizedPnl)),
      kpiCard("最佳单笔", best ? pct(best.pnl_pct) : "—", best ? `${best.name} · ${yuan(best.pnl)}` : "", best ? cls(best.pnl_pct) : ""),
      kpiCard("最差单笔", worst ? pct(worst.pnl_pct) : "—", worst ? `${worst.name} · ${yuan(worst.pnl)}` : "", worst ? cls(worst.pnl_pct) : ""),
      kpiCard("隔夜预测准确率", ratioPct(result.overnight.accuracy), `估算 ${fmt(result.overnight.estimatedHits)}/${fmt(result.overnight.estimatedTotal)} 次`, "gold"),
      kpiCard("FIFO 配对笔数", fmt(result.pairedTrades.length, 0)),
      kpiCard("平均持有天数", Number.isFinite(result.averageHoldingDays) ? fmt(result.averageHoldingDays) : "—"),
      kpiCard("平均持有期收益", pct(result.benchmarks.averageHoldingReturn), "", cls(result.benchmarks.averageHoldingReturn))
    ].join("");

    const dates = result.range.nav_series.map(point => point.date);
    if (charts.backtest) charts.backtest.destroy();
    charts.backtest = new Chart(document.getElementById("backtest-chart"), {
      type: "line",
      data: {
        labels: dates.map(date => date.slice(5)),
        datasets: [
          { label: "净值 (¥)", data: result.range.nav_series.map(point => point.nav), borderColor: "#4e8ef7", backgroundColor: "rgba(78,142,247,.12)", fill: true, pointRadius: 0, borderWidth: 2, tension: 0.2, yAxisID: "nav" },
          { label: "回撤 (%)", data: nav.drawdowns.map(value => value * 100), borderColor: "#2ea86e", backgroundColor: "rgba(46,168,110,.14)", fill: true, pointRadius: 0, borderWidth: 1, tension: 0.15, yAxisID: "drawdown" }
        ]
      },
      options: {
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        plugins: { legend: { labels: { color: "#8b949e" } } },
        scales: {
          x: { ticks: { color: "#8b949e", maxTicksLimit: 12 }, grid: { color: "#21262d" } },
          nav: { position: "left", ticks: { color: "#8b949e", callback: value => "¥" + (value / 1000).toFixed(1) + "k" }, grid: { color: "#21262d" } },
          drawdown: { position: "right", ticks: { color: "#2ea86e", callback: value => value + "%" }, grid: { drawOnChartArea: false } }
        }
      }
    });

    document.getElementById("backtest-pairs").innerHTML = result.pairedTrades.length
      ? result.pairedTrades.map(trade => `<tr><td>${trade.buyDate}</td><td>${trade.sellDate}</td><td>${trade.name} (${trade.code})</td><td class="num">${fmt(trade.holdingDays, 0)}</td><td class="num ${cls(trade.returnPct)}">${pct(trade.returnPct)}</td></tr>`).join("")
      : `<tr><td colspan="5">区间内没有完整的买入/卖出配对。</td></tr>`;
    document.getElementById("backtest-benchmarks").innerHTML = `
      <tr><td>持有现金</td><td class="num">0.0%</td><td>基准收益为 0%</td></tr>
      <tr><td>平均持有期收益</td><td class="num ${cls(result.benchmarks.averageHoldingReturn)}">${pct(result.benchmarks.averageHoldingReturn)}</td><td>${result.pairedTrades.length} 笔 FIFO 配对的等权平均收益</td></tr>`;
    results.hidden = false;
  }

  function bindEvents() {
    window.addEventListener("hashchange", () => showTab(currentTab()));
    document.getElementById("trade-side").addEventListener("change", renderTrades);
    document.getElementById("trade-query").addEventListener("input", renderTrades);
    document.getElementById("strategy-filters").addEventListener("click", event => {
      const button = event.target.closest("[data-category]");
      if (!button) return;
      state.strategyCategory = button.dataset.category;
      renderStrategies();
    });
    document.getElementById("tune-param").addEventListener("change", renderTuneList);
    document.getElementById("tune-query").addEventListener("input", renderTuneList);
    document.getElementById("live-toggle").addEventListener("click", () => {
      state.livePaused = !state.livePaused;
      const button = document.getElementById("live-toggle");
      button.textContent = state.livePaused ? "继续刷新" : "暂停刷新";
      button.setAttribute("aria-pressed", String(state.livePaused));
      if (!state.livePaused) refreshLiveQuotes();
    });
    document.getElementById("run-backtest").addEventListener("click", runBacktest);
    document.querySelectorAll("[data-range]").forEach(button => {
      button.addEventListener("click", () => {
        const navDates = DATA.nav_series.map(point => point.date);
        const end = navDates[navDates.length - 1];
        document.getElementById("backtest-end").value = end;
        if (button.dataset.range === "all") {
          document.getElementById("backtest-start").value = navDates[0];
        } else {
          const startDate = new Date(`${end}T00:00:00Z`);
          startDate.setUTCMonth(startDate.getUTCMonth() - (button.dataset.range === "1m" ? 1 : 3));
          const proposed = startDate.toISOString().slice(0, 10);
          document.getElementById("backtest-start").value = proposed < navDates[0] ? navDates[0] : proposed;
        }
        runBacktest();
      });
    });
  }

  async function boot() {
    if (typeof DATA === "undefined") {
      document.getElementById("meta-sub").textContent = "看板数据加载失败。";
      return;
    }
    document.getElementById("meta-sub").textContent =
      `数据来源: ${DATA.meta.source} · 统计区间: ${DATA.meta.period} · 生成于 ${DATA.meta.generated}`;
    document.getElementById("footer").textContent =
      `Hermes 策略工作台 · 数据截止 ${DATA.meta.period.split("~").pop().trim()} · 涨红跌绿 · 仅供策略研究参考，不构成投资建议`;

    const navDates = DATA.nav_series.map(point => point.date);
    const startInput = document.getElementById("backtest-start");
    const endInput = document.getElementById("backtest-end");
    startInput.min = navDates[0];
    startInput.max = navDates[navDates.length - 1];
    startInput.value = navDates[0];
    endInput.min = navDates[0];
    endInput.max = navDates[navDates.length - 1];
    endInput.value = navDates[navDates.length - 1];

    renderOverview();
    renderAccount();
    renderTrades();
    renderStrategies();
    renderEvolution();
    renderJobs();
    renderLiveShell();
    bindEvents();
    showTab(currentTab());

    await detectLiveMode();
    await refreshPortfolio();
    await refreshLiveQuotes();
    if (state.tab === "live") await refreshGmStrategy();

    setInterval(() => {
      if (!state.liveMode || state.livePaused) {
        document.getElementById("live-countdown").textContent = state.liveMode ? "刷新已暂停" : "需本地服务";
        return;
      }
      document.getElementById("live-countdown").textContent = `${state.liveSeconds} 秒后刷新`;
      if (state.liveSeconds > 0) state.liveSeconds -= 1;
    }, 1000);
    setInterval(() => {
      if (state.liveMode && !state.livePaused) refreshLiveQuotes();
    }, 10000);
    setInterval(() => {
      if (state.liveMode) refreshGmStrategy();
    }, 60000);
  }

  boot();
})();
