# 真实三题配对试点 · Live 3-task paired pilot

日期 2026-12-13 · 路由 `deepseek-official/deepseek-flash` · plan 模式 · `--issue-mode full` · 无模拟用户 · 同一数据集与同一评测器 · 唯一差异是插件自身源码。

## 配置

| 项目 | 值 |
| --- | --- |
| 变体 | `a-baseline`（改动前 `d399ba7` 插件源码）对 `b-candidate`（本次改动） |
| 评测器 | 两侧同一份 `eval/interactive-swe`（仅插件 `lib/` 不同） |
| 任务 | `psf__requests-1142`、`mwaskom__seaborn-3069`、`pytest-dev__pytest-10051` |
| 提示输入 | `/plan <issue>` 加同一句收尾要求，两组逐字相同 |
| 运行时 | DSH `0.3.0-rc.1`，Node `v24.22.3`，darwin |
| 控制器 | 每组三次运行均 `ok`，都产出了计划 |

## 配对结果（n=3）

比值方向为候选组除以基线组，差值方向为候选组减基线组，区间为配对自助法 95%。

| 指标 | 配对 n | 差值中位 | 比值中位 | 比值 95% 区间 |
| --- | --- | --- | --- | --- |
| 总 Token | 2 | -1,130,361 | 0.777 | 0.668 – 0.886 |
| 输出 Token | 2 | -33,478 | 0.764 | 0.747 – 0.780 |
| 缓存读 Token | 2 | -1,121,472 | 0.769 | 0.657 – 0.880 |
| 非缓存输入 Token | 2 | +24,589 | 1.115 | 0.928 – 1.302 |
| 模型累计时间 | 2 | -132,626 ms | 0.774 | 0.731 – 0.817 |
| 工具累计时间 | 2 | -878,623 ms | 0.223 | 0.105 – 0.341 |
| 墙钟时间 | 3 | +256,578 ms | 2.431 | 0.441 – 2.433 |
| 计划字符数 | 3 | +2,639 | — | — |
| 引用密度 | 3 | +0.257 | — | — |
| 派生子代理次数 | 3 | +0.667 | — | — |

计划产出两组都是 3/3。假设标注比例从 1.0 降到 0.667，交接语句两组都只有 1/3。费用未知，因为没有可核对的价格表，报告里保持 `unknown`，不猜价格。

## 解读

- Token 方向是本次目标之一：候选组总 Token 中位下降约 22%，输出、缓存读与模型累计时间同向下降，说明更短的协作提示确实减少了重复劳动量。
- 输入 Token 的区间跨过 1，方向不确定，因为两组都大量命中缓存，非缓存输入受缓存命中位置影响。
- 墙钟时间变慢，不能用这一轮判定，见下方混杂因素。
- 计划更长、引用更密、派生子代理更多，说明候选组确实按新提示做了更完整的证据收集。
- 假设标注变少是需要关注的反向信号，样本只有 3 题，不能据此定论。

## 混杂与限制

- 配对轮次两组并发执行，墙钟时间互相竞争，因此墙钟比值不可作为延迟结论。此前串行一轮的方向相同（候选 445 s、1203 s 对基线 307 s、317 s、188 s），但同样不是受控延迟测量。
- n=3，且每个变体只跑一次，区间很宽，不能外推。
- 只覆盖 plan 模式与 `--issue-mode full`，没有模拟用户、没有执行补丁、没有官方 resolve 率。
- 候选组有一题计量不完整，Token 配对因此只有 2 对。
- 臂标记校验两侧都是 0/3，说明标记提取没有在该提示下命中，标记类指标本轮不可用。
- 没有价格表，费用与每合格计划成本均为未知。

## 真实运行中发现并修复的评测器缺陷

| 缺陷 | 现象 | 处理 |
| --- | --- | --- |
| 驱动在子代理运行期间提前判定空闲 | 首轮 `plan_missing`，子代理被取消 | 观测到 `subagent` 调用后改用更长的安静窗口等待，直到子代理回报或超时 |
| 模型在完整调查后不提交计划 | 104 步后直接结束回合 | 两组任务输入都追加同一句收尾要求，属于输入而非处理差异 |
| 运行清单缺应用版本 | 运行时事实 `appVersion` 为空，受控配对无法通过 | 从 `<cli> --version` 读取并记录 |
| 配置模式转储带警告即非零退出 | 组合预检被阻断，真实运行无法启动 | 只有警告行时继续解析文档；真实错误仍然阻断 |

## 复现

```bash
# 基线：当前评测器 + d399ba7 插件源码
git archive d399ba7 lib | tar -x -C /tmp/gp-baseline-src
# 候选：本仓库工作区
node eval/interactive-swe/cli.mjs run --arm full --issue-mode full --run-mode plan \
  --ids-file /tmp/gp-pilot-ids.txt --comparison-file /tmp/gp-comparison-b-candidate.json \
  --run-id pair-candidate --confirm-live
node eval/interactive-swe/cli.mjs report \
  --runs <baseline-run-dir>,<candidate-run-dir> --out <report-dir>
```

原始产物：`~/.cache/great-plan-eval-baseline/runs/pair-baseline`、`~/.cache/great-plan-eval/runs/pair-candidate`、报告 `~/.cache/great-plan-eval/reports/pilot-3-paired`。