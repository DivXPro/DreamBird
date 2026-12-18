# P9 几何命令与验收

在绑定的 Agent API 中传入下表的 `operation`、`args` 和 `options`。Pipe 的建模命令以 `target | 操作(...)` 提交，新建使用 `target = mesh(...)`。标成 JSON 的参数先用 `JSON.stringify` 序列化一次，再传给 `bindEdit`。共享单人与多人均由宿主重新求值，使用本地执行器时同样调用这组命令。

| 命令 | 参数 | Workbench 入口 | 资源和失败边界 |
| --- | --- | --- | --- |
| `mesh` | 新 UID、`options.name`，可选 `draw` 或 `profile` | 添加菜单的自由建模、方块、轮廓和基本体 | 场景独占。空白绘制先核验拓扑命令，以首点为枢轴。轮廓参数是 `{size,origin?,points?,operation?}` JSON，只接受一组轮廓点或一个已登记的参数化操作 |
| `meshEdit` | 命令数组 JSON 和 `generation` | 可编辑网格面板、绘点、F/M/X、网格检查和补洞 | 写共享网格和修改器。折线为单条 `{op:"polyline",points:[[x,y,z],...],closed?:true}`，复用原生点路径。长路径仅允许建点、连边与填面，最多 1,024 条指令，一次求值只更新一代 |
| `joinMeshes` | 除活动对象外的 UID 数组 JSON | 多选对象后 Ctrl+J | 场景独占。要求 2～64 个独立、静态、无外部引用、贴图相同且材质兼容的网格。保留活动对象 UID、分层来源及原始参数栈。共享网格先执行 `makeIndependent` |
| `separateMesh` | 模式 `sources`、`loose` 或 `selected`，新 UID 前缀，选区模式另传 `{mode,ids}` JSON | 进入编辑模式按 P | 场景独占。新增 UID 为前缀加 `:1`、`:2` 等。失效来源显式拒绝，没有静默回退。拆分前检查全部结果与名称、资源冲突 |
| `modeling` | 编辑数组 JSON。添加约束使用 `{op:"append",modifier:{kind:"constraint",id:"op1",enabled:true,axis:"Y",mode:"above",gap:1,relativeTo:"lamp"}}` | 属性面板的空间约束、生成器、配方和轮廓工具，K 刀切 | 读取实际输入、变换和上游依赖，写目标网格及关联消费者。约束边界和来源由宿主构造。允许结构化 operation 和可还原为受校验字面量的预设配方。导入文件沿用固定配方。任意脚本不在共享主机执行 |

这些几何写入仍是共享个人历史边界。未能构造完整逆操作时不会覆盖其他用户的提交。UI 预览取消应保持工程版本不变。几何诊断只对原有可安全填补的边界提供修复，其他非流形与自交错误仍需人工编辑。

## 可复查的用例

- `collaboration/domainGeometry.test.ts` 覆盖合并、来源与连通拆分、无效目标、闭合折线、首次绘制、长路径、空间约束与循环、受限配方、放置平面。
- `modeling/meshObjects.test.ts` 覆盖原生旧入口保留的来源、变换与错误回滚逻辑。两类入口共用 `modeling/partitionMeshes.ts`。
- `examples/playground/devEnv/editBusParity.integration.ts` 中的两项 `geometry parity` 通过本地、单人 HTTP、多人 HTTP 执行同一命令并比较持久化及重启结果。验证合并后平移拆分、首点绘制、填面及外部约束。
- `examples/playground/src/shared-drawing.e2e.ts` 通过添加菜单绘制三角面并确认取消、持久化、重载和其他浏览器可见结果。以实际 Playwright 执行日志为验收依据。

完整三模式逐控件对照仍需覆盖刀切、多选拆分、诊断修复、嵌套约束和配方编辑。领域测试与接口测试不能替代这些浏览器操作的验收。
