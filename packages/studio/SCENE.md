# @dreamerbird/studio

Studio 2.0 的静帧和视频导出共用场景渲染器。示例通过显式开启 `agent.exposeGlobal` 获取 API，宿主也可以直接使用 `useStudio` 返回的 `api`。

## Previs Capture

两条导出命令都走同一个离线渲染核心:

```ts
import type {
  StudioApi,
  StillExportResult,
  VideoExportResult,
} from '@dreamerbird/studio'

const api: StudioApi = window.__studioApi

// 白模静帧:指定相机、时间点、精确 1920x1080
const {jobId} = await api.exports.captureStill({
  cameraId: 'camera:main',
  renderMode: 'clay',
  output: {width: 1920, height: 1080},
  timeMs: 2500,
})

let snapshot = await api.jobs.get({jobId})
while (snapshot.state === 'running' || snapshot.state === 'pending') {
  await new Promise((resolve) => setTimeout(resolve, 250))
  snapshot = await api.jobs.get({jobId})
}
if (snapshot.state !== 'succeeded') throw snapshot.error

const still = snapshot.result as StillExportResult
// still.blob / fileName / width / height / timeMs / renderMode
```

```ts
// 确定性白模动画:0–4s、24fps、720p H.264 MP4
const {jobId} = await api.exports.startVideo({
  cameraId: 'camera:main',
  renderMode: 'clay',
  aspectRatio: '16:9',
  range: {startMs: 0, endMs: 4000},
  fps: 24,
})

const result = (await waitForJob(jobId)) as VideoExportResult
// waitForJob:调用方对 jobs.get 的轮询封装(状态离开 running/pending 即返回)
// result.mimeType === 'video/mp4' (WebCodecs 主路径)
// result.encoding === 'webcodecs' | 'mediarecorder'
// result.width / height / fps / durationMs / codec / range
```

### 参数

共享参数:

| 参数 | 说明 |
| --- | --- |
| `cameraId` | `camera:<key>`;缺省当前活动相机。无活动相机 → `INVALID_STATE` |
| `renderMode` | `styled`(默认)或 `clay`(临时白模材质覆盖) |
| `output` | 精确像素尺寸;缺省当前 canvas drawing buffer 尺寸 |
| `aspectRatio` | `16:9` / `9:16` / `1:1` / `4:3` / `3:4`;与 `output` 同时给出时 `output` 优先 |
| `clayColor` | 白模颜色,默认 `#D8D8D8` |
| `background` | `scene`(默认 styled)/ `neutral`(默认 clay)/ `transparent`(仅静帧) |

`captureStill` 额外参数:

- `timeMs`:毫秒;缺省当前播放头;自动 clamp 到 `[0, sequence.length * 1000]`,不抛错。

`startVideo` 额外参数:

- `range`:缺省完整 sequence;要求 `0 <= startMs < endMs <= length * 1000`。
- `fps`:整数 `1..60`,默认 `30`。

同一场景同一时间只允许一个导出任务;并发请求返回 `INVALID_STATE`。

### 渲染语义

- 输出走独立 `WebGLRenderTarget`,不读取 DOM canvas;像素尺寸精确等于请求值。
- 导出期临时将相机 aspect 改为 `width / height`,关闭 R3F 自动帧循环并手动
  `advance()`;逐帧设置 sequence 位置,不依赖实时播放速度。
- 编辑器辅助对象(地面网格、相机视锥、路径线、瞄准点、gizmo 等)在导出期
  统一隐藏,结束后恢复。
- `clay` 使用 `scene.overrideMaterial` 的中性灰 `MeshStandardMaterial`
  (`metalness: 0`、`roughness: 1`、无贴图 / 顶点色 / 环境反射、opaque、
  `depthWrite: true`、`DoubleSide`),蒙皮与实例化网格同样覆盖。
- 场景没有任何灯光时临时添加中性三点光;已有灯光只读复用。
- 成功、异常、`jobs.cancel`、场景 dispose 都走同一条幂等恢复路径:恢复材质、
  灯光、背景、fog、相机 aspect / 投影矩阵、renderer 尺寸 / pixelRatio /
  render target / clear color / 色彩空间 / autoClear,以及播放头与播放状态。
  不写 undo、不 bump revision、不持久化任何临时改动。

### 视频编码

- 主路径:`WebCodecs VideoEncoder`(H.264/AVC)+ 包内纯 TypeScript MP4 muxer,
  输出 `video/mp4`,关键帧间隔约 1 秒。
- 码率:1080p 及以上 12 Mbps,720p 及以上 6 Mbps,更小尺寸 4 Mbps。
- 帧时间戳严格按 `i / fps` 计算,总帧数
  `max(1, round((endMs - startMs) / 1000 * fps))`;编码器 flush 后关闭全部
  `VideoFrame`,视频无音轨。
- 仅当 `VideoEncoder` 或 H.264 配置不可用时显式降级到 `MediaRecorder`
  (通常为 WebM)。结果如实返回 `encoding: 'mediarecorder'` 与实际
  `mimeType`,不会伪装成 MP4。
- 用户提前停止时,`durationMs` 报告实际已编码时长。

### 错误

导出使用现有 `AgentApiError`,常见错误码:

`INVALID_ARGUMENT`、`INVALID_ID_KIND`、`OBJECT_NOT_FOUND`、
`INVALID_STATE`、`SCENE_UNAVAILABLE`、`CAPABILITY_UNAVAILABLE`、
`JOB_CANCELLED`、`INTERNAL_ERROR`。

### 桥接

命令与浏览器 JS API 共用同一导出核心。HTTP 桥接的 `hello/schema` 会列出
`exports.captureStill` 与 `exports.startVideo`;任务结果中的 `Blob` 由桥接
上传并替换为 `{fileId, fileName, mimeType, size, width, height, ...}` 文件
描述,绝不把 `Blob` 做 JSON 序列化。

## 已知限制

- 浏览器 H.264 编码档位支持不一致;Safari / Firefox / Chromium 的可用
  profile 与分辨率上限可能不同,不支持时回落到 MediaRecorder。
- MediaRecorder 路径受实时录制能力影响,不保证逐帧确定性;需要严格确定性
  时请确认结果 `encoding === 'webcodecs'`。
- 超大尺寸(接近 `16384` 像素)受 GPU / 编码器内存与 `MAX_TEXTURE_SIZE`
  限制,失败时返回结构化 `CAPABILITY_UNAVAILABLE` / `INTERNAL_ERROR`。

## 原生建模试用

在 `useStudio` 或 `mountStudio` 的选项中传入 `modeling: {enabled: true}`。Web 与桌面 demo 都已开启。工具栏模型库旁的「添加参数化长方体」会在地面创建一个 1 米见方的实体。选中后在右侧「参数化长方体」中拖动或输入宽、高、深。按 Enter 确认，Esc 取消。一次拖动对应一次撤销。对象变换的缩放独立于这三个局部尺寸。

### 绘制与挤出

1. 在工具栏选择「绘制底面轮廓」。默认使用局部 XZ 俯视图。落下第一点之前，可切换到「在视口绘制」，默认在世界地面 Y = 0 点选，虚线预览挤出高度。视口绘制时相机和框选暂停，指向天空的点击会被忽略。两种模式默认吸附 0.25 米，按住 Shift 可按 0.01 米吸附。
2. 「矩形」点击两个对角点，生成以底面中心为轴心的参数化长方体。「多边形」沿边界依次点选，保留草图中的局部坐标。拖动点可以修改位置，点击边可以插点，选中点后按 Delete 删除。草图内的撤销只回退点编辑。
3. 填写高度后点「挤出」。绘制新多边形时点击首点也会直接闭合并提交。自交时，红线和边号标出相交位置。取消或校验失败不会写入工程。俯视图中新建的对象使用自动放置位置。视口绘制的对象放在所画位置，底面包围盒中心为对象原点。选中多边形后可用「编辑轮廓」修改底面。

### 在其他平面绘制

选择「在视口绘制」后，先选工作平面，再落下第一点。可选 XZ、XY、YZ 或「自定义法线」。三种预设分别沿世界 +Y、+Z、+X 方向挤出。自定义法线可输入任意非零 XYZ 向量，系统将其归一化。平面偏移是沿法线从世界原点量出的有符号米数。若相机位于平面内，先修改偏移，或退出绘制、旋转视角再进入。

选择「拾取表面」后，第一次点击模型只确定平面。命中点为吸附网格原点，法线朝向视点。随后在该平面画矩形或多边形。挤出后新对象有自己的位置、旋转和局部轮廓。移动被拾取的模型不会带动新对象。编辑现有轮廓仍在局部俯视图进行。

### 推拉与倒角

- 点击「选择面」，再点击需要修改的面，选择「推拉面」。沿绿色手柄拖动，或输入有符号的米数后点「应用」。正值沿外法线拉出，负值向内推入。正对视线时向上拖动代表拉出。按 Shift 将拖动步长由 0.1 米切到 0.01 米。松手确认一次操作，Esc 取消。
- 长方体支持六个外面及门窗洞口内壁，移动一侧会固定对面。底面推拉时落地门洞随底面延伸。多边形支持顶面、底面和轮廓侧面。侧面推拉平移对应边的两个端点，邻边随之调整。操作不写入对象变换轨道。
- 在属性面板输入「倒角宽度」。设为 0 可恢复锐边。长方体的 12 条外棱统一切平，洞口净宽保留。多边形沿原轮廓两条邻边等距切角，形成贯穿挤出高度的斜面。当前使用统一宽度，未提供圆角、逐边宽度和对倒角面再次推拉。倒角侵入洞口、压扁边或产生自交时会退回上次有效几何。

### 编辑门窗洞口

选中长方体，可用「选择面」在视口悬停预览，点击固定整个面。选中局部前面或后面时，可以添加门洞或窗洞，按 Esc 退出选面。未开启选面时默认沿局部 Z 轴贯穿墙体。选中墙面后，新开口以点选位置的局部 X 为水平中心，靠近边缘时自动向内收。未选面时先尝试墙体中央，再尝试已有开口两侧。每个长方体最多保存 64 个开口。

多个开口可在下拉列表中按编号切换，用上下箭头调序。编号随开口保留。点选洞口内壁也能选中对应开口。开口之间至少留 1 毫米，可上下错层排列。

点「在视口拖动开口」后，直接拖动高亮区域移动开口，拖右侧或顶部圆点调整宽高。松手提交，Esc 取消。侧视时可改用属性面板的正视图。

在属性面板的正视图中拖动色块移动开口，拖右侧圆点对称调宽，拖顶部圆点调高。按住 Shift 可精调，Esc 取消。也可直接输入开口宽度、高度、水平偏移和离地高度。离地高度为零时洞口落地。关闭「开口」会保留参数，「删除」会移除该开口。每次确认可单独撤销。

### 几何吸附

在视口绘制时默认开启「几何吸附」。橙色圆环表示吸附到已有原生实体的顶点、边中点、边上位置、共面边交点或棱边与工作平面的交点。按住 Alt 临时跳过几何吸附，仍可用 Shift 精调网格。改变工作平面或重新打开吸附可刷新参考几何。

### 编辑拓扑

1. 在属性面板点击「选择顶点」「选择边」或「选择面」。在模型表面移动鼠标预览最近的特征，单击固定选择。编辑时显示可选的拓扑边，包括内插和环切产生的共面边。按住 Shift 单击可增选或取消同类元素，Esc 退出。导出时隐藏辅助线。
2. 填入局部 X、Y、Z 位移，单位为米，再点「移动选区」。移动边会移动两个端点，移动面会带动共享顶点。多个选中元素共享的顶点只移动一次。
3. 单选一个平面，在「内插与挤出」中按米输入内插距离和向外挤出的深度。两项至少一项大于零。例如内插 0.1、深度 0 会留下可单独选择的中心面和外圈。再点选中心面，设内插 0、深度 0.3，即可做出高 30 cm 的凸台。也可以一次填入两个值完成。基础实体的「推拉面」仍用于调整原始尺寸。
4. 单选一条边后可用「细分边」插入中点，或按米输入宽度，点「单边倒角」切出平斜面。宽度沿两侧面量取。按住 Shift 再选一条或多条凸棱即可用「多边倒角」，相邻切面会在转角处相交。一次最多选 64 条，受影响的面须为无孔凸多边形。切面碰到无关顶点或宽度过大时会拒绝操作。
5. 在长方体上选一条边，输入 1% 到 99% 的位置，点「环切」。从选中边出发，切线依次穿过四边面的对边，直到闭合。50% 表示中点。遇到三角面、开孔或无法闭合的面带会取消操作。可继续环切，也可选中最多 64 个相邻共面区域，一起做「内插与挤出」。共享边不产生内部侧壁。
6. 选择一条拓扑边的两个端点，点「焊接到中点」。该边会收拢为一个顶点并去除两侧退化的三角形。无法直接连接的顶点或会造成翻面的焊接会被拒绝。
7. 要在实体上做贯穿孔，可以先在前后两个平行面各内插相同的距离，深度设为 0。选中一个中心面，旋转视角后按住 Shift 选中另一面，再点「桥接面」。两个面须位于同一建模对象内，朝向相反、轮廓对齐且同形，均为无孔凸多边形。桥接路径穿过其他表面时会拒绝操作。

### 布尔运算与修改器

先放置两个原生实体并调整相对位置。选中要修改的实体，展开「布尔运算」，选另一个实体作为工具，选择并集、差集或交集后点「应用」。例如让柱状挤出体穿过墙体，选墙作目标、柱体作工具并执行差集，即可得到异形贯通孔。工具实体会保留。导入的任意网格暂不作为工具。

- 默认保存应用时的快照，之后可以把工具移开观察切口。修改或删除工具不会改变结果。
- 勾选「关联工具实体」再应用，修改工具形状或调整两者的相对位置会自动重算。联动本身不增加撤销步骤。删除工具时回退到建立关联时的快照，撤销删除后恢复联动。想保留当前切口再移动工具，可在该修改器上点「冻结当前工具几何」。
- 不支持循环关联。联动产生空结果或上游几何不可用时，面板会提示，视口可能仍显示上一次的有效网格。恢复有效位置后再导出。精确导出会拒绝尚未完成的重算，连续动画可先冻结工具。

修改器列表按开口、倒角、拓扑与布尔操作的顺序执行。可停用、恢复、删除，箭头在同一阶段内调序。每次修改可撤销。若上游修改使下游锚点失效，先停用依赖项。空结果、无效几何、超出文档或网格上限的操作会被拒绝。布尔和拓扑编辑结果沿用目标材质并重新生成 UV。

### 宿主配置

默认关闭新建和尺寸编辑。含建模对象的工程仍会加载内核以只读方式显示几何。未知版本保留原文档并显示占位框。计算失败时可在属性面板重试。未就绪、预览中或无法识别的几何会阻止精确出帧。

内核在模块 Worker 中按需加载。宿主应允许同源 Worker 和 WebAssembly 执行。默认资源随包提供，由构建工具解析相对 URL。需要自行托管时可用 `modeling.wasmUrl` 指定可信的完整内核 URL，用 `modeling.workerFactory` 返回实现同一协议的新 Worker。本版要求 Worker 协议 7 和 WASM ABI 7，自托管时须同步部署两者。工程数据不能指定加载地址。旧版 Studio 无法识别这种来源，试用前请为需回退的工程保留副本。
