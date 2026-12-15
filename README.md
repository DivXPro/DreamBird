<p align="center">
  <img src="examples/playground/public/playground.svg" width="80" alt="" />
</p>

<h1 align="center">DreamBird</h1>

<p align="center">在浏览器里搭建三维场景、制作动画、设计镜头。</p>

<p align="center">
  <a href="#运行-playground">快速开始</a> ·
  <a href="docs/guides/workbench-embedding.md">嵌入 Workbench</a> ·
  <a href="docs/guides/studio-agent-js-api.md">Agent API</a> ·
  <a href="MIGRATION.md">迁移指南</a> ·
  <a href="LICENSE">Apache-2.0</a>
</p>

![DreamBird Workbench 中的 Courier 01 双翼飞机、场景树和六秒时间轴](docs/images/dreambird-playground.png)

**DreamBird Workbench** 把建模、角色姿势、关键帧和摄像机放在同一个工作区。你可以在视口里修改几何体，在时间轴上调节运动，再从镜头视角输出静帧或视频。应用也可以单独使用 Core 播放动画，或通过 Agent API 操作同一份场景。

## 运行 Playground

从源码运行 DreamBird 2.0 需要 Node.js 22 或 24 和仓库指定的 pnpm 10.34.7。首次启动请在仓库根目录运行以下命令。

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm playground
```

用支持 WebGL 2 的浏览器打开 [localhost:8082](http://localhost:8082)。默认场景在本机运行，无需登录或启动 Agent 服务。仓库已包含建模用的 WASM 文件。

### 试拍 Courier 01

1. **编辑飞机**　从左侧场景树选择 `Body`，把宽度从 3.22 m 改为 3.5 m，观察机身变化。机翼、起落架和云朵也可以单独选择。
2. **播放动画**　点击时间轴上的播放键。六秒内，`Propeller` 旋转十二圈，`Key Light` 横移。拖动播放头，比较阴影的位置。
3. **调整运镜**　选择 `Shot Camera` 查看取景。相机沿 `Dolly Arc` 移动，始终看向 `Focus`。调整路径或目标，再次播放检查构图。
4. **保存副本**　打开顶部文件夹菜单，选择「下载项目」或按 Ctrl / ⌘ + S。项目 JSON 保存几何文档和动画轨道，本地导入的素材需另行保留。

**已经用过旧 Playground？** 同一浏览器和站点会优先恢复本地存档。想试用新场景，先下载当前项目，再选择「项目 → 恢复示例场景」。旧的 `.theatre.json` 也能通过「打开本地场景」导入。[更多操作与同步配置](docs/guides/playground.md)

## 在 React 中使用

请使用版本一致的 `@dreamerbird/core` 和 `@dreamerbird/workbench`，参见[安装指南](docs/guides/workbench-embedding.md#1-安装)。宿主需要 React 和 React DOM 19、React Three Fiber 9、Three.js 0.185 或更高版本。下例为全屏编辑器启用原生建模。

```tsx
import {useWorkbench, WorkbenchViewport} from '@dreamerbird/workbench'

export function Editor() {
  const {ready, error, sceneProps} = useWorkbench({
    project: 'Flight',
    modeling: {enabled: true},
    ui: {locale: 'zh-CN', projectName: 'Flight'},
  })
  if (error) return <p role="alert">{error.message}</p>
  if (!ready) return <p>正在加载场景…</p>
  return <WorkbenchViewport {...sceneProps} />
}
```

一个页面使用一个 Workbench 实例。桌面宿主可用 `mountWorkbench` 管理场景生命周期。只需时间轴时，从 `@dreamerbird/workbench/animation` 调用 `startWorkbench()`。[完整接入示例](examples/playground/src/main.tsx)

## 代码与文档

| 模块 | 用途 | 指南 |
| --- | --- | --- |
| [Workbench](packages/workbench) | 三维视口、时间轴、角色与运镜 | [宿主集成](docs/guides/workbench-embedding.md) · [导出](packages/workbench/SCENE.md) |
| [Core](packages/core) | 工程状态、关键帧求值与播放 | [公开 API](packages/core/etc/core.api.md) |
| [Modeling](packages/modeling) | Rust 几何计算、WebAssembly 和 Worker | [内核与测试](packages/modeling/README.md) |
| [Workbench Bridge](packages/workbench-bridge) | 外部 Agent 通过 HTTP 访问已打开的场景 | [HTTP 接口](docs/guides/studio-agent-http.md) · [Skill](.claude/skills/studio-agent/SKILL.md) |
| [Playground](examples/playground) | 完整的浏览器宿主与本地项目存储 | [示例场景源码](examples/playground/src/playgroundScene.ts) |

## 开发检查

```sh
pnpm typecheck
pnpm --filter dreambird-playground build
pnpm --filter dreambird-playground exec playwright install chromium
pnpm test:e2e --project=chromium playground.e2e.ts
```

## 许可与来源

DreamBird 源自 [Theatre.js](https://github.com/theatre-js/theatre)。项目代码采用 [Apache License 2.0](LICENSE)。第三方库、模型、动作与姿势素材保留各自的许可和署名，详见 [Workbench 第三方说明](packages/workbench/NOTICE.scene.md)。
