# Studio 几何内核

这是 Theatre 2.0 的私有 Rust 工作区。当前提供 `solid-v1` 的矩形直线挤出，Studio 以参数化长方体开放。宽、高、深为局部 X、Y、Z 尺寸，单位米，右手系，底面中心在原点，正面朝 +Z。每个维度取值 0.001 到 10,000。对象变换由 Studio 处理。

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

`modeling-core` 保存四边形和外向绕序。六个角色按 front、back、right、left、top、bottom 排列，每个面拆为两个三角形。硬边拆点后保留真实棱边和面映射，命中结果随网格代次失效。测试样本 4 × 3 × 0.25 m 的体积为 3 m³，表面积为 27.5 m²。

`modeling-wasm` 使用三个 f64 标量输入，ABI 1 的静态输出槽占 1,056 字节。每个 Worker 保留一个独立实例。调用方在下一次求值或 release 前复制输出，随后将单块缓冲转交主线程。位置缓存单独分配，预览写入不改变撤销或取消所需的精确数据。变长轮廓需要新布局，不能按此固定尺寸解码。

## 架构依据

- [Sculta 的面来源设计](https://github.com/wrong-nebula/sculta/blob/ad920b892b0e4db71b7876c4367418a1d02ffeca/crates/sculta-core/src/mesh.rs) 提供语义面与渲染三角形分离的参考。
- [threeIK 的 WASM 适配器](https://github.com/DivXPro/threeIK/blob/396c1bdc15860d342d41875a443e8bd208de66f1/src/fullbody/wasm.ts) 提供类型化缓冲和求解器生命周期的参考。
- 两个 Rust crate 均独立实现，只使用标准库和本工作区代码。二进制随 Studio 发布，不引入 Sculta 源码、脚本引擎、预编译库或网络服务。

工程只保存放置来源、建模文档和尺寸。首次建模或读取已保存的实体才加载 Worker 和 WASM。调度器合并同一对象的预览，优先处理确认操作，单次响应超时为 5 秒。历史、对象 ID、材质、选择和文件持久化由 Studio 负责。

下一步是为轮廓挤出增加变长缓冲、稳定点 ID、闭合校验和三角化，再接入单门洞。参数动画需要逐帧求值等待机制，目前通用属性和关键帧命令均不能写入建模参数。
