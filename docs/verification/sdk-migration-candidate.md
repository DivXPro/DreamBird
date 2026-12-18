# Modeling ABI / Worker 升级候选说明

> 后续候选 `986ceed9` 的构建、完整浏览器回归、性能复测及接入限制见[第二轮验收记录](dreamloom-readiness-986ceed9.md)。以下保留此前候选的证据。

> 候选升级说明，依据候选源码与 `packages/modeling/README.md` 汇总。不是发布记录，也不表示已验收。当前源码标记 ABI 25、Worker 协议 26；两者需成套升级。

## 升级步骤

1. 在包含锁文件的仓库根目录按 README 的 Rust 工具链和命令构建 `modeling-wasm`，生成 `packages/workbench/src/scene/modeling/kernel.wasm`。内核改动应同步 Rust 导出、Workbench `kernel.ts` 绑定与 Worker 消息处理。
2. 检查 `packages/modeling/crates/modeling-wasm/src/lib.rs` 的 `abi_version()`、`kernel.ts` 的 `modelingProtocol` 与 Worker 协议常量一致。当前预期值分别为 ABI 25 与 Worker 26；不要仅以单一版本号判断兼容。
3. 发布 Workbench 构建时一并携带其编译后的 Worker、匹配的 WASM 资产及绑定代码。自托管场景同步部署三者，确认 `modeling.wasmUrl` 和 `modeling.workerFactory` 所指资源来自同一版本。
4. 在候选发布包上运行 ABI 检查脚本，确认源与打包 JS/WASM 版本一致、WASM 文件相同且必需导出存在。本次检查结果见下文。

## 兼容范围

- ABI 25 与 Worker 协议 26 是配套协议。Worker 启动时校验协议；旧 Worker、新内核或反向组合可能因版本不匹配拒绝请求，应整体更新。
- 每个 Worker 持有独立 WASM 实例。ABI 包含二进制拓扑/网格输入与输出、拓扑帧处理及几何求值接口；JS 绑定负责输入编码、结果长度和索引校验，并在释放 WASM 内存前复制数据。
- 工程保存的数据与内核 ABI 是不同层次。README 所述旧 `solid-v1` 与单开口文档可继续读取；这不保证旧 Worker、自托管内核或所有历史脚本兼容。Pipe/recipe 的支持范围以 README 当前解释器和参数说明为准，超范围命令可能产生步骤错误。
- 自定义 Worker 必须实现当前消息协议和响应/转移缓冲约定；任意旧 Worker 不在兼容承诺内。工程数据不能指定内核加载地址。

## 回滚

回滚时将 Workbench、Worker、WASM 和 `kernel.ts` 绑定整体恢复到同一已知版本。若升级后保存或转换了工程数据，先保留副本，并用目标旧版验证后再覆盖；当前文档材料未定义跨版本数据降级保证。回滚期间不要混用新旧自托管资产。

## 发布制品清单

- Workbench 构建产物（含建置后的 `kernel.js` / ABI 绑定）
- 与该构建匹配的模块 Worker 代码及其消息协议版本
- `packages/workbench/src/scene/modeling/kernel.wasm` 对应的打包 WASM
- 自托管部署时的 WASM URL、Worker factory 实现及其部署配置
- 锁定依赖和构建来源记录；可附 WASM 哈希用于确认部署一致性


## 本地候选核验

候选提交 `98749d8629db66851019f5c5ddd8fb46c9c2e0d5` 的源码和 dist 中的 kernel.wasm SHA-256 均为 `c0279e444ec54caffebb58d8e1e676aaf5aaeeaa7e36de5c52f1270dcb3b4c5f`。运行 `node scripts/check-modeling-abi.mjs` 通过，ABI 为 25，Worker 协议为 26。

用独立工作树检出基线 `d3e243876` 并构建依赖后，在候选仓库运行 `node scripts/check-collaboration-upgrade.mjs ../base`。两套包分别安装到独立目录。基线 ABI 24 生成的 AuthorityRecord 在候选 ABI 25 下可编辑、撤销、归档和重开。两侧包仍标记为 2.9.0，不可按此版本直接覆盖发布。此测试只覆盖旧记录向前升级，未证明任意新记录可由旧端读取。

在该提交执行 `CHROMIUM_PATH=/usr/bin/chromium node scripts/check-modeling-package.mjs`，独立安装和浏览器消费验证通过，Worker 和 WASM 各请求 4 次。

接入前仍须关闭[验收矩阵中的缺口](p8-p10-matrix.md#尚未关闭的风险)并核对[性能数据](p10-storage-performance.md)。
