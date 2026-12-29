# TuneBuddy 性能与包体优化验收记录

后续真机复验已确认限幅器、声压级、线材选型均能正常打开。下文保留 2026-12-27 预览阶段的检查记录，包体数据不代表 6.1.1 定版。

> **真机白屏修正**　用户反馈首次分包预览版的限幅器、声压级、线材选型页面均为空白。现已将三个入口恢复至主包，五个文件移回原路径，分别为 `pages/limiter/limiter-report.js`、`pages/spl/spl-report.js`、`pages/spl/spl-chart.js`、`pages/cable/cable-report.js`、`pages/cable/cable-chart.js`。主包静态可达性恢复严格检查，其余优化保留。下文主包 835.5 KiB 和分包结论仅适用于首次分包预览版。手机端具体触发点仍待确认。修正后的完整发布检查退出码为 0，日志见 `tmp/main-entry-fix-release.log`。

修正版微信官方私有预览退出码为 0。总计 3,796,815 B，主包 1,169,679 B，共 11 个分包，限幅器、声压级和线材选型不再独立分包。其余 11 个分包与首次预览逐项等大，全包净增 41,530 B，主包增加 314,127 B。包体大小无法单独确认首次预览是否遗漏文件。明细见 `tmp/tunebuddy-main-fix-20261227-120405-985.json`。

仅复制主包的本地虚拟节点检查中，三页均出现预期可见文本，见 `tmp/main-package-page-vdom/report.json`。此检查和官方预览均不能确认手机端白屏已消失，仍需真机复验。未上传体验版或发布。

统计截至 2026-12-27 首次分包预览版。基线采用本轮开始前的 `tmp/perf-baseline.json` 和 `tmp/perf-before/`，其中已经包含当时未提交的改动。

## 包体

按 `tests/release-check/package-checks.cjs` 的忽略规则和注册分包根目录统计有效源码文件。单位均为字节，差值为当前减基线。复算命令为 `node tmp/perf-package-comparison.cjs`，完整文件清单和各分包统计见 `tmp/perf-package-comparison.json`。

| 项目 | 基线 | 当前 | 差值 |
| --- | ---: | ---: | ---: |
| 总计 | 4,752,567 | 4,660,265 | -92,302 |
| 主包 | 1,497,610 | 1,162,957 | -334,653 |
| JavaScript | 2,972,899 | 2,884,115 | -88,784 |
| WXSS | 538,789 | 535,315 | -3,474 |
| WXML | 367,780 | 367,785 | +5 |
| 图片及音频 | 839,468 | 839,293 | -175 |

主包源码下降约 22.3%，总源码下降约 1.9%。最初估算主包节省 250–300 KiB，实际约 326.8 KiB，已超过估算。总源码净节省约 90.1 KiB，未达到最初估算的 150–250 KiB。主包下降包含分包迁移，不能把该数值当作总包节省。图片及音频按门禁列出的扩展名统计，SVG 单独计入类型明细。以上均为源文件字节，官方预览结果另列如下。

### 微信官方工具预览

本次 preview 退出码为 0。实测总计 3,755,285 B，主包 855,552 B，共 14 个分包。新增的限幅器、声压级、线材选型分包分别为 109,109 B、95,223 B、68,265 B。明细见 `tmp/tunebuddy-perf-20261227-113540.json`。

预览结果与上表源码字节使用不同口径。本次没有同口径的官方基线，无法据此计算官方预览包节省量。本次仅预览，未发布，未进行真机测试。

## 改动与口径

1. **分包与加载**。限幅器、声压级和线材选型迁入原路径下的普通分包，保持原路由，三者按需加载。报告和图表的五个文件由各页面目录移至 `pages/common/`。三个报告文件仅调整相对依赖路径，两个图表文件与基线逐字节一致。主包共享依赖须由主包入口或至少两个注册分包入口递归引用，跨分包同步引用仍受检查。现有 Wi-Fi 预加载策略保留。迁移主要改变主分包归属。
2. **高频交互和导出**。`pages/dmx-address/dmx-address.js` 对批量选择和数量使用定向更新，保留隐藏项取消、数量不低于 1 与提交行为。灯位图相关更新位于 `pages/dmx-layout/page-factory.js`、`quick-panels.js`。项目与线路列表的搜索和保存涉及 `pages/projects/projects.js`、`pages/project-wiring/workspace-ui.js`。报告导出 `pages/records/report-pdf.js`、`report-pdf-export.js`、`report.js` 采用分段处理，长图 `pages/project-wiring/report-long-image.js` 减少缓冲区复制。
3. **资料、样式与资源精简**。四个 `pages/dmx-address/data/stage-lighting-channels*.js` 模块共用新增的 `stage-lighting-channels-dictionary.js`。原 165,696 B，当前含词典 98,114 B，净省 67,582 B。灯具、设备和音箱规格生成文件 `data/stage-lighting.js`、`data/equipment.js`、`pages/products/data/speaker-specifications.js` 提取重复字符串，三个文件合计再省 11,184 B。接线绘图路由表 `pages/audio-wiring/solder-route-table-data.js` 从 70,121 B 减至 53,362 B。源资料和产品字段、顺序及索引语义保持一致。共享 `styles/report-bridge.wxss` 复用报告样式，其他调整涉及产品、项目、记录、设置和布线样式。有效 PNG/JPEG 共 45 张，检查未发现重复或未引用图片。仅 `amp.png`、`speaker.png`、`fixture-fx.png` 有小幅字节变化。文件级新增、删除、修改和五项搬迁的准确路径见统计 JSON。
4. **压力测试与验证**。以本轮源码快照为基线，使用真实 Page 方法和模拟微信接口比较载荷、时延及采样内存，并验证状态与输出。11 个工具入口各做 5 轮交错测试，每轮每工具执行 5 次隐藏后恢复、5 次销毁后重开。各项结果见下节和对应 JSON。发布检查、源码差异检查与本地编译结果见验证记录。

代码表示和传输方式调整未改变计算算法、产品值、输入校验或记录存储语义。生成结果以深比较、JSON 字段顺序和索引关系检查。报告分段写入减少源图与 PDF 块的同时驻留，代价是写入次数增加。

### 生产文件清单

以下按目录列出基线与当前的变更。五项搬迁单独列出，其余为同路径修改或新增。

| 目录 | 文件 |
| --- | --- |
| 根目录 | `app.json` |
| `assets/diagram/`、`assets/lighting/` | `amp.png`、`speaker.png`、`fixture-fx.png` |
| `data/` | `equipment.js`、`stage-lighting.js` |
| `pages/common/` | `report-modules.js`，另接收 `limiter-report.js`、`spl-report.js`、`cable-report.js`、`spl-chart.js`、`cable-chart.js` |
| `pages/limiter/`、`pages/spl/`、`pages/cable/` | 上述五项从对应原目录迁出，`pages/spl/spl.js`、`pages/cable/cable.js` 更新引用 |
| `pages/dmx-address/` | `dmx-address.js`，`data/stage-lighting-channels.js`、`data/stage-lighting-channels-extra.js`、`data/stage-lighting-channels-final-a.js`、`data/stage-lighting-channels-final-b.js`，新增 `data/stage-lighting-channels-dictionary.js` |
| `pages/dmx-layout/` | `page-factory.js`、`quick-panels.js` |
| `pages/audio-wiring/` | `index.js`、`index.wxml`、`report-bridge.wxss`、`solder-route-table-data.js`、`wiring-project.js` |
| `pages/project-wiring/` | `report-bridge.wxss`、`report-long-image.js`、`workspace-ui.js`、`workspace.wxss` |
| `pages/projects/` | `projects.js`、`favorite-detail.wxss` |
| `pages/records/` | `report-pdf-export.js`、`report-pdf.js`、`report.js`、`report.wxss` |
| `pages/products/` | `data/speaker-specifications.js`、`library.wxss` |
| `pages/settings/` | `settings.wxss` |
| `styles/` | 新增 `report-bridge.wxss` |

## 模拟性能对照

以下均为 Node 中运行真实 Page 方法并模拟微信 API 的结果。时延和内存受垃圾回收、机器负载与采样方式影响。它们不能替代微信真机数据。

| 场景 | 基线 → 当前 |
| --- | --- |
| DMX 批量选择，500 台 | 单次选中更新 10,167 → 255 B，数量更新 117 → 59 B。选中响应中位 0.043 → 0.016 ms，p95 0.074 → 0.056 ms。确认提交仍约 6,722 B。 |
| 灯位图连续布灯及撤销，500 台 | 1,600 → 1,400 次 setData，累计 51,104,271 → 13,049,437 B。响应中位 7.28 → 6.22 ms，p95 9.56 → 8.10 ms，采样堆峰值 91.2 → 83.3 MB。 |
| DMX 通道库冷载 | 中位 20.12 → 10.28 ms，p95 22.60 → 13.38 ms，GC 后堆中位 2,657,632 → 2,596,984 B。首次查询约 0.30 ms，热查询约 0.004 ms，变化很小。 |
| 线路选择器，63 个支持的输入输出组合 | 初始更新 7,744 → 4,973 B，组合更新累计 615,594 → 425,819 B。响应中位 2.74 → 2.40 ms，p95 4.61 → 4.00 ms，采样堆峰值 8,774,880 → 8,429,096 B。 |
| 项目列表，200 个项目 | 更新累计 1,244,214 → 935,046 B。响应中位 0.379 → 0.212 ms，p95 1.302 → 1.311 ms，采样堆峰值 13,784,560 → 12,956,456 B。 |
| 项目布线，200 条线路 | 更新累计 5,393,304 → 2,629,188 B，全部搜索载荷 60,336 → 67 B，单次编辑保存 67,177 → 9,124 B。响应中位 1.867 → 0.867 ms，p95 5.371 → 5.127 ms，采样堆峰值 26,736,296 → 18,501,760 B。 |
| 报告 PDF，120 页约 30 MiB 模拟 JPEG 数据 | 两版输出均为 31,513,241 B，SHA-256 一致。写入 1 → 121 次，源图与 PDF 块的逻辑持有量峰值 62,970,521 → 525,717 B，耗时 32.48 → 39.44 ms。Node 的 ArrayBuffer 峰值 63,162,873 → 50,542,050 B，未等比例下降。 |
| 布线长图，360 × 12,000 与 720 × 12,000 | 两种输出均逐字节一致。两组 ArrayBuffer slice 均由 18 次降为 0 次。720 宽时累计临时类型数组分配 68,501,507 → 14,994,486 B，减少 53,507,021 B。该值为插桩统计的累计分配量，不能推断设备内存峰值。 |

工具冷载对照覆盖 11 个注册工具，数据见 `tmp/perf-tools-results.json`。例如接线助手入口中位 43.90 → 40.33 ms，线材选型 15.38 → 21.08 ms，灯具编址 21.33 → 23.34 ms。部分中位数和 p95 上升，需结合多轮测量及真机判断。线路数据、项目搜索和 PDF 的原始结果分别见 `tmp/audio-wiring-performance-results.json`、`tmp/project-search-perf/comparison.json`、`tmp/report-pdf-streaming-comparison.json`。DMX 结果见 `tmp/perf-dmx-batch-results.json`、`tmp/dmx-quick-batch-performance-results.json`、`tmp/perf-dmx-channel-results.json`。

## 验证与限制

- `node tests/release-check.js` 退出码为 0，日志见 `tmp/tunebuddy-perf-release.log`。源码差异检查 `git -c core.whitespace=cr-at-eol diff --check` 通过。
- 已通过生成器 `--check`、`node tests/package-reclaim/catalog-equivalence.cjs`、`node tests/package-reclaim/catalog-generator-test.cjs`，以及产品型号对照、产品详情、DMX 导入、型号搜索和 `node tests/audit-core-20261212.cjs`。常规回归包含 `dmx-batch-patch-regression.cjs` 和 `dmx-quick-batch-performance-regression.cjs`。
- `node tests/quick-check.cjs` 的生产源码检查及 13 项专项通过。通道与线缆删除弹窗退出动画、项目布线 D1 专项通过。灯位图覆盖 500 台拖动和释放，以及 100 次布灯、100 次撤销与保存状态核对。长图分配和输出对照见 `tmp/long-image-buffer-reuse-report.json`。
- 微信开发者工具本地 WCC 编译 43 份 WXML、WCSC 编译 41 份 WXSS 成功，包含导入依赖。WXML 分包越界为 0，接线助手 4 组虚拟节点快照一致。WCSC 基线 36 条警告，当前 37 条，新增一条来自共享 `styles/report-bridge.wxss:5:21` 的已有按钮标签选择器。该文件单独作为根编译时出现此提示，仍需在工具内核对实际引用效果。
- 历史 `tests/cable-refactor-2026-10-09/run.cjs` 默认依赖本机不存在的外部基准。本轮仅调整该脚本两个 require 路径，旧 UI 断言未改。用内存适配改读本轮快照并调整搬迁后的相对引用，163 个业务场景等价通过，随后在旧版同步图片路径断言失败。以快照代码同时作为被测页复跑，亦在同一断言失败，不能据此宣称其全量通过。现行 audit-core 的七项通过。
- 尚未进行微信真机性能验收。建议在低端与常用机型核对首次进入、弱网按需加载、500 台拖动及连续布灯与撤销、长列表搜索和长报告导出，并检查主题显示。
