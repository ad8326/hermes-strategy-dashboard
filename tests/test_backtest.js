const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.resolve(__dirname, "..");
const context = { console, globalThis: {} };
context.globalThis = context;
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(root, "data.js"), "utf8").replace("const DATA", "var DATA"), context);
vm.runInContext(fs.readFileSync(path.join(root, "backtest.js"), "utf8"), context);

const result = context.Backtester.run(context.DATA.nav_series[0].date, context.DATA.nav_series.at(-1).date);
if (!result.range.nav_series.length) throw new Error("全区间回测没有净值");
if (result.trades.count !== 29) throw new Error(`平仓笔数异常: ${result.trades.count}`);
if (!(result.nav.cumulativeReturn < 0)) throw new Error("全区间累计收益应为负");
if (!result.pairedTrades.length) throw new Error("FIFO 配对为空");
console.log(JSON.stringify({
  days: result.range.nav_series.length,
  sells: result.trades.count,
  pairs: result.pairedTrades.length,
  cumulativeReturn: result.nav.cumulativeReturn
}));
