# 可编辑网格的视口、Agent 与 Pipe 对照验收

本轮在 DreamBird 2.0 开发分支验证。工程存档格式保持不变，Worker 和 WASM 需同时使用 ABI 22。

## 可复现的操作

1. 在 Playground 添加空网格，打开可编辑网格工具栏的铅笔，在 XY 平面单击四点。Backspace 撤销最后一点，Esc 放弃草稿。重新落点，Enter 提交，撤销和重做后直接按 F 构面。
2. 单面按 E 移动鼠标，Esc 退出预览。再次按 E 拖动并确认，撤销回到平面。切换顶点模式，选一点，按 O、G，键入 X0.2 并确认。撤销后关闭比例编辑，连按 G 两次，分别验证取消、确认与撤销。
3. 执行 [滑移板脚本](../../examples/pipe/sliding-plate.pipe)。对照 HTTP 用例先在空网格上执行闭合 polyline，使用返回的 selection.vertices 构面。滑移前边 0.25，按线性衰减、连通距离半径 1.5 米沿 X 平移 0.4 米，再沿 Y 挤出 0.2 米。两条路径在 Workbench 局部坐标下都得到 8 个顶点、跨度 2.2 × 0.2 × 0.75 米、体积 0.3 立方米的闭合体。
4. 单独检查非法闭环、零滑移比例、零半径、过期代次和批处理中途失败。HTTP 参数错误返回 422，失败后原始输入哈希保持不变。通过 Skill 实时命令清单核对生成的参考文档。

## 测试入口

```sh
cargo test --manifest-path packages/modeling/Cargo.toml --workspace --locked
cargo clippy --manifest-path packages/modeling/Cargo.toml --workspace --locked --all-targets -- -D warnings
pnpm --filter @dreamerbird/workbench build:scene
pnpm exec tsc -p examples/playground/tsconfig.json --noEmit
node scripts/check-modeling-abi.mjs
node docs/verification/samples/m23/replay.mjs
pnpm exec jest --runInBand --testTimeout=60000 --forceExit
pnpm --filter dreambird-playground test:e2e 'modeling-http.e2e.ts|agent-skill.e2e.ts|scene-pipe.e2e.ts'
pnpm --filter dreambird-playground test:e2e modeling.e2e.ts -g 'editable viewport drawing|editable plate|editable points support|editable mesh creates|M16 proportional|context toolbar scrubs|viewport toolbars share'
```

## 范围

- Chromium 用鼠标验证了 XY 落点和顶点滑移。斜面选择、法线偏移和吸附由组件及几何测试覆盖。边滑移由 Rust 和 HTTP 对照脚本覆盖。
- 单次 Agent polyline 接受 2 至 32 个局部坐标点，闭环至少 3 点。Geometry Pipe 的 polyline 引用具名顶点。separate 返回提取的新网格，需要独立场景对象时使用 Agent 分离操作。
- 边界边只能向有邻面的方向滑移。分叉或非流形选边会被拒绝。对多个不连通选区做比例旋转或缩放时使用共享轴心。

## 结果

- Rust 工作区 243 项通过，1 项原有基准忽略。格式、严格 Clippy、Workbench 构建、Playground 类型检查、改动包源码 ESLint 和 ABI 核对通过。
- 全仓 Jest 通过 2,566 项，跳过 9 项。全仓运行开始后新增的工具栏用例包含在随后通过的 7 组 48 项专项测试中，两次计数有重叠。
- Chromium 通过 7 项视口和 13 项 HTTP、Skill、Scene Pipe 用例。首轮 HTTP 测试误把参数错误预期写成 400，按桥接契约改为 422 后重跑两项均通过。
- 5 个旧工程样本、9 帧回放和本地打包外部宿主检查通过。运行 `CHROMIUM_PATH=/usr/bin/chromium node scripts/check-modeling-package.mjs` 验证启用、停用、加载失败及恢复。未发布。
- 在本机 Playground 上单独运行 `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node scripts/check-editable-browser.mjs http://localhost:5198`。无头 Chromium 156 下，小棱柱 1,000 次直接编辑 P95 为 0.3 ms，五次 WASM 线性内存采样均为 1,245,184 字节。网格旋转 50.7 FPS，每帧同步拾取并重绘 27.2 FPS。此环境未达到稳定 60 FPS，需在目标 GPU 上复测。
