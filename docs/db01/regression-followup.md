# DB-01 回归与性能复核

本轮起点为 46ef2a89206e94d52c1f599ec930ccd3a692c7ca，原基线为 16784cded。工作树为 /Users/huhui/Projects/theatre-db01-spatial，分支为 codex/db01-spatial。全场景 Jest 退出警告已消除，Linux 动态树截图通过，T5 仍失败。

## 截图定位

macOS 上 Chromium 158 完整版和 Headless Shell 均复现动态树 345 像素、T5 深色全页 11043 像素差异。1223、1228 两个 Shell 构建也各复现动态树 345 像素差异。Playwright 自带旧版 Chromium 在动态树差 20631 像素且 T5 等待输入值超时。

按 tests/scenes/README.md 和 .github/workflows/scene-regression.yml 使用 Debian 13 arm64、Node 24.24.0、pnpm 10.34.7、Chromium 156.0.8078.159、Liberation、DejaVu 和 Noto 字体。在独立容器内复制本轮受版本管理的文件，冻结锁文件安装并编译。首次浏览器执行动态树已通过，两个同步测试因缺失 dataverse/dist/index.js 失败。补建工作区 JS 包后原命令 pnpm test:browser 10/10 通过，含两个同步测试。pnpm test:scenes 报告自检 3/3、Jest 59/59、Chromium 5/6。T5 在深色全页断言失败，后续窄屏未执行。

Linux T5 差异 6278 像素。对照差异图与 git diff 02fcd0a01..16784cded 可见两处业务界面变动。截图提交 02fcd0a01 之后，b9f04a903 在 scene/modeling/inspector.tsx 添加 SemanticTools，后续尺寸、开孔与导入控件整体下移。2d5c41eae 在 panels/OutlinePanel/ObjectsList/TreeRows.tsx 修改未悬停时的眼睛按钮显隐。两处均已包含在原开发基线。保留这两项现有功能及原截图、阈值和断言。macOS 动态树参考图仍有平台差异。工作树本地报告在 .tmp/db01/r3-linux-scenes/index.html，差异图在 .tmp/db01/r3-t5diff.png。

在独立工作树根执行 `bash docs/db01/verify-linux.sh` 可从 HEAD 启动临时容器。脚本汇总两条原始测试命令的失败状态。脚本经过 bash -n 检查，实际验收分步运行了安装、构建和测试命令。Debian 软件源会随时间更新，复测需记录实际 Chromium 版本。

## 退出警告

使用 Node async_hooks 在真实 Jest 工作进程记录活跃 Timeout 的调用栈和 hasRef。SaazFront 中在线状态清理的 15 秒延时任务在取消订阅后仍可触发。改为销毁时清除、空状态不再安排任务、Node 上解除进程引用。单独验证视频导出 rootMotion 12 项正常退出。四进程复现还发现 96、24、20、12 个五秒定时器均来自 TheatreSheetObject.value。保留五秒缓存语义，Node 复用 refresh 并解除进程引用，浏览器仍按每次访问重设到期时间。未修改协作协议、持久化、事务及 SDK 公共接口。这两个底层文件在合入时需与 P4–P5 核对生命周期逻辑。

| 命令或检查 | 结果 |
|---|---|
| pnpm exec jest packages/workbench/src/scene/{videoExport,agent/commands,animationStrips} --maxWorkers=4 | 54 套 736 项，修复前有退出警告，修复后无警告 |
| pnpm exec jest packages/workbench/src/scene --maxWorkers=4 | 317 套 2788 项，最终 34.006 秒，无工作进程退出警告 |
| 空间专项 --runInBand --detectOpenHandles | 11 套 88 项通过 |
| packages/saaz/src 与 packages/core/src | 19 套 76 项和 6 套 27 项通过 |
| pnpm run build:ts、Core build、Workbench typecheck 和 build | 通过。首次检查报告清除可空计时器的类型错误，增加存在性检查后通过 |
| Rust、WASM ABI、ESLint、Prettier、Graft | Rust 173 + 97 项通过，ABI 25，静态检查通过，索引已刷新 |
| benchmarks/browser.mjs | Chromium WebGL、Worker、X Bot、Y Bot、Mixamo、椅子、房屋通过。组合参考 6481 像素，可见 1494 像素，整体下落 1 米 |

本机 Jest 命令沿用 [原验收环境](acceptance-report.md) 的 --modulePathIgnorePatterns 排除其他工作树归档。提交使用 HUSKY=0 隔离生成无关 Dataverse API 文档的钩子，单独运行静态检查与构建。

## 碰撞与预算

checkCollision 和 collideMeshes 新增可选 refineDirection。闭合凹形网格按世界方向移动第二个对象，最多 30 次二分探测，只有实际测得接触或分离的端点可替换旧结果。未找到更小的有效端点时保留原结果。多段空隙可能漏解，精度保留 conservative。L 形内壁 x=1，边长 0.4 的盒中心 x=1.1，沿正 X 方向复核深度 0.1，精度断言到六位小数。限制候选数为 1 时返回 UNKNOWN。实例表和批量射线结果槽按每项 8 字节预计，新实例记录另估算 256 字节。JS 堆和显存仍需外部监控。

## 性能复测

Apple M1 Pro、Node 24.15.0。使用 git archive 提取 46ef2a892 的空间源码，使用同一工作树依赖，按旧、新、新、旧顺序执行 benchmarks/cpu.ts。每个数值为五次中位数，单位为毫秒，最后一列为五次中最大值。并行负载导致波动，两次新版本的万射线结果未呈现一致改善。

| 顺序 | 万实例整体移动 | 带 previous 移动 | 100 条 | 1000 条 | 10000 条 | 万条 P95 |
|---|---|---|---|---|---|---|
| 旧 1 | 76.809 | 116.570 | 0.911 | 8.945 | 76.616 | 84.238 |
| 新 1 | 53.642 | 63.868 | 0.781 | 8.850 | 90.899 | 189.665 |
| 新 2 | 40.767 | 60.139 | 0.807 | 7.405 | 68.204 | 73.773 |
| 旧 2 | 50.832 | 66.025 | 0.864 | 8.696 | 72.331 | 81.437 |

纯平移实例直接平移局部包围盒。冻结的世界矩阵按快照对象弱引用复用逆矩阵，射线距离上限无穷时省去包围盒距离计算。resources.ts 百万面局部更新和完整重建 P50 为 45.179 和 262.971 毫秒。取消请求至拒绝 0.579 毫秒，线程退出 1.359 毫秒，释放后池内任务和线程均为零。

## 实现提交

- f9ab8e5ef5822b848dcca0eee4b6dfaf0ef184a4 fix(saaz): 在销毁和清空在线状态时释放过期定时器
- f1b98c527c5c5ee205f4b02d73d90cdb6f362bdf fix(core): 避免对象值缓存的保温定时器阻塞 Node 退出
- 00cc1402d58e96fbc8398aa5668206f4754e10c1 feat(spatial): 按指定方向复核凹形网格分离位移并限制探测次数
- 81462865355959ef2a2556cd26064208f693557c perf(spatial): 复用逆矩阵、优化平移实例包围盒并检查批量分配预算
