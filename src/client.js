// dsh-deepseek-usage-card — browser half.
// Hand-written plain script using the same ModuleLoader format as the working
// dsh-fenggu-time 0.1.2 client bundle. No JSX, no bundler, no dependencies.
window.__ModuleLoader__.load({
  id: "dsh-deepseek-usage-card",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
    const React = require("react");
    const ReactDOM = require("react-dom");
    const h = React.createElement;

    const API = "/dsh-usage-card/api";
    const STYLE_ID = "dsuc-style";
    let csrf = "";

    const PERIOD_OPTIONS = [
      ["day", "日"],
      ["week", "周"],
      ["month", "月"],
      ["quarter", "季"],
      ["year", "年"],
    ];
    const METRIC_DEFS = [
      { key: "unitRequests", name: "单位请求量" },
      { key: "unitOutput", name: "单位输出" },
      { key: "outputRate", name: "输出率" },
      { key: "cacheHitRate", name: "缓存命中率" },
      { key: "unitTokens", name: "单位tok量" },
      { key: "outputPerRequest", name: "输出请求比" },
      { key: "requestsPerInput", name: "请求输入比" },
      { key: "peakValley", name: "峰谷消耗比", optional: true },
    ];
    const WEEKDAY_OPTIONS = [
      [1, "周一"], [2, "周二"], [3, "周三"], [4, "周四"], [5, "周五"], [6, "周六"], [0, "周日"],
    ];
    const CHART_METRICS = [
      ["cost", "费用"], ["tokens", "Token"], ["hitRate", "缓存命中率"], ["peakValley", "峰谷比"],
    ];
    const CHART_COLORS = { cost: "#4d6bfe", tokens: "#15803d", hitRate: "#d97706", peakValley: "#9333ea" };

    const CSS = [
      ".dsuc-root{position:fixed;inset:0;pointer-events:none;z-index:1290;font:12px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;color:var(--dsw-alias-label-primary,#1f2328);}",
      ".dsuc-bar{pointer-events:auto;-webkit-app-region:no-drag;position:fixed;top:9px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:8px;height:24px;max-width:min(880px,calc(100vw - 300px));padding:0 2px;border:0;border-radius:0;background:transparent;box-shadow:none;white-space:nowrap;cursor:pointer;font:inherit;color:inherit;overflow:hidden;user-select:none;}",
      ".dsuc-bar:hover{color:var(--dsw-alias-brand-primary,#4d6bfe);}",
      ".dsuc-bar *{-webkit-app-region:no-drag;pointer-events:none;}",
      ".dsuc-bar strong{font-weight:600;letter-spacing:.1px;} .dsuc-bar .dsuc-muted{color:var(--dsw-alias-label-secondary,#667085);font-size:11px;}",
      ".dsuc-dot{width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary,#16a34a);flex:none;} .dsuc-dot.off{background:var(--dsw-alias-state-error-primary,#dc2626);} .dsuc-dot.warn{background:var(--dsw-alias-state-warn-primary,#d97706);}",
      ".dsuc-panel{pointer-events:auto;position:fixed;top:42px;left:50%;transform:translateX(-50%);width:min(760px,calc(100vw - 32px));max-height:min(76vh,780px);overflow:auto;box-sizing:border-box;padding:14px 16px 16px;border-radius:14px;border:1px solid var(--dsw-alias-border-l1,rgba(15,23,42,.14));background:var(--dsw-alias-bg-layer-1,#fff);box-shadow:0 16px 48px rgba(15,23,42,.18);}",
      ".dsuc-head{display:flex;align-items:center;gap:10px;margin-bottom:8px;} .dsuc-title{font-size:15px;font-weight:650;} .dsuc-grow{flex:1;}",
      ".dsuc-x{border:0;background:transparent;color:var(--dsw-alias-label-secondary,#667085);font-size:18px;line-height:1;padding:2px 6px;border-radius:6px;cursor:pointer;} .dsuc-x:hover{background:var(--dsw-alias-bg-layer-2,#f2f4f7);}",
      ".dsuc-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 10px;}",
      ".dsuc-btn{border:1px solid var(--dsw-alias-border-l1,rgba(15,23,42,.16));background:var(--dsw-alias-bg-layer-2,#f5f6f8);color:var(--dsw-alias-label-primary,#1f2328);border-radius:8px;padding:4px 10px;font:inherit;line-height:1.45;cursor:pointer;} .dsuc-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary,#4d6bfe);} .dsuc-btn:disabled{opacity:.5;cursor:default;}",
      ".dsuc-btn.dsuc-primary{background:var(--dsw-alias-brand-primary,#4d6bfe);border-color:transparent;color:#fff;}",
      ".dsuc-btn.dsuc-danger{color:var(--dsw-alias-state-error-primary,#dc2626);} .dsuc-btn.dsuc-active{border-color:var(--dsw-alias-brand-primary,#4d6bfe);color:var(--dsw-alias-brand-primary,#4d6bfe);background:var(--dsw-alias-bg-layer-1,#fff);}",
      ".dsuc-btn.dsuc-small{padding:2px 8px;font-size:11px;}",
      ".dsuc-copy{border:1px solid rgba(77,107,254,.28);background:rgba(77,107,254,.09);color:var(--dsw-alias-brand-primary,#4d6bfe);border-radius:6px;padding:1px 8px;margin-left:4px;font:inherit;font-size:11.5px;line-height:1.5;cursor:pointer;vertical-align:1px;} .dsuc-copy:hover{background:rgba(77,107,254,.16);} body[data-ds-dark-theme] .dsuc-copy{background:rgba(125,150,255,.14);border-color:rgba(125,150,255,.35);}",
      ".dsuc-stack{display:flex;flex-direction:column;gap:10px;} .dsuc-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;} .dsuc-between{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;}",
      ".dsuc-fresh{font-size:11px;color:var(--dsw-alias-label-secondary,#667085);}",
      ".dsuc-banner{border-radius:9px;padding:8px 10px;font-size:12px;white-space:pre-wrap;} .dsuc-banner.info{background:rgba(77,107,254,.08);border:1px solid rgba(77,107,254,.28);} .dsuc-banner.warn{background:rgba(217,119,6,.09);border:1px solid rgba(217,119,6,.32);} .dsuc-banner.error{background:rgba(220,38,38,.08);border:1px solid rgba(220,38,38,.30);}",
      ".dsuc-alert{font-size:12px;border-radius:8px;padding:6px 9px;} .dsuc-alert.warn{background:rgba(217,119,6,.09);border:1px solid rgba(217,119,6,.25);} .dsuc-alert.error{background:rgba(220,38,38,.08);border:1px solid rgba(220,38,38,.25);} .dsuc-alert.info{background:rgba(77,107,254,.07);border:1px solid rgba(77,107,254,.22);}",
      ".dsuc-block{border:1px solid var(--dsw-alias-border-l1,rgba(15,23,42,.12));border-radius:11px;padding:10px 12px;background:var(--dsw-alias-bg-layer-1,#fff);}",
      ".dsuc-block-head{display:flex;justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap;margin-bottom:7px;} .dsuc-block-title{font-weight:650;font-size:13px;} .dsuc-badge{display:inline-flex;align-items:center;border-radius:99px;padding:1px 7px;font-size:10px;border:1px solid var(--dsw-alias-border-l1,rgba(15,23,42,.16));color:var(--dsw-alias-label-secondary,#667085);margin-left:5px;vertical-align:1px;} .dsuc-badge.brand{color:var(--dsw-alias-brand-primary,#4d6bfe);border-color:rgba(77,107,254,.3);} .dsuc-badge.warn{color:var(--dsw-alias-state-warn-primary,#d97706);border-color:rgba(217,119,6,.3);}",
      ".dsuc-metrics{display:grid;grid-template-columns:repeat(auto-fill,minmax(148px,1fr));gap:7px;}",
      ".dsuc-metric{background:var(--dsw-alias-bg-layer-2,#f6f7f9);border-radius:8px;padding:6px 8px;min-width:0;} .dsuc-mlabel{font-size:11px;color:var(--dsw-alias-label-secondary,#667085);} .dsuc-mvalue{font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;}",
      ".dsuc-raw{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:3px 10px;margin-top:8px;font-size:11px;color:var(--dsw-alias-label-secondary,#667085);font-variant-numeric:tabular-nums;} .dsuc-raw>div{min-width:0;white-space:nowrap;} .dsuc-raw b{font-weight:500;color:var(--dsw-alias-label-primary,#1f2328);}",
      ".dsuc-note{font-size:11px;color:var(--dsw-alias-label-secondary,#667085);margin-top:7px;}",
      ".dsuc-empty{padding:10px 4px;color:var(--dsw-alias-label-secondary,#667085);}",
      ".dsuc-compare{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:7px;} .dsuc-chip{background:var(--dsw-alias-bg-layer-2,#f6f7f9);border-radius:8px;padding:6px 8px;} .dsuc-chip .k{font-size:11px;color:var(--dsw-alias-label-secondary,#667085);} .dsuc-chip .v{font-weight:600;font-variant-numeric:tabular-nums;}",
      ".dsuc-chart-card{background:#fff;border-radius:10px;padding:6px 4px 4px;border:1px solid rgba(15,23,42,.08);} .dsuc-chart-card .dsuc-row{padding:0 8px 4px;}",
      ".dsuc-section{border-top:1px solid var(--dsw-alias-border-l1,rgba(15,23,42,.10));padding-top:11px;margin-top:11px;} .dsuc-section:first-child{border-top:0;margin-top:0;padding-top:0;} .dsuc-section-title{font-weight:650;font-size:13px;margin-bottom:7px;}",
      ".dsuc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:8px 14px;} .dsuc-field{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--dsw-alias-label-secondary,#667085);} .dsuc-field.wide{grid-column:1/-1;}",
      ".dsuc-input{box-sizing:border-box;width:100%;background:var(--dsw-alias-bg-layer-2,#f6f7f9);border:1px solid var(--dsw-alias-border-l1,rgba(15,23,42,.16));color:var(--dsw-alias-label-primary,#1f2328);border-radius:7px;padding:4px 8px;font:inherit;line-height:1.45;} .dsuc-input:focus{outline:1px solid var(--dsw-alias-brand-primary,#4d6bfe);outline-offset:0;} .dsuc-input.dsuc-num{width:96px;}",
      ".dsuc-dec{display:grid;grid-template-columns:repeat(auto-fill,minmax(152px,1fr));gap:6px 10px;} .dsuc-dec label{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;color:var(--dsw-alias-label-secondary,#667085);} .dsuc-dec select{width:58px;}",
      ".dsuc-mono{font-family:Consolas,Menlo,monospace;font-size:11px;word-break:break-all;}",
      ".dsuc-details{padding:0;} .dsuc-details summary{cursor:pointer;color:var(--dsw-alias-label-secondary,#667085);font-size:11px;padding:4px 0;}",
      ".dsuc-root{font-size:13px;line-height:1.5;}",
      ".dsuc-bar{gap:9px;height:26px;max-width:min(960px,calc(100vw - 300px));font-size:13px;} .dsuc-bar .dsuc-muted{font-size:12px;}",
      ".dsuc-panel{display:flex;flex-direction:column;overflow:hidden;padding:0;width:min(780px,calc(100vw - 32px));max-height:min(78vh,800px);}",
      ".dsuc-panel-head{flex:none;padding:14px 16px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,rgba(15,23,42,.10));background:var(--dsw-alias-bg-layer-1,#fff);}",
      ".dsuc-panel-body{flex:1 1 auto;min-height:0;overflow:auto;padding:10px 16px 16px;}",
      ".dsuc-title{font-size:17px;} .dsuc-head{margin-bottom:6px;} .dsuc-tabs{margin:6px 0 6px;} .dsuc-panel-fresh{margin:0 0 2px;}",
      ".dsuc-btn{font-size:13px;} .dsuc-btn.dsuc-small{font-size:12px;}",
      ".dsuc-alert{font-size:13px;} .dsuc-alert.good{background:rgba(22,163,74,.09);border:1px solid rgba(22,163,74,.28);color:#166534;}",
      ".dsuc-block-title{font-size:15px;} .dsuc-section-title{font-size:14px;} .dsuc-badge{font-size:11px;}",
      ".dsuc-metrics{grid-template-columns:repeat(auto-fill,minmax(158px,1fr));gap:8px;} .dsuc-metric{padding:7px 9px;} .dsuc-mlabel{font-size:12px;} .dsuc-mvalue{font-size:15px;}",
      ".dsuc-raw-details{margin-top:8px;border-top:1px solid var(--dsw-alias-border-l1,rgba(15,23,42,.08));padding-top:6px;} .dsuc-raw-details summary{cursor:pointer;font-size:12px;color:var(--dsw-alias-label-secondary,#667085);user-select:none;} .dsuc-raw-details .dsuc-raw{margin-top:6px;font-size:12px;}",
      ".dsuc-compare .dsuc-chip .k{font-size:12px;} .dsuc-compare .dsuc-chip .v{font-size:14px;}",
      ".dsuc-field,.dsuc-dec label{font-size:12px;} .dsuc-fresh{font-size:12px;}",
      ".dsuc-help{font-size:12.5px;line-height:1.65;color:var(--dsw-alias-label-secondary,#667085);} .dsuc-help h4{font-size:14px;margin:14px 0 5px;color:var(--dsw-alias-label-primary,#1f2328);} .dsuc-help h4:first-child{margin-top:0;} .dsuc-help p{margin:0 0 5px;} .dsuc-help ul{margin:0 0 5px;padding-left:18px;} .dsuc-help li{margin:1px 0;} .dsuc-help code{font-family:Consolas,Menlo,monospace;font-size:11px;background:var(--dsw-alias-bg-layer-2,#f5f6f8);padding:0 4px;border-radius:4px;}",
      ".dsuc-tone-red{color:#9d1f1f!important;} .dsuc-tone-orange{color:#8a5a18!important;} .dsuc-tone-green{color:#1f5c3a!important;} body[data-ds-dark-theme] .dsuc-tone-red{color:#f3b4b4!important;} body[data-ds-dark-theme] .dsuc-tone-orange{color:#ead09a!important;} body[data-ds-dark-theme] .dsuc-tone-green{color:#a9d9bf!important;}",
      ".dsuc-bar{top:8px;height:28px;max-width:min(1000px,calc(100vw - 300px));font-size:14px;gap:10px;} .dsuc-bar .dsuc-muted{font-size:13px;} .dsuc-bar strong{font-weight:650;}",
      "@media (max-width:1100px){.dsuc-bar .dsuc-optional{display:none;}}",
      "@media (max-width:1000px){.dsuc-bar{max-width:calc(100vw - 24px);} .dsuc-bar .dsuc-optional{display:none;}}",
      "@media (max-width:760px){.dsuc-raw{grid-template-columns:repeat(2,minmax(0,1fr));}}",
    ].join("\n");

    function ensureStyles() {
      if (typeof document === "undefined") return;
      var existing = document.getElementById(STYLE_ID);
      if (existing !== null) {
        existing.textContent = CSS;
        return;
      }
      var style = document.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }

    function pad2(n) { return String(n).padStart(2, "0"); }
    function formatMoney(v) {
      if (v === null || v === undefined || !Number.isFinite(Number(v))) return "N/A";
      const n = Number(v);
      if (n !== 0 && Math.abs(n) < 0.01) return "¥" + n.toFixed(4);
      return "¥" + n.toFixed(2);
    }
    function formatInt(v) {
      if (v === null || v === undefined || !Number.isFinite(Number(v))) return "N/A";
      return Number(v).toLocaleString("zh-CN");
    }
    function formatCompact(v) {
      if (v === null || v === undefined || !Number.isFinite(Number(v))) return "—";
      const n = Number(v);
      if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(1) + "B";
      if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + "M";
      if (Math.abs(n) >= 1e3) return (n / 1e3).toFixed(1) + "K";
      return String(Math.round(n));
    }
    function shortTime(text) {
      if (typeof text !== "string") return "N/A";
      return text.length >= 16 ? text.slice(5) : text;
    }
    function dateRange(summary) {
      if (!summary) return "";
      return summary.fromDate === summary.toDate ? summary.fromDate : summary.fromDate + " ~ " + summary.toDate;
    }
    function pctText(v) { return v === null || v === undefined ? "N/A" : (v > 0 ? "+" : "") + Number(v).toFixed(1) + "%"; }
    function pointsText(v) { return v === null || v === undefined ? "N/A" : (v > 0 ? "+" : "") + Number(v).toFixed(2) + " 百分点"; }
    function metricValue(summary, key) {
      const m = summary && summary.metrics ? summary.metrics[key] : null;
      return m ? m.display : "N/A";
    }
    function moneyShort(summary) {
      if (!summary || !summary.hasData) return "—";
      const r = summary.totals ? summary.totals.R : null;
      return r === null || r === undefined ? "N/A" : formatMoney(r);
    }
    /** Top-bar cache-hit-rate thresholds: <90 red, 90–<95 orange, >=95 green. */
    function hitTone(rate) {
      if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return "neutral";
      const n = Number(rate);
      if (n < 90) return "red";
      if (n < 95) return "orange";
      return "green";
    }
    /** Top-bar budget tone: <=100% green, >100% through 120% orange, >120% red. */
    function budgetTone(actual, budget, enabled, hasData) {
      if (hasData === false || actual === null || actual === undefined || !Number.isFinite(Number(actual))) return "neutral";
      const a = Number(actual);
      const b = Number(budget);
      if (enabled === true && Number.isFinite(b) && b > 0) {
        if (a > b * 1.2) return "red";
        if (a > b) return "orange";
      }
      return "green";
    }
    /** Weekly reference = 25% of monthly budget + 100% of daily budget. */
    function weekBudgetReference(config) {
      if (!config || config.budgetEnabled !== true) return null;
      const daily = Number(config.dailyBudget);
      const monthly = Number(config.monthlyBudget);
      if (!Number.isFinite(daily) || daily <= 0 || !Number.isFinite(monthly) || monthly <= 0) return null;
      return monthly * 0.25 + daily;
    }
    /** Week cost uses the same 100%/120% thresholds against its budget reference. */
    function weekCostTone(actual, config, hasData) {
      if (hasData === false) return "neutral";
      const enabled = Boolean(config && config.budgetEnabled === true);
      return budgetTone(actual, weekBudgetReference(config), enabled, hasData);
    }
    /** Week hit rate is only shown while it is an orange/red warning. */
    function showWeekHit(tone) {
      return tone === "red" || tone === "orange";
    }
    function chartValue(v, metric, capPercent) {
      if (typeof v !== "number" || !Number.isFinite(v)) return v;
      if (metric === "hitRate") return Math.max(0, Math.min(100, v));
      if (metric === "peakValley") {
        const cap = Number(capPercent);
        if (Number.isFinite(cap) && cap >= 0) return Math.min(v, cap);
      }
      return v;
    }
    /** Chart y-range: default [min*0.9, max*1.1]; hit rate is always [min*0.9, 100]. */
    function chartRange(values, metric, capPercent) {
      const numeric = (Array.isArray(values) ? values : [])
        .map((v) => chartValue(v, metric, capPercent))
        .filter((v) => typeof v === "number" && Number.isFinite(v));
      if (numeric.length === 0) return null;
      const rawMin = Math.min(...numeric);
      const rawMax = Math.max(...numeric);
      if (metric === "hitRate") return { lo: rawMin * 0.9, hi: 100 };
      let lo = rawMin * 0.9;
      let hi = rawMax * 1.1;
      if (metric === "peakValley") {
        const cap = Number(capPercent);
        if (Number.isFinite(cap) && cap >= 0) {
          lo = Math.min(lo, cap);
          hi = Math.min(hi, cap);
        }
      }
      if (!(hi > lo)) {
        const cap = Number(capPercent);
        if (metric === "peakValley" && Number.isFinite(cap) && cap >= 0 && lo >= cap) hi = lo;
        else hi = lo + 1;
        if (metric === "peakValley" && Number.isFinite(cap) && cap >= 0) hi = Math.min(hi, cap);
      }
      return { lo: lo, hi: hi };
    }
    function chartValueText(v, metric) {
      if (typeof v !== "number" || !Number.isFinite(v)) return "N/A";
      if (metric === "cost") return formatMoney(v);
      if (metric === "tokens") return formatCompact(v);
      return Number(v).toFixed(2) + "%";
    }
    function toDraft(config) {
      return {
        intervalHours: config.intervalHours,
        weekStart: config.weekStart,
        decimals: { ...config.decimals },
        budgetEnabled: config.budgetEnabled === true,
        dailyBudget: config.dailyBudget === null || config.dailyBudget === undefined ? "" : String(config.dailyBudget),
        monthlyBudget: config.monthlyBudget === null || config.monthlyBudget === undefined ? "" : String(config.monthlyBudget),
        peakValleyCapPercent: String(config.peakValleyCapPercent),
        initialBackfillDays: String(config.initialBackfillDays),
      };
    }
    function daysInMonth(monthKey) {
      const [y, m] = monthKey.split("-").map(Number);
      return new Date(Date.UTC(y, m, 0)).getUTCDate();
    }
    function isDateKey(value) { return /^\d{4}-\d{2}-\d{2}$/.test(value); }
    function isMonthKey(value) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(value); }

    async function requestState(view) {
      let response;
      try {
        response = await fetch(API + "/state?view=" + encodeURIComponent(view), { cache: "no-store" });
      } catch (error) {
        throw new Error("无法连接宿主插件接口（请确认插件已加载）");
      }
      let body = null;
      try { body = await response.json(); } catch (error) { body = null; }
      if (!response.ok || !body || body.ok !== true) {
        throw new Error((body && body.error) || ("读取状态失败（HTTP " + response.status + "）"));
      }
      return body;
    }
    async function postAction(action, payload) {
      const response = await fetch(API + "/action", {
        method: "POST",
        headers: { "content-type": "application/json", "x-dsuc-token": csrf },
        body: JSON.stringify({ action: action, ...(payload || {}) }),
      });
      let body = null;
      try { body = await response.json(); } catch (error) { body = null; }
      if (!response.ok || !body || body.ok !== true) {
        const message = (body && body.error) || ("请求失败（HTTP " + response.status + "）");
        throw new Error(message);
      }
      return body;
    }
    function downloadText(filename, mime, content) {
      const blob = new Blob([content], { type: mime + ";charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    function downloadBlob(filename, blob) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    async function copyText(text) {
      try {
        if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(text);
          return;
        }
      } catch (error) {
        // Fall back to a selected textarea when the clipboard API is blocked.
      }
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand("copy"); } finally { area.remove(); }
      if (!ok) throw new Error("复制失败，请手动选择命令文本");
    }
    function exportSvg(svg, filename) {
      if (!svg) throw new Error("图表尚未渲染");
      const clone = svg.cloneNode(true);
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      clone.setAttribute("width", "1360");
      clone.setAttribute("height", "400");
      clone.querySelectorAll("[data-dsuc-tooltip]").forEach((el) => el.remove());
      const xml = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(clone);
      downloadText(filename, "image/svg+xml", xml);
    }
    function exportPng(svg, filename) {
      if (!svg) throw new Error("图表尚未渲染");
      return new Promise((resolve, reject) => {
        const clone = svg.cloneNode(true);
        clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        clone.setAttribute("width", "1360");
        clone.setAttribute("height", "400");
        clone.querySelectorAll("[data-dsuc-tooltip]").forEach((el) => el.remove());
        const xml = new XMLSerializer().serializeToString(clone);
        const svgBlob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
        const url = URL.createObjectURL(svgBlob);
        const img = new Image();
        img.onload = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = 1360;
            canvas.height = 400;
            const ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(url);
            canvas.toBlob((blob) => {
              if (blob) { downloadBlob(filename, blob); resolve(); }
              else reject(new Error("PNG 导出失败"));
            }, "image/png");
          } catch (error) {
            URL.revokeObjectURL(url);
            reject(error);
          }
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("PNG 导出失败")); };
        img.src = url;
      });
    }

    function Btn(props) {
      const cls = "dsuc-btn" + (props.kind === "primary" ? " dsuc-primary" : props.kind === "danger" ? " dsuc-danger" : "") + (props.active ? " dsuc-active" : "") + (props.small ? " dsuc-small" : "");
      return h("button", { type: "button", className: cls, onClick: props.onClick, disabled: props.disabled === true, title: props.title, "aria-label": props.ariaLabel, style: props.style }, props.children);
    }
    function Seg(props) {
      return h("div", { className: "dsuc-row", role: "group", "aria-label": props.label }, (props.options || []).map(([value, label]) =>
        h(Btn, { key: value, small: true, active: props.value === value, disabled: props.disabled === true, onClick: () => props.onChange(value) }, label)
      ));
    }
    function Badge(props) {
      return h("span", { className: "dsuc-badge" + (props.kind ? " " + props.kind : "") }, props.children);
    }
    function MetricGrid(props) {
      const summary = props.summary;
      const totals = summary.totals || {};
      const visible = METRIC_DEFS.filter((def) => {
        if (!def.optional) return true;
        // Optional peak/valley data is hidden unless the record actually carries it.
        return totals.Rhigh !== null && totals.Rhigh !== undefined && totals.Rlow !== null && totals.Rlow !== undefined && summary.metrics.peakValley.value !== null;
      });
      return h("div", { className: "dsuc-metrics" }, visible.map((def) => {
        const metric = summary.metrics[def.key];
        return h("div", { key: def.key, className: "dsuc-metric" },
          h("div", { className: "dsuc-mlabel" }, metric ? metric.name : def.name),
          h("div", { className: "dsuc-mvalue" }, metric ? metric.display : "N/A")
        );
      }));
    }
    function PeriodBlock(props) {
      const summary = props.summary;
      const totals = summary.totals || {};
      const cov = summary.coverage || {};
      const has = summary.hasData === true;
      const badges = [];
      if (summary.ongoing) badges.push(h(Badge, { key: "ongoing", kind: "brand" }, "进行中"));
      if (!has) badges.push(h(Badge, { key: "empty", kind: "warn" }, "暂无数据"));
      else if (!cov.complete) badges.push(h(Badge, { key: "partial", kind: "warn" }, "数据不完整"));
      const raw = [
        ["a 缓存命中", formatInt(totals.a)],
        ["b 缓存未命中", formatInt(totals.b)],
        ["c 输出", formatInt(totals.c)],
        ["d 总 Token", formatInt(totals.d)],
        ["Q 请求次数", totals.Q === null || totals.Q === undefined ? "N/A" : formatInt(totals.Q)],
        ["R 消费", formatMoney(totals.R)],
      ];
      if (totals.Rhigh !== null && totals.Rhigh !== undefined && totals.Rlow !== null && totals.Rlow !== undefined) {
        raw.push(["Rhigh 峰时", formatMoney(totals.Rhigh)]);
        raw.push(["Rlow 谷时", formatMoney(totals.Rlow)]);
      }
      const coverageText = has ? "覆盖 " + cov.coveredCells + "/" + cov.expectedCells + (cov.complete ? "" : " · 有缺口") : "";
      const headMeta = [summary.throughDate ? "截至 " + summary.throughDate : "", coverageText].filter(Boolean).join(" · ");
      return h("div", { className: "dsuc-block" },
        h("div", { className: "dsuc-block-head" },
          h("div", null, h("span", { className: "dsuc-block-title" }, props.title || summary.label), " ", badges,
            h("span", { className: "dsuc-muted", style: { color: "var(--dsw-alias-label-secondary,#667085)", fontSize: "12px", marginLeft: "6px" } }, dateRange(summary))),
          h("div", { className: "dsuc-fresh" }, headMeta)
        ),
        has ? h(MetricGrid, { summary: summary }) : h("div", { className: "dsuc-empty" }, "暂无可用数据"),
        has ? h("details", { className: "dsuc-raw-details" },
          h("summary", null, "原始数据（a / b / c / d / Q / R）"),
          h("div", { className: "dsuc-raw" }, raw.map(([k, v]) => h("div", { key: k }, k + "：", h("b", null, v))))
        ) : null
      );
    }
    function TickText(props) {
      return h("text", { x: props.x, y: props.y, fill: "#667085", fontSize: "11", textAnchor: props.anchor || "start", dominantBaseline: "middle" }, props.children);
    }
    function LineChart(props) {
      const [hoverIndex, setHoverIndex] = React.useState(null);
      const chart = props.chart || { labels: [], series: {} };
      const labels = chart.labels || [];
      const values = (chart.series && chart.series[props.metric]) || [];
      const plotValues = values.map((v) => chartValue(v, props.metric, props.peakValleyCapPercent));
      const W = 680, H = 200, left = 54, right = 16, top = 16, bottom = 30;
      const range = chartRange(values, props.metric, props.peakValleyCapPercent);
      if (labels.length === 0 || range === null) {
        return h("div", { className: "dsuc-empty", style: { padding: "20px 12px", textAlign: "center", background: "#fff", borderRadius: "10px" } }, "该指标在当前周期暂无图表数据");
      }
      const hi = range.hi;
      const lo = range.lo;
      const plotW = W - left - right;
      const plotH = H - top - bottom;
      const xAt = (i) => labels.length === 1 ? left + plotW / 2 : left + (i / (labels.length - 1)) * plotW;
      const yAt = (v) => hi > lo ? H - bottom - ((v - lo) / (hi - lo)) * plotH : H - bottom - plotH / 2;
      const paths = [];
      let current = "";
      for (let i = 0; i < plotValues.length; i += 1) {
        const v = plotValues[i];
        if (typeof v !== "number" || !Number.isFinite(v)) { if (current !== "") { paths.push(current); current = ""; } continue; }
        current += (current === "" ? "M" : " L") + xAt(i).toFixed(1) + " " + yAt(v).toFixed(1);
      }
      if (current !== "") paths.push(current);
      const span = Math.abs(hi - lo);
      const tickFormat = (v) => {
        if (props.metric === "cost") return "¥" + Number(v).toFixed(span > 0 && span < 0.1 ? 4 : 2);
        if (props.metric === "tokens") return formatCompact(v);
        return Number(v).toFixed(span > 0 && span < 20 ? (span < 3 ? 2 : 1) : 0) + "%";
      };
      const ticks = [hi, (hi + lo) / 2, lo];
      const xTickIndexes = Array.from(new Set(labels.length === 1 ? [0] : [0, Math.floor((labels.length - 1) / 2), labels.length - 1]));
      const color = CHART_COLORS[props.metric] || "#4d6bfe";
      const hoverValue = hoverIndex === null ? null : plotValues[hoverIndex];
      const hoverText = hoverIndex !== null && typeof hoverValue === "number" && Number.isFinite(hoverValue)
        ? labels[hoverIndex] + "：" + chartValueText(hoverValue, props.metric)
        : "";
      return h("svg", { ref: props.svgRef, viewBox: "0 0 " + W + " " + H, width: "100%", role: "img", "aria-label": props.metricLabel + " 折线图", style: { display: "block", maxHeight: "240px" } },
        h("rect", { x: 0, y: 0, width: W, height: H, fill: "#ffffff" }),
        ticks.map((tick, i) => {
          const y = yAt(tick);
          return h(React.Fragment, { key: "tick" + i },
            h("line", { x1: left, x2: W - right, y1: y, y2: y, stroke: "#e5e7eb", strokeWidth: 1, strokeDasharray: i === 2 ? "0" : "3 3" }),
            h(TickText, { x: left - 8, y: y, anchor: "end" }, tickFormat(tick))
          );
        }),
        xTickIndexes.map((idx) => h(TickText, { key: "x" + idx, x: xAt(idx), y: H - 10, anchor: idx === 0 ? "start" : idx === labels.length - 1 ? "end" : "middle" }, labels[idx])),
        paths.map((d, i) => h("path", { key: "path" + i, d: d, fill: "none", stroke: color, strokeWidth: 2.6, strokeLinecap: "round", strokeLinejoin: "round" })),
        plotValues.map((v, i) => typeof v === "number" && Number.isFinite(v) ? h("g", { key: "dot" + i },
          h("circle", { cx: xAt(i), cy: yAt(v), r: 12, fill: "transparent", pointerEvents: "all", style: { cursor: "pointer" }, "aria-label": labels[i] + "：" + chartValueText(v, props.metric),
            onMouseEnter: () => setHoverIndex(i), onMouseMove: () => setHoverIndex(i), onMouseLeave: () => setHoverIndex((prev) => prev === i ? null : prev)
          }),
          h("circle", { cx: xAt(i), cy: yAt(v), r: labels.length > 45 ? 3.4 : 4.8, fill: color, stroke: "#ffffff", strokeWidth: 1.4, pointerEvents: "none" })
        ) : null),
        hoverIndex !== null && hoverText !== "" ? (() => {
          const x = xAt(hoverIndex);
          const y = yAt(hoverValue);
          const tipW = Math.max(72, hoverText.length * 6.8 + 18);
          let tipX = x + 10;
          if (tipX + tipW > W - right) tipX = x - tipW - 10;
          tipX = Math.max(left, Math.min(W - right - tipW, tipX));
          let tipY = y - 32;
          if (tipY < 2) tipY = y + 12;
          return h("g", { "data-dsuc-tooltip": "true", pointerEvents: "none" },
            h("rect", { x: tipX, y: tipY, width: tipW, height: 24, rx: 6, fill: "#111827" }),
            h("text", { x: tipX + 9, y: tipY + 16, fill: "#ffffff", fontSize: 11 }, hoverText)
          );
        })() : null
      );
    }
    function ChartPanel(props) {
      const svgRef = React.useRef(null);
      const chart = props.chart || { labels: [], series: {} };
      const metricLabel = (CHART_METRICS.find(([k]) => k === props.metric) || [null, "图表"])[1];
      const base = "deepseek-usage-" + props.view + "-" + props.metric;
      return h("div", { className: "dsuc-block" },
        h("div", { className: "dsuc-between", style: { marginBottom: "6px" } },
          h("div", { className: "dsuc-row" }, h("span", { className: "dsuc-block-title" }, "趋势图"), " ", h(Seg, { label: "图表指标", value: props.metric, options: CHART_METRICS, onChange: props.onMetric })),
          h("div", { className: "dsuc-row" },
            h(Btn, { small: true, disabled: chart.labels.length === 0, onClick: () => { try { exportSvg(svgRef.current, base + ".svg"); props.onNotice("已导出 SVG"); } catch (e) { props.onError(e.message || String(e)); } } }, "导出 SVG"),
            h(Btn, { small: true, disabled: chart.labels.length === 0, onClick: () => { exportPng(svgRef.current, base + ".png").then(() => props.onNotice("已导出 PNG")).catch((e) => props.onError(e.message || String(e))); } }, "导出 PNG")
          )
        ),
        h("div", { className: "dsuc-chart-card" }, h(LineChart, { chart: chart, metric: props.metric, metricLabel: metricLabel, svgRef: svgRef, peakValleyCapPercent: props.peakValleyCapPercent }))
      );
    }

    function App() {
      const [data, setData] = React.useState(null);
      const [open, setOpen] = React.useState(false);
      const [tab, setTab] = React.useState("overview");
      const [view, setView] = React.useState("week");
      const [chartMetric, setChartMetric] = React.useState("cost");
      const [draft, setDraft] = React.useState(null);
      const [dirty, setDirty] = React.useState(false);
      const [busy, setBusy] = React.useState(null);
      const [error, setError] = React.useState(null);
      const [connError, setConnError] = React.useState(null);
      const [notice, setNotice] = React.useState(null);
      const [tokenInput, setTokenInput] = React.useState("");
      const [importFile, setImportFile] = React.useState(null);
      const [importMode, setImportMode] = React.useState("merge");
      const [exportFormat, setExportFormat] = React.useState("json");
      const [exportMonth, setExportMonth] = React.useState("");
      const [deleteMonth, setDeleteMonth] = React.useState("");
      const [deleteYear, setDeleteYear] = React.useState("");
      const [delFrom, setDelFrom] = React.useState("");
      const [delTo, setDelTo] = React.useState("");
      const viewRef = React.useRef(view);
      const dirtyRef = React.useRef(false);
      const busyRef = React.useRef(false);
      const barRef = React.useRef(null);
      const panelRef = React.useRef(null);
      viewRef.current = view;
      dirtyRef.current = dirty;

      React.useEffect(() => {
        if (!notice) return undefined;
        const t = setTimeout(() => setNotice(null), 7000);
        return () => clearTimeout(t);
      }, [notice]);

      React.useEffect(() => {
        if (!open) return undefined;
        const onPointerDown = (event) => {
          const target = event.target;
          if (panelRef.current && panelRef.current.contains(target)) return;
          if (barRef.current && barRef.current.contains(target)) return;
          setOpen(false);
        };
        document.addEventListener("pointerdown", onPointerDown, true);
        return () => document.removeEventListener("pointerdown", onPointerDown, true);
      }, [open]);

      React.useEffect(() => {
        let alive = true;
        let retryTimer = null;
        let planTimer = null;
        const planNext = (doc) => {
          if (!alive) return;
          if (planTimer !== null) clearTimeout(planTimer);
          if (doc && doc.status && doc.status.phase === "pulling") {
            planTimer = setTimeout(() => {
              planTimer = null;
              if (alive) load();
            }, 3000);
            return;
          }
          const next = doc && doc.status && Number.isFinite(doc.status.nextPullAt) ? doc.status.nextPullAt : null;
          if (next === null) return;
          const delay = Math.max(5000, next + 15000 - Date.now());
          planTimer = setTimeout(() => {
            planTimer = null;
            if (alive) load();
          }, delay);
        };
        const load = async () => {
          try {
            const doc = await requestState(viewRef.current);
            if (!alive) return;
            csrf = doc.csrf || csrf;
            setConnError(null);
            setData(doc);
            setView(doc.view || viewRef.current);
            if (!dirtyRef.current) { setDraft(toDraft(doc.config)); setDirty(false); }
            planNext(doc);
          } catch (e) {
            if (alive) {
              setConnError(e && e.message ? e.message : "读取状态失败");
              if (retryTimer === null) {
                retryTimer = setTimeout(() => {
                  retryTimer = null;
                  if (alive) load();
                }, 2500);
              }
            }
          }
        };
        load();
        // The host's startup pull runs after its web server becomes ready. Check
        // a few times only around startup; afterwards read state only at the
        // next scheduled pull (+15s), on a failed connection, or after a
        // manual/scheduled pull is already in progress. No focus/open polling.
        const settleTimers = [6000, 15000, 30000].map((ms) => setTimeout(() => { if (alive) load(); }, ms));
        return () => {
          alive = false;
          settleTimers.forEach((timer) => clearTimeout(timer));
          if (retryTimer !== null) clearTimeout(retryTimer);
          if (planTimer !== null) clearTimeout(planTimer);
        };
      }, []);

      function absorb(doc) {
        if (!doc) return;
        csrf = doc.csrf || csrf;
        setConnError(null);
        setData(doc);
      }
      async function runBusy(kind, fn) {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(kind);
        setError(null);
        setNotice(null);
        try { await fn(); }
        catch (e) { setError(e && e.message ? e.message : String(e)); }
        finally { busyRef.current = false; setBusy(null); }
      }
      function markDirty() { dirtyRef.current = true; setDirty(true); }
      function updateDraft(patch) { markDirty(); setDraft((prev) => ({ ...prev, ...patch })); }
      function updateDecimal(key, value) { markDirty(); setDraft((prev) => ({ ...prev, decimals: { ...prev.decimals, [key]: Number(value) } })); }
      function resetDraft() { if (!data) return; setDraft(toDraft(data.config)); dirtyRef.current = false; setDirty(false); }
      function openTab(next) {
        setTab(next);
        if (next === "settings" && data) { setDraft(toDraft(data.config)); dirtyRef.current = false; setDirty(false); }
        setError(null);
      }
      function changeView(next) {
        if (next === view || busyRef.current) return;
        const previousView = view;
        setView(next);
        viewRef.current = next;
        runBusy("view", async () => {
          try {
            const doc = await requestState(next);
            absorb(doc);
            setView(doc.view || next);
            viewRef.current = doc.view || next;
          } catch (error) {
            setView(previousView);
            viewRef.current = previousView;
            throw error;
          }
        });
      }
      async function refreshNow() {
        await runBusy("refresh", async () => {
          const res = await postAction("refresh", { view: viewRef.current });
          absorb(res);
          if (res.status && res.status.lastError) setError("拉取失败：" + res.status.lastError.message);
          else setNotice("已刷新");
        });
      }
      async function saveToken() {
        const token = tokenInput.trim();
        if (!token) { setError("请粘贴平台 userToken（不是 API Key）"); return; }
        await runBusy("token", async () => {
          const res = await postAction("token", { token: token, view: viewRef.current });
          absorb(res);
          setTokenInput("");
          if (res.status && res.status.lastError) setError("凭据已保存，但首次拉取失败：" + res.status.lastError.message);
          else setNotice("平台凭据已保存，首次拉取成功");
        });
      }
      async function clearToken() {
        if (!window.confirm("清除本地保存的平台 userToken？历史用量数据会保留。")) return;
        await runBusy("clear-token", async () => {
          const res = await postAction("clear-token", { view: viewRef.current });
          absorb(res);
          setNotice("已清除本地凭据，历史数据保留");
        });
      }
      async function saveConfig() {
        if (!data || !draft) return;
        const previousBackfill = Number(data.config.initialBackfillDays);
        const patch = {
          intervalHours: Number(draft.intervalHours),
          weekStart: Number(draft.weekStart),
          decimals: Object.fromEntries(METRIC_DEFS.map((d) => [d.key, Number(draft.decimals[d.key])])),
          budgetEnabled: draft.budgetEnabled === true,
          dailyBudget: draft.dailyBudget === "" ? null : Number(draft.dailyBudget),
          monthlyBudget: draft.monthlyBudget === "" ? null : Number(draft.monthlyBudget),
          peakValleyCapPercent: Number(draft.peakValleyCapPercent),
          initialBackfillDays: Number(draft.initialBackfillDays),
        };
        await runBusy("config", async () => {
          const res = await postAction("config", { config: patch, view: viewRef.current });
          absorb(res);
          setDraft(toDraft(res.config));
          dirtyRef.current = false;
          setDirty(false);
          const wantsMoreHistory = patch.initialBackfillDays > previousBackfill && res.auth && res.auth.hasToken;
          let after = res;
          if (wantsMoreHistory) {
            setNotice("设置已保存，正在补拉更早的历史数据…");
            after = await postAction("refresh", { view: viewRef.current });
            absorb(after);
          }
          if (after.status && after.status.lastError) {
            setError("设置已保存，但补拉历史失败：" + after.status.lastError.message);
          } else {
            setNotice(wantsMoreHistory ? "设置已保存，并已补拉更早的历史数据" : "设置已保存");
          }
        });
      }
      async function exportNow() {
        const month = exportMonth.trim();
        if (month && !isMonthKey(month)) { setError("导出月份必须是 YYYY-MM"); return; }
        await runBusy("export", async () => {
          const res = await postAction("export", { format: exportFormat, month: month || null });
          downloadText(res.filename, res.mime, res.content);
          setNotice("已导出 " + res.filename);
        });
      }
      async function importNow() {
        if (!importFile) { setError("请选择要导入的 JSON 或 CSV 备份文件"); return; }
        if (!window.confirm("导入 " + importFile.name + "（模式：" + (importMode === "merge" ? "合并去重，已有记录优先" : "覆盖同键记录") + "）？导入前请确认已备份。")) return;
        await runBusy("import", async () => {
          let content;
          try { content = await importFile.text(); } catch (e) { throw new Error("读取备份文件失败"); }
          const format = importFile.name.toLowerCase().endsWith(".csv") ? "csv" : "json";
          const res = await postAction("import", { format: format, content: content, mode: importMode, view: viewRef.current });
          absorb(res.state);
          setImportFile(null);
          const st = res.stats || {};
          setNotice("导入完成：" + (st.recordsAdded || 0) + " 条新增，" + (st.recordsUpdated || 0) + " 条覆盖，" + (st.months || 0) + " 个月份");
        });
      }
      async function deleteConfirmed(label, fromDate, toDate) {
        if (!window.confirm("将删除 " + label + "（" + fromDate + " ~ " + toDate + "）的本地用量记录和覆盖标记。\n只影响本地数据，不动平台账号；若仍在平台可回补窗口，下次拉取可能重新写回。\n\n继续？")) return;
        if (!window.confirm("再次确认删除 " + label + "？此操作不可撤销（除非你有备份）。")) return;
        await runBusy("delete", async () => {
          const res = await postAction("delete", { fromDate: fromDate, toDate: toDate, view: viewRef.current });
          absorb(res.state);
          setNotice("已删除 " + label + "，移除 " + (res.deleted ? res.deleted.deletedRecords : 0) + " 条记录");
        });
      }
      function deleteMonthNow() {
        const month = deleteMonth.trim() || (data ? data.anchorDate.slice(0, 7) : "");
        if (!isMonthKey(month)) { setError("月份必须是 YYYY-MM"); return; }
        deleteConfirmed(month + " 整个月", month + "-01", month + "-" + pad2(daysInMonth(month)));
      }
      function deleteYearNow() {
        const year = deleteYear.trim() || (data ? data.anchorDate.slice(0, 4) : "");
        if (!/^\d{4}$/.test(year)) { setError("年份必须是 YYYY"); return; }
        deleteConfirmed(year + " 全年", year + "-01-01", year + "-12-31");
      }
      function deleteRangeNow() {
        if (!isDateKey(delFrom) || !isDateKey(delTo) || delFrom > delTo) { setError("请填写有效的起止日期（YYYY-MM-DD，且开始不晚于结束）"); return; }
        deleteConfirmed("日期范围", delFrom, delTo);
      }

      const st = data ? data.status : null;
      const offline = st && st.offline === true;
      const pulling = (st && st.phase === "pulling") || busy === "refresh" || busy === "token";
      let dotClass = "dsuc-dot";
      if (offline || error) dotClass += " off";
      else if (pulling) dotClass += " warn";

      const toneClass = (tone) => tone === "red" || tone === "orange" || tone === "green" ? "dsuc-tone-" + tone : "";
      const todayHas = !!(data && data.today && data.today.hasData);
      const weekHas = !!(data && data.week && data.week.hasData);
      const todayCostTone = data ? budgetTone(data.today?.totals?.R, data.config?.dailyBudget, data.config?.budgetEnabled, todayHas) : "neutral";
      const todayHitTone = data && data.today?.metrics?.cacheHitRate ? hitTone(data.today.metrics.cacheHitRate.value) : "neutral";
      const weekCostToneValue = data ? weekCostTone(data.week?.totals?.R, data.config, weekHas) : "neutral";
      const weekHitTone = data && data.week?.metrics?.cacheHitRate ? hitTone(data.week.metrics.cacheHitRate.value) : "neutral";

      const bar = h("button", { ref: barRef, type: "button", className: "dsuc-bar", "aria-expanded": open, "aria-label": "打开 DeepSeek 用量看板", title: "点击展开 / 收起用量看板", onClick: () => { if (!open) setTab("overview"); setOpen(!open); } },
        h("span", { className: dotClass, "aria-hidden": "true" }),
        h("strong", null, "DeepSeek 用量"),
        data ? h(React.Fragment, null,
          h("span", null, "今日 ", h("strong", { className: toneClass(todayCostTone) }, moneyShort(data.today))),
          data.today && data.today.hasData ? h("span", { className: "dsuc-optional dsuc-muted" }, formatCompact(data.today.totals.d) + " tok · ", h("span", { className: toneClass(todayHitTone) }, "命中 " + data.today.metrics.cacheHitRate.display)) : null,
          h("span", { className: "dsuc-optional" }, "本周 ", h("strong", { className: toneClass(weekCostToneValue) }, moneyShort(data.week)), data.week && data.week.hasData && showWeekHit(weekHitTone) ? h(React.Fragment, null, " · ", h("span", { className: toneClass(weekHitTone) }, "命中 " + data.week.metrics.cacheHitRate.display)) : null),
          h("span", { className: "dsuc-optional dsuc-muted" }, "更新 " + shortTime(st.lastSuccessText)),
          offline ? h("span", { className: "dsuc-badge warn" }, "离线缓存") : null,
          pulling ? h("span", { className: "dsuc-badge brand" }, "拉取中") : null
        ) : h("span", { className: "dsuc-muted" }, connError ? "未连接" : "加载中…"),
        h("span", { className: "dsuc-muted", "aria-hidden": "true" }, open ? "▴" : "▾")
      );

      function renderBanner() {
        const items = [];
        if (connError) items.push(h("div", { key: "conn", className: "dsuc-banner error" }, "插件宿主接口不可用：" + connError + "。请确认插件已安装并加载；若刚安装，请重启 DSH 或刷新页面。"));
        if (error) items.push(h("div", { key: "err", className: "dsuc-banner error" }, error));
        if (data) {
          if (data.corruptMonths && data.corruptMonths.length > 0) {
            items.push(h("div", { key: "corrupt", className: "dsuc-banner warn" }, "检测到损坏的月文件，已隔离并继续运行：" + data.corruptMonths.map((x) => x.month).join("、")));
          }
          if (data.auth && data.auth.hasToken === false) {
            items.push(h("div", { key: "notoken", className: "dsuc-banner info" }, "尚未配置平台 userToken（不是 API Key）。",
              " ", h(Btn, { small: true, kind: "primary", onClick: () => openTab("settings") }, "去设置")));
          }
          if (st && st.lastError) {
            items.push(h("div", { key: "pull", className: "dsuc-banner warn" }, "最近一次拉取失败：" + st.lastError.message + "。\n当前保留本地缓存，上次成功：" + st.lastSuccessText + "。"));
          }
        }
        return items;
      }
      function renderOverview() {
        const alerts = data.alerts || [];
        return h("div", { className: "dsuc-stack" },
          renderBanner(),
          alerts.length > 0 ? h("div", { className: "dsuc-stack", style: { gap: "4px" } }, alerts.map((a, i) => h("div", { key: "alert" + i, className: "dsuc-alert " + (a.level || "info") }, a.text))) : null,
          h(PeriodBlock, { summary: data.today, title: "今日" }),
          h(PeriodBlock, { summary: data.week, title: "本周" })
        );
      }
      function renderReport() {
        if (data.view !== view) return h("div", { className: "dsuc-empty" }, "正在载入 " + view + " 报告…");
        const report = data.report;
        const cur = data.selected;
        const prev = data.previous;
        const comp = report.comparison || {};
        const periodAlerts = report.alerts || [];
        return h("div", { className: "dsuc-stack" },
          renderBanner(),
          h("div", { className: "dsuc-row" }, h("span", { className: "dsuc-fresh" }, "报告周期"), h(Seg, { label: "报告周期", value: view, options: PERIOD_OPTIONS, onChange: changeView, disabled: busy !== null })),
          h("div", { className: "dsuc-compare" },
            h("div", { className: "dsuc-chip" }, h("div", { className: "k" }, "费用环比"), h("div", { className: "v" }, pctText(comp.feePercent))),
            h("div", { className: "dsuc-chip" }, h("div", { className: "k" }, "Token 环比"), h("div", { className: "v" }, pctText(comp.tokensPercent))),
            h("div", { className: "dsuc-chip" }, h("div", { className: "k" }, "缓存命中率变化"), h("div", { className: "v" }, pointsText(comp.cacheHitPoints))),
            h("div", { className: "dsuc-chip" }, h("div", { className: "k" }, "峰谷比变化"), h("div", { className: "v" }, pointsText(comp.peakValleyPoints)))
          ),
          periodAlerts.length > 0 ? h("div", { className: "dsuc-stack", style: { gap: "4px" } }, periodAlerts.map((a, i) => h("div", { key: "ralert" + i, className: "dsuc-alert " + (a.level || "info") }, a.text))) : null,
          h(PeriodBlock, { summary: cur, title: cur.label }),
          h("details", { className: "dsuc-details", open: true },
            h("summary", null, "对比：" + prev.label + "（" + dateRange(prev) + "）" + (prev.coverage && prev.coverage.complete ? "" : " · 覆盖不完整")),
            h(PeriodBlock, { summary: prev, title: prev.label })
          ),
          h(ChartPanel, { chart: data.chart, view: data.view, metric: chartMetric, onMetric: setChartMetric, onError: setError, onNotice: setNotice, peakValleyCapPercent: data.config ? data.config.peakValleyCapPercent : 2000 })
        );
      }
      function renderSettings() {
        if (!draft) return h("div", { className: "dsuc-empty" }, "正在读取配置…");
        const auth = data.auth;
        return h("div", { className: "dsuc-stack" },
          renderBanner(),
          h("div", { className: "dsuc-section" },
            h("div", { className: "dsuc-section-title" }, "平台凭据"),
            h("div", { className: "dsuc-fresh", style: { marginBottom: "6px" } },
              auth.hasToken ? "已配置（" + (auth.source === "env" ? "环境变量 DEEPSEEK_PLATFORM_TOKEN" : "本地保存") + (auth.savedAt ? " · " + new Date(auth.savedAt).toLocaleString() : "") + "）" : "未配置"),
            h("div", { className: "dsuc-row" },
              h("input", { className: "dsuc-input", style: { flex: "1", minWidth: "220px" }, type: "password", autoComplete: "off", placeholder: auth.hasToken ? "粘贴新的 userToken（留空不改）" : "粘贴 userToken", value: tokenInput, onChange: (e) => setTokenInput(e.target.value), "aria-label": "平台 userToken" }),
              h(Btn, { kind: "primary", disabled: busy !== null || tokenInput.trim() === "", onClick: saveToken }, busy === "token" ? "验证并拉取中…" : "保存并拉取"),
              auth.hasToken ? h(Btn, { kind: "danger", disabled: busy !== null, onClick: clearToken }, "清除凭据") : null
            )
          ),
          h("div", { className: "dsuc-section" },
            h("div", { className: "dsuc-section-title" }, "拉取与显示"),
            h("div", { className: "dsuc-grid" },
              h("label", { className: "dsuc-field" }, "拉取周期",
                h("select", { className: "dsuc-input", value: String(draft.intervalHours), onChange: (e) => updateDraft({ intervalHours: Number(e.target.value) }) }, [1, 2, 4, 6, 12, 24].map((n) => h("option", { key: n, value: String(n) }, n + " 小时")))),
              h("label", { className: "dsuc-field" }, "每周起始",
                h("select", { className: "dsuc-input", value: String(draft.weekStart), onChange: (e) => updateDraft({ weekStart: Number(e.target.value) }) }, WEEKDAY_OPTIONS.map(([n, l]) => h("option", { key: n, value: String(n) }, l)))),
              h("label", { className: "dsuc-field", title: "向前回补多少天的日汇总；调大后会补拉更早的缺失日期" }, "历史回补天数（向前，最多 366 天）",
                h("input", { className: "dsuc-input dsuc-num", type: "number", min: 0, max: 366, value: draft.initialBackfillDays, onChange: (e) => updateDraft({ initialBackfillDays: e.target.value }) })),
              h("label", { className: "dsuc-field", title: "谷时消费为 0 时按此上限显示" }, "峰谷消耗比封顶（%）",
                h("input", { className: "dsuc-input dsuc-num", type: "number", min: 0, step: 1, value: draft.peakValleyCapPercent, onChange: (e) => updateDraft({ peakValleyCapPercent: e.target.value }) })),
              h("label", { className: "dsuc-field wide", style: { flexDirection: "row", alignItems: "center", gap: "8px" } },
                h("input", { type: "checkbox", checked: draft.budgetEnabled === true, onChange: (e) => updateDraft({ budgetEnabled: e.target.checked }) }), "启用预算提醒"),
              h("label", { className: "dsuc-field" }, "日预算（元）",
                h("input", { className: "dsuc-input dsuc-num", type: "number", min: 0, step: "0.01", placeholder: "例如 5", value: draft.dailyBudget, onChange: (e) => updateDraft({ dailyBudget: e.target.value }) })),
              h("label", { className: "dsuc-field" }, "月预算（元）",
                h("input", { className: "dsuc-input dsuc-num", type: "number", min: 0, step: "0.01", placeholder: "例如 100", value: draft.monthlyBudget, onChange: (e) => updateDraft({ monthlyBudget: e.target.value }) }))
            ),
            h("div", { className: "dsuc-fresh", style: { marginTop: "9px" } }, "指标小数位（0–3）"),
            h("div", { className: "dsuc-dec" }, METRIC_DEFS.map((def) => h("label", { key: def.key }, def.name,
              h("select", { className: "dsuc-input", value: String(draft.decimals[def.key]), onChange: (e) => updateDecimal(def.key, e.target.value) }, [0, 1, 2, 3].map((n) => h("option", { key: n, value: String(n) }, n)))
            ))),
            h("div", { className: "dsuc-row", style: { marginTop: "9px" } },
              h(Btn, { kind: "primary", disabled: busy !== null || !dirty, onClick: saveConfig }, busy === "config" ? "保存中…" : "保存设置"),
              h(Btn, { disabled: busy !== null || !dirty, onClick: resetDraft }, "放弃修改"),
              dirty ? h("span", { className: "dsuc-badge warn" }, "有未保存修改") : null
            )
          ),
          h("div", { className: "dsuc-section" },
            h("div", { className: "dsuc-section-title" }, "备份、恢复与删除"),
            h("div", { className: "dsuc-row" },
              h("select", { className: "dsuc-input dsuc-num", style: { width: "132px" }, value: exportFormat, onChange: (e) => setExportFormat(e.target.value), "aria-label": "导出格式" }, h("option", { value: "json" }, "JSON（无损）"), h("option", { value: "csv" }, "CSV（含覆盖元数据）")),
              h("select", { className: "dsuc-input dsuc-num", style: { width: "130px" }, value: exportMonth, onChange: (e) => setExportMonth(e.target.value), "aria-label": "导出月份" },
                h("option", { value: "" }, "全部月份"), (data.months || []).map((m) => h("option", { key: m, value: m }, m))),
              h(Btn, { disabled: busy !== null, onClick: exportNow }, busy === "export" ? "导出中…" : "导出备份")
            ),
            h("div", { className: "dsuc-row", style: { marginTop: "8px" } },
              h("input", { type: "file", accept: ".json,.csv,application/json,text/csv", onChange: (e) => setImportFile(e.target.files && e.target.files[0] ? e.target.files[0] : null), "aria-label": "选择备份文件" }),
              h("select", { className: "dsuc-input dsuc-num", style: { width: "180px" }, value: importMode, onChange: (e) => setImportMode(e.target.value), "aria-label": "导入模式" }, h("option", { value: "merge" }, "合并：保留已有"), h("option", { value: "overwrite" }, "覆盖同键记录")),
              h(Btn, { disabled: busy !== null || !importFile, onClick: importNow }, busy === "import" ? "导入中…" : "导入备份")
            ),
            h("div", { className: "dsuc-row", style: { marginTop: "10px" } },
              h("input", { className: "dsuc-input dsuc-num", style: { width: "120px" }, placeholder: data.anchorDate.slice(0, 7), value: deleteMonth, onChange: (e) => setDeleteMonth(e.target.value), "aria-label": "删除月份" }),
              h(Btn, { kind: "danger", disabled: busy !== null, onClick: deleteMonthNow }, "删除整月"),
              h("input", { className: "dsuc-input dsuc-num", style: { width: "92px" }, placeholder: data.anchorDate.slice(0, 4), value: deleteYear, onChange: (e) => setDeleteYear(e.target.value), "aria-label": "删除年份" }),
              h(Btn, { kind: "danger", disabled: busy !== null, onClick: deleteYearNow }, "删除整年")
            ),
            h("div", { className: "dsuc-row", style: { marginTop: "7px" } },
              h("input", { className: "dsuc-input dsuc-num", style: { width: "135px" }, type: "date", value: delFrom, onChange: (e) => setDelFrom(e.target.value), "aria-label": "删除起始日期" }),
              h("span", { className: "dsuc-fresh" }, "至"),
              h("input", { className: "dsuc-input dsuc-num", style: { width: "135px" }, type: "date", value: delTo, onChange: (e) => setDelTo(e.target.value), "aria-label": "删除结束日期" }),
              h(Btn, { kind: "danger", disabled: busy !== null, onClick: deleteRangeNow }, "删除日期范围")
            )
          )
        );
      }
      function renderHelp() {
        const tokenCommand = "JSON.parse(localStorage.getItem('userToken')).value";
        return h("div", { className: "dsuc-help" },
          h("h4", null, "数据来源与凭据"),
          h("p", null, "用量与消费来自 platform.deepseek.com 的账户级接口，只在本机拉取和计算，不调用任何 LLM。"),
          h("p", null, "userToken 获取：浏览器登录 platform.deepseek.com → F12 → 控制台执行 ",
            h("code", null, tokenCommand), " ",
            h("button", { type: "button", className: "dsuc-copy", title: "复制获取 userToken 的命令", onClick: async () => {
              try { await copyText(tokenCommand); setNotice("已复制获取 userToken 的命令"); }
              catch (error) { setError(error && error.message ? error.message : String(error)); }
            } }, "复制"),
            " → 复制输出值到“设置与备份”。它不是 API Key。"),
          h("p", null, "userToken 只保存在本机 credentials.json（程序尝试设为 0600；Windows 实际由用户目录 ACL 保护），不会显示、不会进入日志或导出备份。它无法防住同一 Windows 账户下能读文件的其它程序或 DSH 工具；严格隔离请使用独立系统账户/虚拟机，或改用环境变量提供并删除本地凭据。"),
          h("h4", null, "调度与历史回补"),
          h("ul", null,
            h("li", null, "拉取锚点固定在每天 01:00，可选 1 / 2 / 4 / 6 / 12 / 24 小时（默认 6 → 01:00、07:00、13:00、19:00）。每次会取到当前正在进行的小时（含本小时到目前为止的数据），因此顶部显示与平台当前值一致；该小时和刚结束的小时仍是临时数据，下次刷新会重新拉取并覆盖，再经过下一个整点后的刷新才视为稳定。每次启动 DSH 也会立即刷新一次。"),
            h("li", null, "历史回补天数：向前回补多少天的日汇总。首次同步会立即回补；之后调大它，会在下一次成功拉取时补拉更早的缺失日期（最多 366 天）。平台只保留最近两天的小时数据，更早的小时无法回补。"),
            h("li", null, "缺口会显示“有缺口”，不会补 0；Q 请求数拿不到时显示 N/A。时区为固定 UTC 偏移，默认北京时间；不支持夏令时地区。")
          ),
          h("h4", null, "峰谷消耗比"),
          h("p", null, "峰时：周一至周五（非法定节假日）09:00–12:00、14:00–18:00（北京时间）；其余时段为谷时。"),
          h("p", null, "峰/谷消费由已保存的小时费用桶本地归集；没有小时费用明细的日汇总不会估算峰谷值，该区间显示 N/A。节假日表内置 2026–2027 年，来源：国务院办公厅通知；每年 12 月 31 日 12:00（北京时间）后的首次启动会检查一次公开更新表（cdn.jsdelivr.net，无凭据/用量），失败继续使用现有表。"),
          h("h4", null, "趋势图"),
          h("p", null, "纵轴默认取本段时间的最小值 × 90% 到最大值 × 110%；缓存命中率上限固定为 100%，下限为最小值 × 90%。峰谷比受设置中的“峰谷比上限”限制（默认 2000%），图表点与上限都不会超过该值。"),
          h("h4", null, "本地数据文件"),
          h("p", { className: "dsuc-mono" }, data.dataDir),
          h("ul", null,
            h("li", null, h("code", null, "credentials.json"), "：平台 userToken（权限 0600，不出现在导出中）"),
            h("li", null, h("code", null, "config.json"), "：周期、小数位、预算、回补天数等非敏感设置"),
            h("li", null, h("code", null, "meta.json"), "：拉取水位 lastPullTime、上次成功/失败状态"),
            h("li", null, h("code", null, "YYYY-MM.json"), "：按月记录（每小时明细 + 日汇总回填）与覆盖区间；可直接手动删除某月文件"),
            h("li", null, h("code", null, "holidays-cache.json"), "：公开节假日表缓存与最近检查时间（不含凭据）")
          ),
          h("h4", null, "提醒与颜色"),
          h("p", null, "顶部标题栏与预算提醒：今日按日预算、本周按“月预算 25% + 日预算 100%”的周参考值、本月按月预算比较；不超过参考值绿色，超过但不超过 120% 橙色，超过 120% 红色。未启用预算或缺少对应预算时为绿色。今日命中率低于 90% 红色、90%–不足 95% 橙色、95% 及以上绿色；本周命中率仅在橙色或红色预警时显示。"),
          h("ul", null,
            h("li", null, "红色：金额超过对应预算/参考值 120%，或缓存命中率明显下降"),
            h("li", null, "橙色：金额超过预算/参考值但不超过 120%，或缓存命中率有较明显下降"),
            h("li", null, "绿色：金额未超过预算/参考值（预算与金额类提醒不显示），或缓存命中率提升"),
            h("li", null, "蓝色：提示信息（如谷时消费为 0 导致峰谷比封顶）"),
            h("li", null, "周/月等周期提醒在“报告与图表”选择对应报告周期后查看；预算和最近完整日提醒在概览查看。")
          ),
          h("h4", null, "备份、恢复与删除"),
          h("ul", null,
            h("li", null, "JSON 为无损备份；CSV 额外包含 record / coverage_daily / coverage_hourly 元数据行，手工编辑需保留。导出不包含任何凭据。"),
            h("li", null, "导入前确认；合并模式保留已有同键记录，覆盖模式用备份替换同键记录。"),
            h("li", null, "删除需两次确认，只影响本机记录且不可恢复；若日期仍处于平台可回补范围，下次拉取可能重新写回。")
          )
        );
      }
      function renderPanel() {
        if (!open) return null;
        let body;
        if (!data) {
          body = h("div", { className: "dsuc-stack" }, renderBanner(), h("div", { className: "dsuc-empty" }, connError ? "未连接到插件宿主" : "正在读取本地用量数据…"));
        } else if (tab === "overview") body = renderOverview();
        else if (tab === "report") body = renderReport();
        else if (tab === "help") body = renderHelp();
        else body = renderSettings();
        const canRefresh = data && data.auth && data.auth.hasToken;
        return h("div", { ref: panelRef, className: "dsuc-panel", role: "dialog", "aria-label": "DeepSeek 用量看板" },
          h("div", { className: "dsuc-panel-head" },
            h("div", { className: "dsuc-head" },
              h("span", { className: "dsuc-title" }, "DeepSeek 用量"),
              h("span", { className: "dsuc-grow" }),
              data ? h("span", { className: "dsuc-fresh" }, data.auth && data.auth.hasToken ? "已配置平台凭据" : "未配置平台凭据") : null,
              data ? h(Btn, { small: true, kind: "primary", disabled: busy !== null || !canRefresh, onClick: refreshNow, title: "拉取最新数据" }, busy === "refresh" ? "刷新中…" : "刷新") : null,
              h("button", { type: "button", className: "dsuc-x", onClick: () => setOpen(false), "aria-label": "收起用量看板" }, "×")
            ),
            h("div", { className: "dsuc-tabs" },
              h(Btn, { active: tab === "overview", onClick: () => openTab("overview") }, "概览"),
              h(Btn, { active: tab === "report", onClick: () => openTab("report") }, "报告与图表"),
              h(Btn, { active: tab === "settings", onClick: () => openTab("settings") }, "设置与备份"),
              h(Btn, { active: tab === "help", onClick: () => openTab("help") }, "说明")
            ),
            data ? h("div", { className: "dsuc-fresh dsuc-panel-fresh" }, "数据截至 " + st.lastPullText + " · 最近成功 " + st.lastSuccessText + " · 下次计划 " + st.nextPullText) : null
          ),
          h("div", { className: "dsuc-panel-body" },
            notice ? h("div", { className: "dsuc-banner info", style: { marginBottom: "8px" } }, notice) : null,
            body
          )
        );
      }
      return ReactDOM.createPortal(h("div", { className: "dsuc-root" }, bar, renderPanel()), document.body);
    }

    function apply(ctx) {
      ensureStyles();
      try {
        if (!ctx || !ctx.slots || typeof ctx.slots.inject !== "function" || typeof ctx.slots.register !== "function") {
          console.warn("[dsh-deepseek-usage-card] slots service unavailable; UI not registered");
          return;
        }
        ctx.slots.inject("shell.overlay", () => {
          try {
            ctx.slots.register({ name: "shell.overlay", id: "deepseek-usage-card", order: 0 }, App);
          } catch (error) {
            console.error("[dsh-deepseek-usage-card] overlay registration failed:", error && error.message);
          }
        });
      } catch (error) {
        console.error("[dsh-deepseek-usage-card] UI setup failed:", error && error.message);
      }
    }

    exports.apply = apply;
    exports.inject = ["slots"];
    exports.hitTone = hitTone;
    exports.budgetTone = budgetTone;
    exports.weekBudgetReference = weekBudgetReference;
    exports.weekCostTone = weekCostTone;
    exports.showWeekHit = showWeekHit;
    exports.chartRange = chartRange;
    return module.exports;
  },
});
