# dsh-deepseek-usage-card

DeepSeek Harness 的小型本地用量看板：顶部居中显示今日/本周花费与命中率，点击展开报告、图表和备份。数据来自 DeepSeek 开放平台用量接口，不调用任何 LLM，不上传到第三方。

## 功能

- 顶部纯文字状态：今日消费、Token、缓存命中率、本周消费；金额/命中率按预算、周趋势和命中率阈值着色，本周命中率只在预警时显示。
- 报告：日 / 周 / 月 / 季 / 年汇总与上一周期环比，本地红/橙/绿提醒；周/月提醒在对应报告周期内查看。
- 趋势图：费用、Token、缓存命中率、峰谷比；支持导出 SVG / PNG。
- 峰谷消耗比：按北京时间工作日 09:00–12:00、14:00–18:00 为峰时，内置 2026–2027 节假日；仅带小时明细的区间可计算。
- 按月保存本地 JSON，支持预算、小数位、拉取周期、历史回补天数、JSON/CSV 导入导出、按范围删除。
- 面板标题栏固定；点击面板外收起；原始数据默认折叠；“说明”页包含完整规则与本地文件说明。

## 安装

需要 DSH 桌面版或 Web 版；按项目 `package.json` 要求 Node ≥ 22.18。

1. 从 [Releases](../../releases) 下载 `dsh-deepseek-usage-card-0.1.3.tgz`。
2. 在 DSH 的插件管理中添加这个本地包；或使用 DSH CLI：

   ```powershell
   dsh plugin --profile <profile> add file:<path-to>/dsh-deepseek-usage-card-0.1.3.tgz
   ```

   开发时也可以直接在插件管理器选择源码目录。
3. 刷新页面；必要时重启对应 profile。

## 配置

点击顶部“DeepSeek 用量” → “设置与备份” → “平台凭据”，粘贴平台 `userToken`（不是 API Key）→ “保存并拉取”。

在浏览器登录 `platform.deepseek.com` 后，DevTools 控制台执行：

```js
JSON.parse(localStorage.getItem('userToken')).value
```

也可以用环境变量 `DEEPSEEK_PLATFORM_TOKEN` 提供。

## 本地数据

默认位于 `%USERPROFILE%\.dsh\plugins\deepseek-usage\`：`credentials.json`（仅本机凭据）、`config.json`、`meta.json`、`YYYY-MM.json`。`userToken` 不写入日志、导出备份或 Git 仓库；本仓库不包含任何真实用量数据。

## 已知限制

- 平台用量接口是非公开接口，可能随平台更新失效。
- 平台只保留最近两天的小时数据；更早日期只保存日汇总，峰谷比在这些区间显示 N/A。
- 时区为固定 UTC 偏移（默认北京时间），不支持夏令时地区。
- 面向 DSH `0.3.0-rc.4` 编写；其他版本未验证。

## 许可

[MIT](./LICENSE)
