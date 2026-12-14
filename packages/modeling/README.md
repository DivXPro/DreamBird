# Studio 几何内核

Theatre 2.0 私有 Rust 工作区，负责参数化长方体、单环轮廓挤出与单个矩形贯穿开口。使用右手系，局部 +Y 向上，+Z 为正面，尺寸范围 0.001 到 10,000 米。对象变换由 Studio 处理。操作说明见 [Studio 场景指南](../studio/SCENE.md#原生建模试用)。

## 编译与验证

在仓库根执行以下命令。常规 Studio 构建直接使用已提交的 WASM，只有修改内核才需要 Rust。当前产物使用 rustc 1.100.1 构建。修改 ABI 时同步更新 Studio 下的 `scene/modeling/kernel.ts` 和握手版本。

```sh
rustup target add wasm32-unknown-unknown
cargo test --locked --manifest-path packages/modeling/Cargo.toml
sh packages/modeling/build.sh
pnpm exec jest --runInBand packages/studio/src/scene/modeling
pnpm --filter @dreamerbird/studio build:scene
pnpm --filter camera-host-demo test:e2e modeling.e2e.ts
```

## 几何与文档

- `solid-v1` 长方体以底面中心为原点，沿用初版尺寸绑定。可附加一个 `rectOpening`，保存启用状态、中心横坐标、下沿标高及宽高。下沿为零时生成门洞，正值时生成有窗台的内环。墙面按洞口边界分块，厚度面只沿外露边生成。开口两侧和顶部至少留 1 mm。
- `profileExtrusion` 在局部 XZ 平面记录 3 到 4096 个带 ID 的点，末点和首点隐式相连。宽、深为包围盒尺寸，挤出高度绑定到 `height`。内核按渲染精度检查短边、折返和自交，在定向平面上做耳切三角化。正反顺序均产生外向法线。
- 三角形到面的映射中，0 到 5 分别为前、后、右、左、顶、底，6 到 9 为开口左壁、右壁、过梁底面、窗台。16 + i 为轮廓第 i 条边挤出的侧面。面号仅在当前网格代次内有效。草图点 ID 独立于渲染索引。真实边不包含封盖三角形的内部对角线。
- 验收样本为 4 × 3 × 0.25 m 的墙。未开洞时体积 3 m³，表面积 27.5 m²。门洞高 2.25 m、宽 1 m 时体积 2.4375 m³，宽度改到 1.2 m 后体积 2.325 m³。

## Worker 协议和 ABI 2

每个 Worker 持有独立的 WASM 实例。长方体和开口用 f64 标量传参。多边形先用 `reserve_points(n)` 预留空间并交错写入 f64 的 X、Z，再调用 `evaluate_profile(height)`。返回零表示输入无效。若 `crossing_edges()` 非零，可读取两个从零开始的 u32 边序号，在编辑器标出自交位置。

成功时头部为三个 u32，分别记录渲染顶点数 V、三角形数 T、边数 E。后接 f32 位置、法线和 UV，以及 u32 三角形索引、面号、边端点索引。含头部的总字节数为 `4 × (3 + 8V + 4T + 2E)`。调用方在求值后重新读取 memory，校验长度和索引，在 release 前复制数据，再把单块缓冲转交主线程。预览与精确网格分开保存。输入错误只拒绝当前请求，资源加载或协议错误会关闭 Worker。

## 架构依据

- [Sculta 的面来源设计](https://github.com/wrong-nebula/sculta/blob/ad920b892b0e4db71b7876c4367418a1d02ffeca/crates/sculta-core/src/mesh.rs) 提供语义面与渲染三角形分离的参考。
- [threeIK 的 WASM 适配器](https://github.com/DivXPro/threeIK/blob/396c1bdc15860d342d41875a443e8bd208de66f1/src/fullbody/wasm.ts) 提供类型化缓冲和求解器生命周期的参考。
- 两个 Rust crate 均独立实现，只使用标准库和本工作区代码。二进制随 Studio 发布，不引入 Sculta 源码、脚本引擎、预编译库或网络服务。

工程只保存放置来源、建模文档和尺寸。首次建模或读取已保存的实体才加载 Worker 和 WASM。调度器合并同一对象的预览，优先处理确认操作，单次响应超时为 5 秒。历史、对象 ID、材质、选择和文件持久化由 Studio 负责。

当前每个长方体只接受一个开口。自由轮廓暂不支持内环，尚未提供通用布尔运算。参数动画需要逐帧等待求值，通用属性和关键帧命令目前均不能写入建模参数。
