# Workbench Agent HTTP 桥接(部署与调用指南)

> 面向把 Workbench 嵌入自己应用的宿主开发者与外部 Agent 运维方。浏览器里的命
> 令面本身见 [studio-agent-js-api.md](./studio-agent-js-api.md),
> 嵌入编辑器 UI 见[宿主指南](./workbench-embedding.md)。升级已有部署请参考[迁移表](../../MIGRATION.md#workbench-bridge-和宿主示例)。
>
> 本文回答一个问题:**外部进程如何只经 HTTP 驱动浏览器里的场景**——桥接进程怎么
> 起、凭据怎么注、文件怎么传、任务怎么轮询、断连是什么语义,附完整 curl 示例
> (token 一律用环境变量占位,任何真实值都不进文档、不进日志)。

## 1. 架构与两个 URL 的区别

```text
外部 Agent
   │  HTTP + Bearer Token(本文的全部内容)
   ▼
@dreamerbird/workbench-bridge   ← Node 进程,默认只听 127.0.0.1:43110
   │  内部 WebSocket:命令 / 结果 / 任务进度
   │  内部 HTTP:文件字节
   ▼
浏览器页面(WorkbenchApi)
```

浏览器配置里有**两个地址**,职责不同、缺一不可:

| 配置(env / 字段)       | 形态                     | 用途                                          |
| ---------------------- | ------------------------ | --------------------------------------------- |
| `agent.bridge.url`(WS) | `ws://127.0.0.1:43110`   | 页面与桥接的命令通道:hello、command、job 事件 |
| `agent.bridge.httpUrl` | `http://127.0.0.1:43110` | 二进制文件传输:上传取字节、导出结果写临时文件 |

外部 Agent 只用 HTTP。浏览器与桥接进程通过 WebSocket 通信，握手时须同时提供 `studio-v1` 和 `token.<encodeURIComponent(token)>` 两项子协议。服务端只回传 `studio-v1`。

## 2. 启动桥接

### 2.1 程序化

```ts
import {createWorkbenchBridge} from '@dreamerbird/workbench-bridge'

const bridge = await createWorkbenchBridge({
  host: '127.0.0.1', // 缺省 127.0.0.1
  port: 43110, // 缺省 43110;0 = 系统分配,返回值带实际端口
  token: process.env.STUDIO_BRIDGE_TOKEN, // 见 §3;也可用 authenticate 回调
  corsOrigins: ['http://localhost:3000'], // 见 §4:精确 origin 白名单
  maxUploadBytes: 200 * 1024 * 1024, // 缺省 200MB
})
console.log(bridge.origin) // http://127.0.0.1:43110
await bridge.close() // 幂等:场景会话、HTTP、任务投影、临时文件全部清理
```

没有 token 也没有 `authenticate` 回调时**拒绝启动**;两者同时配置是 AND (两项都必
须通过),不存在「配多了反而放宽」。

### 2.2 CLI

```bash
pnpm --filter @dreamerbird/workbench-bridge build:ts   # 先产出 dist
STUDIO_BRIDGE_TOKEN='<由部署方提供>' \
  node packages/workbench-bridge/dist/cli.js \
  --port 43110 \
  --cors-origin http://localhost:3000
```

或安装后的 bin:`workbench-bridge --port 43110 ...`。参数:

- `--host <host>`(默认 127.0.0.1)、`--port <port>`(0 = 系统分配);
- `--token-env <name>`:token 的**环境变量名**(默认
  `STUDIO_BRIDGE_TOKEN`)—— CLI 刻意不接受命令行直传 token,避免它出现在进
  程列表与 shell 历史里;
- `--cors-origin <origin>`:放行一个 CORS 来源,可重复;缺省不放行任何来源;
- 进程只打印实际 origin 与场景连接状态翻转(connected/unavailable),不打印凭据。

### 2.3 环境变量

`resolveBridgeConfigFromEnv()`(CLI 之外的部署脚本可直接用):

| 变量                             | 含义                         |
| -------------------------------- | ---------------------------- |
| `STUDIO_BRIDGE_HOST`             | 监听地址                     |
| `STUDIO_BRIDGE_PORT`             | 端口                         |
| `STUDIO_BRIDGE_TOKEN`            | Bearer Token                 |
| `STUDIO_BRIDGE_CORS_ORIGINS`     | 逗号分隔的精确 origin 白名单 |
| `STUDIO_BRIDGE_MAX_UPLOAD_BYTES` | 上传字节上限                 |

### 2.4 浏览器侧(宿主页面)

页面**默认不连桥接**;宿主显式给三个值才启动桥接客户端:

```tsx
useWorkbench({
  project: 'Space',
  agent: {
    bridge: {
      url: 'ws://127.0.0.1:43110', // WS 通道
      httpUrl: 'http://127.0.0.1:43110', // 文件传输
      token: injectedToken, // 部署方注入;不要硬编码进仓库
    },
  },
})
```

`examples/playground` 是可直接跑的范例:三个环境变量
`VITE_STUDIO_AGENT_WS` / `VITE_STUDIO_AGENT_HTTP` /
`VITE_STUDIO_AGENT_TOKEN` 齐全才连接,缺一就保持默认(不连桥接), demo 照常
可用。注意 `corsOrigins` 是**桥接(服务端)配置**,浏览器配置没有、也不需要这个字
段。

## 3. Token 注入与鉴权

- 所有 `/v1` 路由要求 `Authorization: Bearer <token>`;缺失或错误一律 401
  (`UNAUTHORIZED`),且不区分「路由不存在」与「未授权」,不泄露路由表。
- token 比对是 constant-time;桥接任何模块都不打印 token。
- Agent 侧用环境变量持有 token,不要写进脚本、日志或提交记录:

```bash
export STUDIO_API_URL=http://127.0.0.1:43110
export STUDIO_TOKEN='<由部署方提供>'
curl -H "Authorization: Bearer $STUDIO_TOKEN" \
  "$STUDIO_API_URL/v1/health"
```

## 4. CORS:精确白名单

浏览器的文件传输(fetch 到 `httpUrl`)是受 CORS 约束的跨域请求;WS upgrade不走
CORS(鉴权在 subprotocol)。规则:

- 白名单为空 = 不放行任何来源(默认);
- 命中白名单才回显该 origin,**绝不回显任意 origin**;
- `*` 可用但永不携带 credentials 头,不建议——写页面的**精确 origin** (如
  `http://localhost:3000`,协议 + 主机 + 端口,不带路径);
- 浏览器侧文件请求被 CORS 拦时,页面控制台会打出提示,给出页面 origin 与桥接
  httpUrl,照它把精确 origin 加进 `corsOrigins` 即可。

WS upgrade 不走 CORS 预检,但 origin 检查沿用同一份 `corsOrigins` 白名单:白名单
为空(本地开发默认)时不做来源检查;白名单非空时,upgrade 请求的 `Origin` 头必须
精确命中白名单,不匹配或缺失一律拒绝(403)。所以部署到远程页面时,把页面的精确
origin 写进 `corsOrigins` 后,HTTP 与 WebSocket 两条通道的来源约束是一致的。

改监听地址、端口、CORS 都靠**重启桥接**生效,浏览器场景无需重建。

## 5. HTTP 路由一览

| 路由                       | 用途                                                          |
| -------------------------- | ------------------------------------------------------------- |
| `GET /v1/health`           | 桥接状态 + 浏览器场景连接状态(`scene: connected/unavailable`) |
| `GET /v1/schema`           | API 版本、命令元数据、DTO、错误码;无场景连接时 503            |
| `POST /v1/commands`        | 执行命令(见 §6)                                               |
| `POST /v1/modeling/import` | 将原始 OBJ、GLB 或 STL 字节导入可编辑模型（见原生可编辑建模） |
| `POST /v1/files`           | 上传原始字节 → `fileId`(见 §7)                                |
| `GET /v1/files/:id`        | 下载导出结果等临时文件                                        |
| `GET /v1/jobs/:id`         | 任务状态与结果(见 §8)                                         |
| `POST /v1/jobs/:id/cancel` | 取消可取消的任务(202 = 已转发,终态以轮询为准)                 |

## 6. 命令调用、requestId 与重试

```http
POST /v1/commands
Authorization: Bearer <token>
Content-Type: application/json

{"requestId": "agent-20261019-0007", "name": "objects.update", "args": {...}}
```

- `requestId` 必填非空;同一桥接 + 同一场景会话内,写命令按 `requestId` **去重**:
  重放返回第一次的缓存结果,不会重复创建对象或关键帧。网络超时后重试写命令时**复
  用原 requestId**,不要换新的。去重不跨桥接重启、不跨页面重连(新会话重置作用
  域)。
- 成功:`200 {"ok": true, "result": ..., "revision"?: n}`(`revision` 只在涉及持久
  项目状态的 mutation 上返回);job 命令见 §8。
- 失败:`{"ok": false, "error": {code, message, retryable, details?}}` 加合适的
  HTTP 状态(400/401/404/409/413/503/500)。**分支依据是 `error.code`**, HTTP 状态
  只表达类别;`retryable: true` 才建议重试。
- 项目写命令可选 `args.expectedRevision`(取自已读快照的 `revision`),不匹配返回
  `REVISION_CONFLICT` 且不执行写入——冲突后重新读取再改,不盲目覆盖。

### 写入前检查交互状态

在 `GET /v1/schema` 中确认有 `context.inspect` 后，向 `POST /v1/commands` 发送以下请求。

```json
{"requestId":"inspect-1","name":"context.inspect","args":{}}
```

响应的 `result` 包含 `mode`、`region`、`tool`、`selectionCount`、`operators` 和 `busy`。预览占用期间，冲突写入返回 HTTP 409 和 `INVALID_STATE`，当前上下文见 `error.details.actual`。用户结束预览后重新查询，再用新的请求 ID 提交。 编辑模式本身不表示 busy：动作和姿态手势完成后即提交并可撤销，Esc 取消正在进行的手势。F9 调整最近适用的建模操作时，先确认或取消再写入场景。Agent 姿态会话仍使用独立的提交与取消流程。脚本可用 [`require_context`](scene-pipe.zh-CN.md#检查交互条件) 同时检查操作前提。前提不满足时，比较 `error.details.cause.expected` 和 `error.details.cause.actual`。

### 执行场景 Pipe

通过 `POST /v1/commands` 调用 `pipe.validate`，参数为 `{script}`。确认预检结果后调用 `pipe.execute`，传入 `{script, expectedRevision}`。两次请求各自使用独立的 `requestId`。执行中断时检查已返回的对象和片段 ID，避免重复创建。导出任务通过 `jobIds` 返回。

也可以[用命令行直接运行 .pipe 文件](scene-pipe.zh-CN.md#运行文件)。

### 保存生成的网格

将模型名称和网格数据直接传给 `POST /v1/commands`。下面是一个三角面的最小请求，多零件模型把各零件放在同一个 `meshes` 数组里。

```json
{
  "requestId": "save-triangle-001",
  "name": "assets.saveModel",
  "args": {
    "name": "Triangle",
    "meshes": [
      {
        "positions": [0, 0, 0, 1, 0, 0, 0, 0, 1],
        "indices": [0, 2, 1],
        "color": "#336699"
      }
    ]
  }
}
```

返回 HTTP 202 后轮询 `GET /v1/jobs/<jobId>`。成功后取 `result.id`，再用 `models.create` 放置到当前场景。网格的变换和单位见 [浏览器 API](studio-agent-js-api.md#保存-agent-生成的模型)。HTTP 请求沿用桥接的命令大小限制，默认 1 MiB。

低/中模、风格化形状可以从配方生成:用 `studio-agent` skill 的 `references/modeling.md` 和 `scripts/build-model.mjs` 产出 `assets.saveModel` 参数，脚本会按 1 MiB 命令上限检查序列化大小。高保真、带 UV/贴图/蒙皮的模型应走 `assets.importModel` 导入 GLB/FBX。

## 7. 文件:fileId 上传与下载

模型导入两步走(二进制不进 JSON、不经 WebSocket):

```bash
# 1) 上传原始字节(body 即文件内容,不是 multipart;X-File-Name 需百分号编码)
curl -X POST "$STUDIO_API_URL/v1/files" \
  -H "Authorization: Bearer $STUDIO_TOKEN" \
  -H "Content-Type: model/gltf-binary" \
  -H "X-File-Name: $(python3 -c 'from urllib.parse import quote; print(quote("Y Bot.glb"))')" \
  --data-binary '@/path/to/Y Bot.glb'
# → 201 {"ok":true,"result":{"fileId":"...","fileName":"Y Bot.glb","mimeType":"...","size":267904}}

# 2) 命令引用 fileId;浏览器经内部 HTTP 取回字节后走既有导入管线
curl -X POST "$STUDIO_API_URL/v1/commands" \
  -H "Authorization: Bearer $STUDIO_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"requestId":"agent-…-0008","name":"assets.importModel",
       "args":{"file":{"fileId":"<上一步的 fileId>","fileName":"Y Bot.glb","mimeType":"model/gltf-binary"}}}'
# → 202 + 任务快照(见 §8)
```

导出结果(视频)反向流动:任务成功结果的 `result` 是
`{fileId, fileName, mimeType, size}`,下载:

```bash
curl "$STUDIO_API_URL/v1/files/<fileId>" \
  -H "Authorization: Bearer $STUDIO_TOKEN" -o shot.webm
```

临时文件有大小上限(`maxUploadBytes`,超限 413 `PAYLOAD_TOO_LARGE`)与过期清理(默认
1 小时);**上传成功 ≠ 已入资产库**,入库以导入任务终态为准。

## 8. 任务:202、轮询与取消

`assets.importModel`、`assets.saveModel` 与 `exports.startVideo` 是任务型命令:`POST /v1/commands` 返
回 `202` + 初始快照(不会紧接着 404):

```json
{
  "ok": true,
  "result": {
    "jobId": "…",
    "kind": "assets.importModel",
    "state": "pending",
    "phase": "accepted",
    "progress": 0,
    "cancelable": false
  }
}
```

轮询 `GET /v1/jobs/:id` 到终
态:`pending | running | succeeded | failed | cancelled`。**`accepted` 只是「已受
理」,不是成功**;成功结果在终态快照的 `result` 里(导入是资产条目,导出是文件描述),
失败原因在 `error`。 `cancelable: true` 的任务可 `POST /v1/jobs/:id/cancel`(202
= 取消请求已转发;终态仍以轮询为准,取消成功为 `cancelled`,不支持取消的任务 409
`JOB_NOT_CANCELABLE`)。

## 9. 断连与故障语义

- 一个桥接实例只绑定**一个活动场景会话**;第二个页面连接会被拒绝并关闭, 不影响第
  一连接。
- 无页面连接时:`GET /v1/schema` 与命令返回 503 `SCENE_UNAVAILABLE`
  (`retryable: true`——页面连上后重试即可)。
- 页面断开(关标签页/崩溃):所有在途命令立即以 `SCENE_UNAVAILABLE` 失败, 非终态任
  务投影为 `failed`;命令**不会**被静默排队等「下一个页面」。
- 页面重连是新的场景会话:旧 `requestId` 去重作用域、旧 revision 都不复用。

## 10. 远程监听警告

默认只听 `127.0.0.1`。把 `--host` 改成 `0.0.0.0` 或局域网地址时,桥接**不会** 自
动放松任何安全检查——token 依旧必需、CORS 白名单依旧精确;但 token 是唯一防线,明文
HTTP 上它会被嗅探。远程部署请把桥接放在反向代理(TLS 终止 + 来源限制)之后,并照旧
显式配置 token 与精确 `corsOrigins`;不要因为「换远程了」就配 `*`。

## 11. 完整 curl 工作流(验收级)

以下序列就是 `examples/playground` 端到端测试
(`pnpm --filter dreambird-playground test:e2e`)走的那条主流程,全程纯 HTTP:

```bash
export STUDIO_API_URL=http://127.0.0.1:43110
export STUDIO_TOKEN='<由部署方提供>'
AUTH="Authorization: Bearer $STUDIO_TOKEN"

# 0. 健康与能力发现:先 health(scene: connected 才有命令可发),再 schema
curl -H "$AUTH" "$STUDIO_API_URL/v1/health"
curl -H "$AUTH" "$STUDIO_API_URL/v1/schema"   # 命令清单、参数 schema、错误码

# 1. 上传模型文件 → fileId(见 §7)
# 2. assets.importModel(202)→ 轮询 GET /v1/jobs/<jobId> 到 succeeded,
#    从 result.id 拿到资产条目 id(见 §8)

# 3. 放置模型(等到挂载完成才返回)
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0003", "name": "models.create",
    "args": {"assetId": "<资产id>", "position": {"x": 0, "y": 0, "z": 0}}}'
# → {"ok":true,"result":{"objectId":"model:Y_Bot","revision":n},"revision":n}

# 4. 读快照验证(对象清单 + 当前求值属性;无副作用)
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0004", "name": "scene.getSnapshot", "args": {}}'

# 5. 静态属性修改(compound 属性给完整值;可带 expectedRevision 乐观并发)
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0005", "name": "objects.update",
    "args": {"objectId": "model:Y_Bot",
             "props": {"position": {"x": 2, "y": 0, "z": -1}}}}'

# 6. 时长 + 关键帧 + 定位(做动画才用 keyframes.set;propPath 是叶子路径数组)
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0006", "name": "sequence.setLength", "args": {"length": 4}}'
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0007", "name": "keyframes.set",
    "args": {"objectId": "model:Y_Bot", "propPath": ["position", "x"],
             "at": 2, "value": 4}}'
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0008", "name": "sequence.seek", "args": {"position": 1}}'

# 7. 相机 + 路径 + 绑定(预设 id 用 paths.listPresets 查,不要猜)
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0009", "name": "cameras.create",
    "args": {"fromCurrentView": true}}'
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0010", "name": "paths.createPreset",
    "args": {"preset": "circle"}}'
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0011", "name": "cameras.bindPath",
    "args": {"objectId": "<camera:…>", "pathId": "<path:…>"}}'

# 8. 项目存档导出(只含 DreamBird 项目状态,不含资产与会话状态)
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0012", "name": "project.exportState", "args": {}}'

# 9. 统一删除(带类型 ID 决定完整清理:注册表、绑定回退、选择、会话态)
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0013", "name": "objects.delete",
    "args": {"objectId": "model:Y_Bot"}}'
```

视频导出(任务 + 文件往返):

```bash
# sequence 调短后从指定相机导出;202 → 轮询终态 → 下载
curl -X POST "$STUDIO_API_URL/v1/commands" -H "$AUTH" \
  -H "Content-Type: application/json" -d '{
    "requestId": "agent-…-0014", "name": "exports.startVideo",
    "args": {"cameraId": "<camera:…>"}}'
# 轮询 GET /v1/jobs/<jobId> 到 succeeded,result = {fileId, fileName, mimeType, size}
curl "$STUDIO_API_URL/v1/files/<fileId>" -H "$AUTH" -o shot.webm
```

工作流纪律(与 SKILL 一致):先 `health`/`schema`/`scene.getSnapshot` 再动手; 写后
重读验证;长任务轮询到终态再下载;重试写命令复用原 `requestId`;按 `error.code` 与
`retryable` 决定是否重试。

## 12. 随仓库的 Agent SKILL(推荐给 Claude Code 类 Agent)

上面的 curl 序列是用来讲协议的;实际驱动场景时,Agent 不必自己拼 HTTP——仓库自带
一个开箱即用的 SKILL:`.claude/skills/studio-agent/`。宿主只需把两个环境变量
交给 Agent 运行环境:

- `STUDIO_API_URL`:桥接 HTTP 地址(如 `http://127.0.0.1:43110`);
- `STUDIO_TOKEN`:Bearer 凭据。CLI 只从环境变量读取,绝不打印——不要把真实
  token 写进脚本、日志或提交记录。

SKILL 内的客户端 `scripts/scene-api.mjs` 零依赖、只需 Node >= 18(内置 `fetch`/
`stream`),子命令:`health` / `schema` / `call` / `upload` / `job` / `wait` /
`cancel` / `download`(`--help` 看用法)。从仓库根调用:

```bash
export STUDIO_API_URL=http://127.0.0.1:43110
export STUDIO_TOKEN='<由部署方提供>'
node .claude/skills/studio-agent/scripts/scene-api.mjs health
node .claude/skills/studio-agent/scripts/scene-api.mjs schema
```

**运行时 schema 是命令的事实源**:`scene-api.mjs schema` 返回当前部署实际注册的命
令清单、参数 schema 与错误码;`.claude/skills/studio-agent/references/`
下的 `commands.md` 由它生成(`scripts/schema-to-markdown.mjs`),供离线阅读,以运行
时输出为准。工作流配方与错误恢复规则见同目录的 `workflows.md` 与 `errors.md`;
SKILL 的端到端验收(真实浏览器 + 真实桥接,全程经该 CLI 驱动)是
`examples/playground/src/agent-skill.e2e.ts`(`pnpm --filter dreambird-playground
test:e2e --grep "agent skill"`)。

## 13. 编辑动画条、角色路径、Fullbody IK 和漫画视口

这些命令经 `POST /v1/commands` 执行。请求使用 `{requestId, name, args}`，完整参数由 `GET /v1/schema` 返回。

| 工作流 | HTTP 命令和参数 |
| --- | --- |
| 动画条 | 用 `animationStrips.createTrack` 创建 `bone` 或 `object` 轨道。将结果中的 `trackId` 传给 `animationStrips.insert`，并提供动画 `assetId` 或对象 `objectChannels`。用 `animationStrips.list` 核对，或用 `updateTiming`、`moveToTrack`、`remove` 和 `removeTrack` 继续编辑。 |
| 骨骼混合 | 骨骼片段可跨轨重叠，后面的轨道叠在上方；同轨重叠会被拒绝。轨道支持 influence、mute、solo 和 replace/additive 混合，片段支持 influence、blendInMs 和 blendOutMs。influence 为 0–1；additive 相对于 sourceInMs。交叉淡化可在另一轨道重叠片段并设置淡入。对象轨道不支持这些设置。 |
| 根运动 | 插入骨骼片段时可传 `rootMotion`，默认 `{"mode":"auto"}`。用 `animationStrips.setRootMotion` 传入 `objectId`、`stripId` 和完整的 `rootMotion` 配置。用 `animationStrips.list` 传入 `objectId` 和 `includeRootMotionInfo: true` 查询片段的配置与已完成的分析。对象变换片段不支持根运动。 |
| 角色沿路径移动 | 用 `characterPaths.bind` 传入 `objectId`、`pathId` 和可选的 `orient`、`influence`、`tilt`。用 `characterPathClips.list` 取得片段 ID，调用 `characterPathClips.update` 编辑 `progressCurve`，局部时间从 0 到 1，进度值为 0–100。多片段使用 `insert` 和 `remove`。用 `characterPaths.get` 回读，用 `characterPaths.unbind` 解除绑定。 |
| Fullbody IK 编辑 | 用 `poses.session.start` 传入模型 `objectId`，再用 `poses.session.listIkPoints` 发现控制点 ID。用 `poses.session.setIkTarget` 提交 `pointId` 及世界空间 `position` 和/或 `quaternion`，最后调用 `commit` 保存或 `cancel` 放弃。 |
| 漫画视口 | `view.setRendering` 可局部更新 `mode`、`castShadow`、`shadingPreset`、`characterNamesVisible`。`view.getRendering` 返回完整状态。 |
| 静帧导出 | `exports.captureStill` 接受可选的 `cameraId`、`timeMs`、尺寸和渲染参数。收到任务 ID 后轮询 `GET /v1/jobs/:id`，成功后用 `GET /v1/files/:id` 下载 PNG。 |

动画条和角色路径绑定修改可用 `expectedRevision` 防止覆盖并发编辑。IK 预览和漫画视口设置是会话状态，Agent 可在写入后直接回读。参数语义和 JS 示例见 [Agent JS API 指南](studio-agent-js-api.md#14-动画条)。

在 Workbench 中，选中角色后从动作库选择素材，会在播放头吸附到时间轴网格的位置插入片段。轨道上的「添加片段」对话框允许指定起点和时长。`animations.apply` 用于旧场景的对象级动作，也支持 `rootMotion`。`animations.clear` 会一并清除该配置。

静帧与视频导出会预检动作和路径依赖。资源缺失会导致任务失败。可降级的问题会随成功任务的 `result.warnings` 返回，条目与 `animationStrips.inspectRootMotion` 的诊断结构相同，通过 `objectId`、`stripId` 和 `code` 定位。未产生警告时省略该字段。场景地面的未命中提示只反映当前预览已实际探测的落脚点，任意时刻的只读查询不会驱动渲染或重新探测。

选取动作时，用 `assets.list` 传入 `{"kind":"animation"}` 或用 `assets.get` 查询单个条目。可选的 `motionSummary` 仅描述源动作。查询不会触发下载。筛选带水平位移的动作时，同时检查 `status === "ready"` 和 `horizontal === true`。缺少摘要或单位未知时，保留未知状态。

使用 `animationStrips.inspectRootMotion` 只读查询骨骼片段。将示例 ID 换为实际值。`timeMs` 是场景毫秒数，必须为非负有限值。片段外的查询返回 `active: false`，不会移动播放头。已删除或属于对象轨道的片段返回 `INVALID_ARGUMENT`。

```json
{
  "requestId": "87d74bb5-f28c-42a8-a496-76169c4347e6",
  "name": "animationStrips.inspectRootMotion",
  "args": {"objectId": "model:Actor", "stripId": "walk", "timeMs": 1000}
}
```

读取 `result.settings` 获取配置。若 `status` 为 `loading`，稍后以新的 `requestId` 重查。检查 `controls` 的各轴来源、实际 `synchronization`、`diagnostics[].code` 和建议操作 `action`。字段及限制见 [按场景时间检查根运动](studio-agent-js-api.md#按场景时间检查根运动)。

下面的请求让骨骼片段按路径距离匹配步伐，并在脚接触场景表面时锁定水平位置。调用前把需要保留的字段从 `settings` 合并到 `rootMotion` 中，传入当前 `expectedRevision`。成功后以新的 `requestId` 查询同一时刻，核对设置和实际效果。

```json
{
  "requestId": "87d74bb5-f28c-42a8-a496-76169c4347e7",
  "name": "animationStrips.setRootMotion",
  "args": {
    "objectId": "model:Actor",
    "stripId": "walk",
    "rootMotion": {
      "mode": "auto",
      "synchronization": "distance",
      "footPlacement": {"mode": "lock", "surface": "scene", "strength": 0.8}
    }
  }
}
```


`footPlacement` 默认关闭。`ground` 调整着地时的高度和朝向，`lock` 还会锁定水平位置。根运动为 `original` 时，启用贴地或锁脚会返回 `INVALID_ARGUMENT`。移动平台上使用 `{"mode":"lock","surface":"scene","lockSpace":"surface"}`。省略 `lockSpace` 时沿用世界坐标锁定。使用 `animationStrips.list` 并传入 `includeRootMotionInfo: true`，可在分析完成后读取 `rootMotionInfo.footPlacement` 中的 `leftContacts` 和 `rightContacts`。数值范围和默认值见 [足部贴地与锁定](studio-agent-js-api.md#足部贴地与锁定)。

### 动作分层与关键帧编辑

骨骼混合使用 `animationStrips.setTrackBlend` 和 `animationStrips.setStripBlend` 提交部分字段，再用 `animationStrips.list` 核对。动作关键帧可用 `actions.duplicateKeyframe` 复制到未占用的时间，用 `actions.setInterpolation` 设置出段插值 `linear`、`hold` 或 `bezier`；贝塞尔 handles 为 `[x1,y1,x2,y2]`，x 使用归一化坐标。

姿势会话使用 `poses.session.getSettings` / `setSettings` 查看或设置模式（`local`、`fullbody`、`fk`）和 `limits`。用 `listFkJoints` 查找关节，再通过 `setFkRotation` 提交局部绝对四元数；该操作会归一化旋转并切换到 FK，设置 IK 目标时默认使用 fullbody，也可指定 mode 为 local。`maxAngle` 是相对静止姿势的角度（度）。`poses.session.mirror` 的方向为 `swap`、`leftToRight` 或 `rightToLeft`。完成后提交或取消会话。

骨骼片段插入时的 `stripBlend` 和 `animationStrips.setStripBlend` 支持 `mask` 与 `autoCrossfade`。`mask` 可为 `full`、`upper_body`、`lower_body`、`head`、`left_arm`、`right_arm`、`arms`、`left_hand`、`right_hand`、`left_leg`、`right_leg`，或 `{"weights":{"boneName":0.7}}`。自定义权重使用精确骨骼名，未指定的骨骼权重为零；`autoCrossfade: true` 启用自动交叉淡化。

批量关键帧操作使用 `actions.moveKeyframes`、`duplicateKeyframes`、`scaleKeyframes`、`copyKeyframes`、`deleteKeyframes`，以 `keys: [{channel: {kind: "position"}, timeMs: 50}]` 指定帧。移动和复制到新位置使用 `deltaMs`，缩放使用 `factor` 和 `pivotMs`，拷贝使用 `toTimeMs`（以最早选中帧为锚点）。`snapToFrame` 默认关闭。`actions.setKeyComponent` 修改分量值，`actions.setComponentCurve` 设置 `linear`、`hold`、`bezier` 或 `null` 重置。贝塞尔 handles 的 x 为归一化坐标，y 为相对端点值的偏移。`actions.get` 返回 `componentCurves`。

`animationStrips.moveToTrack` 可传入 `startMs`，在一次事务内同时换轨并调整片段起始时间。

## 14. 路径与时间轴视图

通过 `GET /v1/schema` 确认命令可用。以下命令均通过 `POST /v1/commands` 调用。按上文的请求格式传入 `name` 和 `args`，写入时使用唯一的 `requestId`，需要并发保护时在项目修改命令中传入最新的 `expectedRevision`。

| 操作 | 命令与参数 |
| --- | --- |
| 新建路径 | `paths.create` 的 `args` 为 `{}` 时创建空路径，也可传世界原点 `at`、局部坐标数组 `points` 与 `closed`。预设继续使用 `paths.createPreset`。 |
| 编辑曲线 | `paths.get` 返回按曲线顺序排列的控制点及有效进度。`paths.addPoint` 追加控制点，`paths.insertPoint` 细分指定点之后的路径段。`paths.updatePoint` 可更新 `position`、`handleType`、`handles`、`tilt`。`paths.setClosed` 切换闭合状态。 |
| 绑定时间 | `paths.setPointTiming` 设置进度 `u`，传 `null` 恢复自动进度。读取 `paths.get` 返回的 `u`，再用 `keyframes.set` 将该值写入路径的 `["progress"]`，`at` 为时间轴秒数。 |
| 相机跟随 | `cameras.bindPath` 接受 `objectId`、`pathId`、`progressMode`、`progress`、`offset`、`influence`、`orient`、`tilt` 和 `roll`。`cameras.getPath` 回读绑定与生效机位。相机独立进度为 0 到 1，角色进度为 0 到 100。 |
| 时间轴视图 | `sequence.getView` 查询状态，`sequence.setView` 切换模式、标记、时间码和选中对象筛选。标准时间轴展开时，`sequence.frameView` 可传 `target` 为 `all`、`scene` 或 `playhead`。 |

具体示例见 [Agent JS API 指南](studio-agent-js-api.md#18-自定义路径与相机跟随)和 [Agent 操作流程](../../.claude/skills/studio-agent/references/workflows.md#3a-follow-path-and-point-timing)。

## 原生可编辑建模

使用 `modeling.capabilities` 查看后端、算子、额度和只读原因；用 `modeling.create` 创建基体，`modeling.inspect` 读取参数、分页语义面、诊断、统计和 `inputHash`。向 `POST /v1/commands` 发送以下 JSON 创建基体。

```json
{"requestId":"wall-create-1","name":"modeling.create","args":{"name":"Wall","base":{"id":"box","kind":"box","size":[4,3,0.25],"anchor":"bottomCenter"}}}
```

取得创建回执中的 `objectId`、`revision` 和 `inputHash` 后，用新的 requestId 发送：

```json
{"requestId":"wall-edit-1","name":"modeling.apply","args":{"objectId":"<objectId>","expectedRevision":1,"expectedInputHash":"<inputHash>","ops":[{"op":"append","modifier":{"id":"opening01","kind":"rectOpening","enabled":true,"face":{"owner":"box","role":"front","cardinality":"one"},"centerX":0,"bottom":0,"width":1,"height":2.25}}]}}
```

将示例 revision 替换为实际回执。`apply` 原子执行有序操作；支持 `append`、`setParam`、`setEnabled`、`move`、`remove`、`reselect`。冲突后重新 inspect 并根据最新 revision 和 hash 决定下一步。`modeling.bakeAsset` 接受 `{objectId, frame, name}`，返回 202 任务快照；通过 `GET /v1/jobs/:id` 等待结果中的 `assetId`。烘焙不改变原模型。写请求超时重试必须复用原 requestId，具体字段及支持的算子以 `/v1/schema` 和 capabilities 为准。

使用 `POST /v1/modeling/import` 可将 OBJ、GLB 或 STL 文件的原始字节直接发给桥接。请求使用 Bearer 鉴权和 `Content-Type: application/octet-stream`。请求体上限为 4 MiB，宿主配置的上传或命令上限较低时取较低值。超限返回 `413 PAYLOAD_TOO_LARGE`。

查询参数 `requestId`、`objectId`、`expectedRevision`、`expectedInputHash`、`modifierId`、`format` 各传一次。对象 ID、修订号和输入哈希取自最近一次建模回执，`modifierId` 设为对象内未使用的修改器 ID，`format` 取 `obj`、`glb` 或 `stl`。导入追加一个包含文件资产的修改器，沿用 `modeling.apply` 的回执、版本检查和请求去重规则。已有调用可继续通过 `/v1/commands` 提交含 Base64 资产的 JSON。

```bash
curl -X POST "$STUDIO_API_URL/v1/modeling/import" \
  -H "$AUTH" -H 'Content-Type: application/octet-stream' \
  --url-query 'requestId=wall-import-1' \
  --url-query "objectId=$OBJECT_ID" \
  --url-query "expectedRevision=$REVISION" \
  --url-query "expectedInputHash=$INPUT_HASH" \
  --url-query 'modifierId=import01' \
  --url-query 'format=obj' \
  --data-binary @wall.obj
```

## 视口、工作平面和动画曲线

先用 `GET /v1/schema` 检查当前宿主的命令。以下是发往 `POST /v1/commands` 的独立请求示例，每次新调用请生成独立的 requestId。仅在重试同一写入时复用它。

```json
{"requestId":"workspace-1","name":"view.getWorkspace","args":{}}
```

`canPick` 为真时可以用 `selection.pick` 或 `selection.box` 查询命中对象。坐标从画布左上角起算，宽高归一化为 1。查询不改变选择。核对命中结果后，将所需的 `objectIds` 传给 `selection.selectObjects`，可替换、追加或减选。吸附、轴向、游标和比例编辑通过 `view.setWorkspace` 更新，仅影响当前会话。

```json
{"requestId":"pick-1","name":"selection.pick","args":{"x":0.5,"y":0.5}}
```

按 `modeling.capabilities` 的 `primitives` 创建可编辑基本体。法线需要配合位置使用。

```json
{"requestId":"cylinder-1","name":"modeling.create","args":{"base":{"kind":"primitive","primitive":"cyl","size":1,"height":2,"segments":24},"position":{"x":0,"y":1,"z":0},"normal":{"x":1,"y":0,"z":0}}}
```

用 `keyframes.inspect` 查询当前帧和曲线，按实际相邻帧时间调用 `keyframes.setCurve`。使用 `animationStrips.packTransform` 将模型变换帧打包，使用 `animationStrips.unpackTransform` 恢复。默认禁止有损重采样。项目写入可带 `expectedRevision`。参见[完整 Skill 示例](../../.claude/skills/studio-agent/references/studio-2.md)和 [JS 调用示例](studio-agent-js-api.md#属性关键帧与物体动画块)。

### 可编辑网格

在 `GET /v1/schema` 检查 `modeling.inspect` 的 `topology` 和 `modeling.apply` 的 `expectedGeneration`。用不同的请求 ID 依次向 `POST /v1/commands` 发送以下请求。第二步使用第一步返回的对象 ID。

```json
{"requestId":"mesh-1","name":"modeling.create","args":{"base":{"kind":"mesh"}}}
```

```json
{"requestId":"mesh-2","name":"modeling.inspect","args":{"objectId":"<objectId>","topology":true}}
```

下面示例中的版本号、哈希和代次要替换为第二步返回的 `result.revision`、`result.inputHash` 和 `result.topology.mesh.generation`。

```json
{"requestId":"mesh-3","name":"modeling.apply","args":{"objectId":"<objectId>","expectedRevision":7,"expectedInputHash":"<inputHash>","expectedGeneration":0,"ops":[{"op":"createVertex","position":[0,0,0]},{"op":"createVertex","position":[2,0,0]}]}}
```

每次 `apply` 一次性提交整个批次。传输失败时用相同的请求 ID 和参数重试。HTTP 409 表示版本、输入或代次已改变，重新检查后用新的请求 ID 提交。重新调用 `inspect` 获取持久 ID 和拓扑诊断，再按 [JS API 操作表](studio-agent-js-api.md#可编辑网格) 连边、构面或挤出。[几何 Pipe](scene-pipe.zh-CN.md#用命名顶点制作薄板) 脚本由 `modeling.create` 的 `recipe` 或 Scene Pipe 的 `solid(...)` 执行。

`modeling.apply` 也支持 `transform` 的 `proportional: {radius, falloff, connected}`（半径 0.001–10000；默认 `smooth`、`false`），以及 `slide`（`selection` 仅选顶点或边，`factor` 严格介于 -1 和 1 且不为零，符号决定方向）。连续点链先批量建点，重新 inspect 后用持久 ID 逐对 `connect`。

连续点链也可单独提交 `{"op":"polyline","points":[[0,0,0],[1,0,0],[1,1,0]],"closed":true}`。每次 2–32 个点，闭合至少 3 个；返回 `selection.vertices`，供后续构面。相邻重合点之间不建边。

## A7～A12 动画命令

通过 `GET /v1/schema` 查阅 `motion.*` 的参数，通过 `POST /v1/commands` 调用。查询 `motion.status`、`motion.contacts` 和 `motion.trajectory` 会返回 `{revision, data}`。工程写入需沿用最新的 `expectedRevision`，若发生冲突请重新读取。会话开关 `motion.autoKey` 和 `motion.pathDisplay` 不写入工程。

例如，先在 `motion.trajectory` 的 `data.keys` 核对目标时刻已插帧的轴，再用 `motion.movePoint` 的 `position` 指定秒数、`value` 指定要修改的局部坐标分量。拖动期间 `context.inspect` 返回 `busy: true` 和 `animation.path.move`。等待用户完成手势后再写入。

[姿势、接触、衔接与烘焙示例](../../.claude/skills/studio-agent/references/workflows.md#motion-editing)包含全部命令和 Pipe 映射。[弧形行走样例](../../examples/pipe/contact-walk.pipe)需要 Playground 内置人物和动作资源。
