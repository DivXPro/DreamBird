# DreamBird Workbench Agent 命令参考

> 由 schema-to-markdown.mjs 生成,请勿手改。API version: `1`。

本文件由运行时 schema(`GET /v1/schema`)生成:同一 schema 重复生成字节一致(无时间戳)。重新生成:

```bash
node .claude/skills/studio-agent/scripts/scene-api.mjs schema \
  | node .claude/skills/studio-agent/scripts/schema-to-markdown.mjs \
  > .claude/skills/studio-agent/references/commands.md
```

---
## `actions.copyKeyframes`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"keys":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"object","properties":{"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["channel","timeMs"],"additionalProperties":false}},"snapToFrame":{"type":"boolean","description":"按项目帧率吸附，默认为 false"},"toTimeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["objectId","stripId","keys","toTimeMs"],"additionalProperties":false,"description":"复制并粘贴到同一动作，最早的所选关键帧对齐 toTimeMs"}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.deleteKeyframe`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["objectId","stripId","channel","timeMs"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.deleteKeyframes`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"keys":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"object","properties":{"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["channel","timeMs"],"additionalProperties":false}},"snapToFrame":{"type":"boolean","description":"按项目帧率吸附，默认为 false"}},"required":["objectId","stripId","keys"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.duplicateKeyframe`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"},"toTimeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["objectId","stripId","channel","timeMs","toTimeMs"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.duplicateKeyframes`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"keys":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"object","properties":{"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["channel","timeMs"],"additionalProperties":false}},"snapToFrame":{"type":"boolean","description":"按项目帧率吸附，默认为 false"},"deltaMs":{"type":"number"}},"required":["objectId","stripId","keys","deltaMs"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.get`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["objectId","stripId"],"additionalProperties":false,"not":{"required":["timeMs"],"not":{"required":["channel"]}}}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"durationMs":{"type":"number"},"sourceInMs":{"type":"number"},"sourceOutMs":{"type":"number"},"referenceCount":{"type":"integer"},"canApplyToAll":{"type":"boolean"},"availableChannels":{"type":"array","items":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]}},"channels":{"type":"array","description":"省略 channel 时仅列出已编辑通道，指定骨骼时包含源关键帧","items":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","scale"]},"keys":{"type":"array","items":{"type":"object","properties":{"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"},"value":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"interpolation":{"enum":["linear","hold","bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"贝塞尔控制点 [x1,y1,x2,y2]，x1 和 x2 在 0 至 1 之间，y1 和 y2 为有限数值"},"componentCurves":{"type":"object","properties":{"position.x":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"position.y":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"position.z":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.x":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.y":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.z":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.w":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"scale.x":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"scale.y":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"scale.z":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]}},"required":[],"additionalProperties":false}},"required":["timeMs","value"],"additionalProperties":false}}},"required":["kind","keys"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["quaternion"]},"keys":{"type":"array","items":{"type":"object","properties":{"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"},"value":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"],"additionalProperties":false},"interpolation":{"enum":["linear","hold","bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"贝塞尔控制点 [x1,y1,x2,y2]，x1 和 x2 在 0 至 1 之间，y1 和 y2 为有限数值"},"componentCurves":{"type":"object","properties":{"position.x":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"position.y":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"position.z":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.x":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.y":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.z":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.w":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"scale.x":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"scale.y":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"scale.z":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]}},"required":[],"additionalProperties":false}},"required":["timeMs","value"],"additionalProperties":false}}},"required":["kind","keys"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1},"keys":{"type":"array","items":{"type":"object","properties":{"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"},"value":{"type":"object","properties":{"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"quaternion":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"],"additionalProperties":false},"scale":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false}},"required":["position","quaternion","scale"],"additionalProperties":false},"interpolation":{"enum":["linear","hold","bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"贝塞尔控制点 [x1,y1,x2,y2]，x1 和 x2 在 0 至 1 之间，y1 和 y2 为有限数值"},"componentCurves":{"type":"object","properties":{"position.x":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"position.y":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"position.z":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.x":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.y":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.z":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"quaternion.w":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"scale.x":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"scale.y":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},"scale.z":{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]}},"required":[],"additionalProperties":false}},"required":["timeMs","value"],"additionalProperties":false}}},"required":["kind","boneName","keys"],"additionalProperties":false}]}},"sample":{"oneOf":[{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"],"additionalProperties":false},{"type":"object","properties":{"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"quaternion":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"],"additionalProperties":false},"scale":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false}},"required":["position","quaternion","scale"],"additionalProperties":false}]}},"required":["stripId","actionId","durationMs","sourceInMs","sourceOutMs","referenceCount","canApplyToAll","availableChannels","channels"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `actions.moveKeyframe`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"},"toTimeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["objectId","stripId","channel","timeMs","toTimeMs"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.moveKeyframes`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"keys":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"object","properties":{"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["channel","timeMs"],"additionalProperties":false}},"snapToFrame":{"type":"boolean","description":"按项目帧率吸附，默认为 false"},"deltaMs":{"type":"number"}},"required":["objectId","stripId","keys","deltaMs"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.scaleKeyframes`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"keys":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"object","properties":{"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["channel","timeMs"],"additionalProperties":false}},"snapToFrame":{"type":"boolean","description":"按项目帧率吸附，默认为 false"},"factor":{"type":"number","exclusiveMinimum":0},"pivotMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["objectId","stripId","keys","factor","pivotMs"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.setComponentCurve`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"},"component":{"enum":["position.x","position.y","position.z","quaternion.x","quaternion.y","quaternion.z","quaternion.w","scale.x","scale.y","scale.z"]},"curve":{"oneOf":[{"oneOf":[{"type":"object","properties":{"interpolation":{"enum":["hold","linear"]}},"required":["interpolation"],"additionalProperties":false},{"type":"object","properties":{"interpolation":{"enum":["bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"分量曲线 [x1,dy1,x2,dy2]，x 在 0 至 1 之间，dy 分别相对起点和终点的值"}},"required":["interpolation","handles"],"additionalProperties":false}]},{"type":"null"}],"description":"设置到下一个关键帧的分量曲线，null 恢复通道插值"}},"required":["objectId","stripId","channel","timeMs","component","curve"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.setInterpolation`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"},"interpolation":{"enum":["linear","hold","bezier"]},"handles":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4,"description":"贝塞尔控制点 [x1,y1,x2,y2]，x1 和 x2 在 0 至 1 之间，y1 和 y2 为有限数值"}},"required":["objectId","stripId","channel","timeMs","interpolation"],"additionalProperties":false,"anyOf":[{"not":{"required":["handles"]}},{"properties":{"interpolation":{"enum":["bezier"]}}}]}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.setKeyComponent`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"channel":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["position","quaternion","scale"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false}]},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"},"component":{"enum":["position.x","position.y","position.z","quaternion.x","quaternion.y","quaternion.z","quaternion.w","scale.x","scale.y","scale.z"]},"value":{"type":"number"},"toTimeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"}},"required":["objectId","stripId","channel","timeMs","component","value"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`, `KEYFRAME_NOT_FOUND`

## `actions.setKeyframe`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"scope":{"enum":["strip","all"],"description":"默认 strip，仅编辑当前片段。all 更新引用同一动作的全部片段"},"expectedRevision":{"type":"number"},"channel":{"type":"object"},"timeMs":{"type":"number","minimum":0,"description":"源动作局部时间（毫秒），上限为 durationMs，所有循环共用"},"value":{"type":"object"}},"required":["objectId","stripId","channel","timeMs","value"],"additionalProperties":false,"oneOf":[{"properties":{"channel":{"type":"object","properties":{"kind":{"enum":["position","scale"]}},"required":["kind"],"additionalProperties":false},"value":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false}}},{"properties":{"channel":{"type":"object","properties":{"kind":{"enum":["quaternion"]}},"required":["kind"],"additionalProperties":false},"value":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"],"additionalProperties":false}}},{"properties":{"channel":{"type":"object","properties":{"kind":{"enum":["bone"]},"boneName":{"type":"string","minLength":1}},"required":["kind","boneName"],"additionalProperties":false},"value":{"type":"object","properties":{"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"quaternion":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"],"additionalProperties":false},"scale":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false}},"required":["position","quaternion","scale"],"additionalProperties":false}}}]}
```

### Output

```json
{"type":"object","properties":{"stripId":{"type":"string","minLength":1},"actionId":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]},"revision":{"type":"number"}},"required":["stripId","actionId","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `REVISION_CONFLICT`

## `anchors.clearParent`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,anchor:<key>"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `anchors.create`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `mounted`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"创建位置(世界坐标);缺省 = 导演视角前方 5 单位"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,anchor:<key>"},"revision":{"type":"number"}},"required":["objectId","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `INTERNAL_ERROR`, `INVALID_STATE`

## `anchors.setParent`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,anchor:<key>"},"parent":{"type":"string","description":"父级目标:anchor:<key> | model:<key> | camera:<key> | bone:<placementKey>#<part>"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","parent"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `animationStrips.createTrack`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"kind":{"type":"string","enum":["bone","object"]}},"required":["objectId","kind"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"},"trackId":{"type":"string"}},"required":["revision","trackId"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.insert`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"trackId":{"type":"string","description":"省略时复用同类空闲轨道，无可用轨道时自动创建"},"assetId":{"type":"string"},"objectChannels":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","enum":["position","quaternion","scale"]}},"rootMotion":{"type":"object","description":"骨骼动画根运动。新动画默认 auto，无设置的旧动画保留原始运动。","required":["mode"],"additionalProperties":false,"properties":{"mode":{"type":"string","enum":["auto","inPlace","apply","original"]},"rootBone":{"type":"string","minLength":1,"maxLength":512,"pattern":"\\S"},"horizontal":{"type":"string","enum":["auto","linear","smooth","lock","preserve"]},"vertical":{"type":"string","enum":["preserve","extract","lock"]},"rotation":{"type":"string","enum":["auto","extract","preserve"]},"synchronization":{"type":"string","enum":["manual","speed","distance"]},"footPlacement":{"type":"object","description":"默认关闭。ground 调整接触时的脚底高度和朝向，lock 还会锁定水平位置。original 模式仅支持 off。","required":["mode"],"additionalProperties":false,"properties":{"mode":{"type":"string","enum":["off","ground","lock"]},"surface":{"type":"string","enum":["plane","scene"],"description":"默认 plane，也可使用场景表面 scene"},"lockSpace":{"type":"string","enum":["world","surface"],"description":"场景锁脚时生效。world 固定在世界坐标（默认），surface 跟随落脚时命中的移动平台。"},"groundHeight":{"type":"number","minimum":-10000,"maximum":10000,"description":"地面高度，单位米，默认 0"},"strength":{"type":"number","minimum":0,"maximum":1,"description":"贴地强度，默认 1"},"maxPelvisOffset":{"type":"number","minimum":0,"maximum":1,"description":"骨盆最大偏移，单位米，默认 0.15"},"blendMs":{"type":"number","minimum":0,"maximum":500,"description":"接触过渡时长，单位毫秒，默认 60"}}}},"not":{"required":["mode","footPlacement"],"properties":{"mode":{"enum":["original"]},"footPlacement":{"properties":{"mode":{"enum":["ground","lock"]}}}}}},"trackBlend":{"type":"object","properties":{"influence":{"type":"number","minimum":0,"maximum":1},"mute":{"type":"boolean"},"solo":{"type":"boolean"},"blend":{"enum":["replace","additive"]}},"additionalProperties":false,"description":"在新的骨骼轨道上插入，与 trackId 互斥"},"stripBlend":{"type":"object","properties":{"mask":{"description":"骨骼区域或按模型骨骼名指定的权重，未指定的骨骼权重为 0。使用 full 清除遮罩。","oneOf":[{"type":"string","enum":["full","upper_body","lower_body","head","left_arm","right_arm","arms","left_hand","right_hand","left_leg","right_leg"]},{"type":"object","required":["weights"],"additionalProperties":false,"properties":{"weights":{"type":"object","minProperties":1,"maxProperties":512,"propertyNames":{"pattern":"\\S","not":{"enum":["__proto__","prototype","constructor"]}},"additionalProperties":{"type":"number","minimum":0,"maximum":1}}}}]},"autoCrossfade":{"type":"boolean","description":"在上层片段与下层错开重叠时自动交叉淡化"},"influence":{"type":"number","minimum":0,"maximum":1},"blendInMs":{"type":"number","minimum":0},"blendOutMs":{"type":"number","minimum":0}},"additionalProperties":false},"playbackCurve":{"type":"array","minItems":4,"maxItems":4,"items":{"type":"number","minimum":0,"maximum":1},"description":"每轮播放的三次贝塞尔控制点 [x1,y1,x2,y2]。省略时保留原曲线，[0,0,1,1] 恢复线性播放。"},"startMs":{"type":"number","description":"场景时间，毫秒"},"sourceInMs":{"type":"number","description":"素材入点（毫秒），默认为 0"},"sourceOutMs":{"type":"number","description":"素材出点（毫秒），骨骼动画默认到素材末尾，物体变换必须指定"},"repeat":{"type":"integer","exclusiveMinimum":0,"description":"插入时默认为 1，修改时省略则保留原值"}},"required":["objectId","startMs"],"additionalProperties":false,"oneOf":[{"required":["assetId"],"not":{"anyOf":[{"required":["objectChannels"]},{"required":["trackId","trackBlend"]}]}},{"required":["objectChannels","sourceOutMs"],"not":{"anyOf":[{"required":["assetId"]},{"required":["rootMotion"]},{"required":["trackBlend"]},{"required":["stripBlend"]}]}}]}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"},"trackId":{"type":"string"},"stripId":{"type":"string"},"startMs":{"type":"number"},"endMs":{"type":"number"}},"required":["revision","trackId","stripId","startMs","endMs"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.inspectRootMotion`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"timeMs":{"type":"number","minimum":0,"description":"场景时间（毫秒），允许在片段范围外查询"}},"required":["objectId","stripId","timeMs"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string"},"stripId":{"type":"string"},"timeMs":{"type":"number"},"active":{"type":"boolean","description":"指定时刻是否在该片段内"},"status":{"type":"string","enum":["ready","loading","unavailable"]},"settings":{"type":"object","description":"已保存的设置，旧片段缺省时返回 original","required":["mode"],"additionalProperties":false,"properties":{"mode":{"type":"string","enum":["auto","inPlace","apply","original"]},"rootBone":{"type":"string","minLength":1,"maxLength":512,"pattern":"\\S"},"horizontal":{"type":"string","enum":["auto","linear","smooth","lock","preserve"]},"vertical":{"type":"string","enum":["preserve","extract","lock"]},"rotation":{"type":"string","enum":["auto","extract","preserve"]},"synchronization":{"type":"string","enum":["manual","speed","distance"]},"footPlacement":{"type":"object","description":"默认关闭。ground 调整接触时的脚底高度和朝向，lock 还会锁定水平位置。original 模式仅支持 off。","required":["mode"],"additionalProperties":false,"properties":{"mode":{"type":"string","enum":["off","ground","lock"]},"surface":{"type":"string","enum":["plane","scene"],"description":"默认 plane，也可使用场景表面 scene"},"lockSpace":{"type":"string","enum":["world","surface"],"description":"场景锁脚时生效。world 固定在世界坐标（默认），surface 跟随落脚时命中的移动平台。"},"groundHeight":{"type":"number","minimum":-10000,"maximum":10000,"description":"地面高度，单位米，默认 0"},"strength":{"type":"number","minimum":0,"maximum":1,"description":"贴地强度，默认 1"},"maxPelvisOffset":{"type":"number","minimum":0,"maximum":1,"description":"骨盆最大偏移，单位米，默认 0.15"},"blendMs":{"type":"number","minimum":0,"maximum":500,"description":"接触过渡时长，单位毫秒，默认 60"}}}},"not":{"required":["mode","footPlacement"],"properties":{"mode":{"enum":["original"]},"footPlacement":{"properties":{"mode":{"enum":["ground","lock"]}}}}}},"boneNames":{"type":"array","items":{"type":"string"}},"hasPath":{"type":"boolean"},"pathInfluence":{"type":"number"},"controls":{"type":"object","description":"各位置轴与朝向的实际控制来源，允许多个来源共同生效","properties":{"x":{"type":"array","items":{"type":"string","enum":["placement","keyframe","object","root","bone","path","locked"]}},"y":{"type":"array","items":{"type":"string","enum":["placement","keyframe","object","root","bone","path","locked"]}},"z":{"type":"array","items":{"type":"string","enum":["placement","keyframe","object","root","bone","path","locked"]}},"yaw":{"type":"array","items":{"type":"string","enum":["placement","keyframe","object","root","bone","path","locked"]}}},"required":["x","y","z","yaw"]},"synchronization":{"type":"string","enum":["manual","speed","distance"],"description":"实际生效的同步方式"},"diagnostics":{"type":"array","items":{"type":"object","properties":{"code":{"type":"string","enum":["LOADING","ASSET_UNAVAILABLE","ROOT_UNRESOLVED","NO_STRIDE","PATH_MISSING","SPEED_MISMATCH","PATH_CONFLICT","LEGS_UNRESOLVED","GROUND_MISSED"]},"severity":{"type":"string","enum":["info","warning","error"]},"objectId":{"type":"string"},"stripId":{"type":"string"},"startMs":{"type":"number"},"endMs":{"type":"number"},"action":{"type":"string","enum":["wait","checkAsset","chooseRoot","useManual","bindPath","matchDistance","useAuto","checkRig","checkGround"]},"params":{"type":"object","properties":{"name":{"type":"string"}},"required":["name"]}},"required":["code","severity","objectId","stripId","startMs","endMs","action","params"]}},"analysis":{"type":"object","required":["boneName","distance","speed","kind"],"properties":{"boneName":{"type":"string"},"distance":{"type":"number"},"speed":{"type":"number"},"kind":{"type":"string"},"footPlacement":{"type":"object","required":["leftContacts","rightContacts"],"properties":{"leftContacts":{"type":"integer","minimum":0},"rightContacts":{"type":"integer","minimum":0}}}}}},"required":["objectId","stripId","timeMs","active","status","settings","boneNames","hasPath","pathInfluence","controls","synchronization","diagnostics"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`

## `animationStrips.list`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"includeRootMotionInfo":{"type":"boolean","description":"附带已完成的骨骼根运动分析"}},"required":["objectId"]}
```

### Output

```json
{"type":"object","required":["tracks"],"properties":{"tracks":{"type":"array","items":{"type":"object","required":["id","strips"],"properties":{"id":{"type":"string"},"kind":{"type":"string","enum":["bone","object"]},"influence":{"type":"number","minimum":0,"maximum":1},"mute":{"type":"boolean"},"solo":{"type":"boolean"},"blend":{"enum":["replace","additive"]},"strips":{"type":"array","items":{"type":"object","required":["id","assetId","startMs","sourceInMs","sourceOutMs"],"properties":{"id":{"type":"string"},"assetId":{"type":"string"},"playbackCurve":{"type":"array","minItems":4,"maxItems":4,"items":{"type":"number","minimum":0,"maximum":1},"description":"每轮播放的三次贝塞尔控制点 [x1,y1,x2,y2]。省略时保留原曲线，[0,0,1,1] 恢复线性播放。"},"startMs":{"type":"number","description":"场景时间，毫秒"},"sourceInMs":{"type":"number","description":"素材入点，毫秒"},"sourceOutMs":{"type":"number","description":"素材出点，毫秒"},"repeat":{"type":"integer","exclusiveMinimum":0,"description":"插入时默认为 1，修改时省略则保留原值"},"mask":{"description":"骨骼区域或按模型骨骼名指定的权重，未指定的骨骼权重为 0。使用 full 清除遮罩。","oneOf":[{"type":"string","enum":["full","upper_body","lower_body","head","left_arm","right_arm","arms","left_hand","right_hand","left_leg","right_leg"]},{"type":"object","required":["weights"],"additionalProperties":false,"properties":{"weights":{"type":"object","minProperties":1,"maxProperties":512,"propertyNames":{"pattern":"\\S","not":{"enum":["__proto__","prototype","constructor"]}},"additionalProperties":{"type":"number","minimum":0,"maximum":1}}}}]},"autoCrossfade":{"type":"boolean","description":"在上层片段与下层错开重叠时自动交叉淡化"},"influence":{"type":"number","minimum":0,"maximum":1},"blendInMs":{"type":"number","minimum":0},"blendOutMs":{"type":"number","minimum":0},"transformKeys":{"type":"array","items":{"type":"object","properties":{"property":{"enum":["position","rotation","scale"]},"axis":{"enum":["x","y","z"]},"keys":{"type":"array","items":{"type":"object"}}}}},"transformOffsetMs":{"type":"number"},"objectChannels":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","enum":["position","quaternion","scale"]}},"sourceDurationMs":{"type":"number"},"actionId":{"type":"string"},"rootMotion":{"type":"object","description":"骨骼动画根运动。新动画默认 auto，无设置的旧动画保留原始运动。","required":["mode"],"additionalProperties":false,"properties":{"mode":{"type":"string","enum":["auto","inPlace","apply","original"]},"rootBone":{"type":"string","minLength":1,"maxLength":512,"pattern":"\\S"},"horizontal":{"type":"string","enum":["auto","linear","smooth","lock","preserve"]},"vertical":{"type":"string","enum":["preserve","extract","lock"]},"rotation":{"type":"string","enum":["auto","extract","preserve"]},"synchronization":{"type":"string","enum":["manual","speed","distance"]},"footPlacement":{"type":"object","description":"默认关闭。ground 调整接触时的脚底高度和朝向，lock 还会锁定水平位置。original 模式仅支持 off。","required":["mode"],"additionalProperties":false,"properties":{"mode":{"type":"string","enum":["off","ground","lock"]},"surface":{"type":"string","enum":["plane","scene"],"description":"默认 plane，也可使用场景表面 scene"},"lockSpace":{"type":"string","enum":["world","surface"],"description":"场景锁脚时生效。world 固定在世界坐标（默认），surface 跟随落脚时命中的移动平台。"},"groundHeight":{"type":"number","minimum":-10000,"maximum":10000,"description":"地面高度，单位米，默认 0"},"strength":{"type":"number","minimum":0,"maximum":1,"description":"贴地强度，默认 1"},"maxPelvisOffset":{"type":"number","minimum":0,"maximum":1,"description":"骨盆最大偏移，单位米，默认 0.15"},"blendMs":{"type":"number","minimum":0,"maximum":500,"description":"接触过渡时长，单位毫秒，默认 60"}}}},"not":{"required":["mode","footPlacement"],"properties":{"mode":{"enum":["original"]},"footPlacement":{"properties":{"mode":{"enum":["ground","lock"]}}}}}},"rootMotionInfo":{"type":"object","required":["boneName","distance","speed","kind"],"properties":{"boneName":{"type":"string"},"distance":{"type":"number"},"speed":{"type":"number"},"kind":{"type":"string"},"footPlacement":{"type":"object","required":["leftContacts","rightContacts"],"properties":{"leftContacts":{"type":"integer","minimum":0},"rightContacts":{"type":"integer","minimum":0}}}}}}}}}}}}}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.moveToTrack`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"stripId":{"type":"string"},"trackId":{"type":"string"},"startMs":{"type":"number","minimum":0}},"required":["objectId","stripId","trackId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.packTransform`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"propPath":{"type":"array","minItems":1,"maxItems":2,"items":{"type":"string"},"description":"省略时打包全部变换帧，或指定 position、rotation、scale 及可选的轴 x/y/z"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"},"trackId":{"type":"string"},"stripId":{"type":"string"},"startMs":{"type":"number"},"endMs":{"type":"number"}},"required":["revision","trackId","stripId","startMs","endMs"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.remove`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"stripId":{"type":"string"}},"required":["objectId","stripId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.removeTrack`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"trackId":{"type":"string"}},"required":["objectId","trackId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.setRootMotion`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"stripId":{"type":"string"},"rootMotion":{"type":"object","description":"骨骼动画根运动。新动画默认 auto，无设置的旧动画保留原始运动。","required":["mode"],"additionalProperties":false,"properties":{"mode":{"type":"string","enum":["auto","inPlace","apply","original"]},"rootBone":{"type":"string","minLength":1,"maxLength":512,"pattern":"\\S"},"horizontal":{"type":"string","enum":["auto","linear","smooth","lock","preserve"]},"vertical":{"type":"string","enum":["preserve","extract","lock"]},"rotation":{"type":"string","enum":["auto","extract","preserve"]},"synchronization":{"type":"string","enum":["manual","speed","distance"]},"footPlacement":{"type":"object","description":"默认关闭。ground 调整接触时的脚底高度和朝向，lock 还会锁定水平位置。original 模式仅支持 off。","required":["mode"],"additionalProperties":false,"properties":{"mode":{"type":"string","enum":["off","ground","lock"]},"surface":{"type":"string","enum":["plane","scene"],"description":"默认 plane，也可使用场景表面 scene"},"lockSpace":{"type":"string","enum":["world","surface"],"description":"场景锁脚时生效。world 固定在世界坐标（默认），surface 跟随落脚时命中的移动平台。"},"groundHeight":{"type":"number","minimum":-10000,"maximum":10000,"description":"地面高度，单位米，默认 0"},"strength":{"type":"number","minimum":0,"maximum":1,"description":"贴地强度，默认 1"},"maxPelvisOffset":{"type":"number","minimum":0,"maximum":1,"description":"骨盆最大偏移，单位米，默认 0.15"},"blendMs":{"type":"number","minimum":0,"maximum":500,"description":"接触过渡时长，单位毫秒，默认 60"}}}},"not":{"required":["mode","footPlacement"],"properties":{"mode":{"enum":["original"]},"footPlacement":{"properties":{"mode":{"enum":["ground","lock"]}}}}}}},"required":["objectId","stripId","rootMotion"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.setStripBlend`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"stripId":{"type":"string"},"mask":{"description":"骨骼区域或按模型骨骼名指定的权重，未指定的骨骼权重为 0。使用 full 清除遮罩。","oneOf":[{"type":"string","enum":["full","upper_body","lower_body","head","left_arm","right_arm","arms","left_hand","right_hand","left_leg","right_leg"]},{"type":"object","required":["weights"],"additionalProperties":false,"properties":{"weights":{"type":"object","minProperties":1,"maxProperties":512,"propertyNames":{"pattern":"\\S","not":{"enum":["__proto__","prototype","constructor"]}},"additionalProperties":{"type":"number","minimum":0,"maximum":1}}}}]},"autoCrossfade":{"type":"boolean","description":"在上层片段与下层错开重叠时自动交叉淡化"},"influence":{"type":"number","minimum":0,"maximum":1},"blendInMs":{"type":"number","minimum":0},"blendOutMs":{"type":"number","minimum":0}},"required":["objectId","stripId"],"additionalProperties":false,"anyOf":[{"required":["mask"]},{"required":["autoCrossfade"]},{"required":["influence"]},{"required":["blendInMs"]},{"required":["blendOutMs"]}]}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.setTrackBlend`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"trackId":{"type":"string"},"influence":{"type":"number","minimum":0,"maximum":1},"mute":{"type":"boolean"},"solo":{"type":"boolean"},"blend":{"enum":["replace","additive"]}},"required":["objectId","trackId"],"additionalProperties":false,"anyOf":[{"required":["influence"]},{"required":["mute"]},{"required":["solo"]},{"required":["blend"]}]}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.unpackTransform`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"stripId":{"type":"string"},"allowBake":{"type":"boolean","description":"仅在允许按项目帧率重采样时启用，默认关闭"}},"required":["objectId","stripId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"},"mode":{"enum":["restore","bake"]}},"required":["revision","mode"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animationStrips.updateTiming`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"stripId":{"type":"string"},"playbackCurve":{"type":"array","minItems":4,"maxItems":4,"items":{"type":"number","minimum":0,"maximum":1},"description":"每轮播放的三次贝塞尔控制点 [x1,y1,x2,y2]。省略时保留原曲线，[0,0,1,1] 恢复线性播放。"},"startMs":{"type":"number","description":"场景时间，毫秒"},"sourceInMs":{"type":"number","description":"素材入点，毫秒"},"sourceOutMs":{"type":"number","description":"素材出点，毫秒"},"repeat":{"type":"integer","exclusiveMinimum":0,"description":"插入时默认为 1，修改时省略则保留原值"}},"required":["objectId","stripId","startMs","sourceInMs","sourceOutMs"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`

## `animations.apply`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID(模型),如 model:Y Bot"},"assetId":{"type":"string","description":"动画资产条目 id"},"rootMotion":{"type":"object","description":"骨骼动画根运动。新动画默认 auto，无设置的旧动画保留原始运动。","required":["mode"],"additionalProperties":false,"properties":{"mode":{"type":"string","enum":["auto","inPlace","apply","original"]},"rootBone":{"type":"string","minLength":1,"maxLength":512,"pattern":"\\S"},"horizontal":{"type":"string","enum":["auto","linear","smooth","lock","preserve"]},"vertical":{"type":"string","enum":["preserve","extract","lock"]},"rotation":{"type":"string","enum":["auto","extract","preserve"]},"synchronization":{"type":"string","enum":["manual","speed","distance"]},"footPlacement":{"type":"object","description":"默认关闭。ground 调整接触时的脚底高度和朝向，lock 还会锁定水平位置。original 模式仅支持 off。","required":["mode"],"additionalProperties":false,"properties":{"mode":{"type":"string","enum":["off","ground","lock"]},"surface":{"type":"string","enum":["plane","scene"],"description":"默认 plane，也可使用场景表面 scene"},"lockSpace":{"type":"string","enum":["world","surface"],"description":"场景锁脚时生效。world 固定在世界坐标（默认），surface 跟随落脚时命中的移动平台。"},"groundHeight":{"type":"number","minimum":-10000,"maximum":10000,"description":"地面高度，单位米，默认 0"},"strength":{"type":"number","minimum":0,"maximum":1,"description":"贴地强度，默认 1"},"maxPelvisOffset":{"type":"number","minimum":0,"maximum":1,"description":"骨盆最大偏移，单位米，默认 0.15"},"blendMs":{"type":"number","minimum":0,"maximum":500,"description":"接触过渡时长，单位毫秒，默认 60"}}}},"not":{"required":["mode","footPlacement"],"properties":{"mode":{"enum":["original"]},"footPlacement":{"properties":{"mode":{"enum":["ground","lock"]}}}}}},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","assetId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `animations.clear`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID(模型),如 model:Y Bot"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `animations.getStatus`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID(模型),如 model:Y Bot"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"assetId":{"type":"string"},"loaded":{"type":"boolean"},"error":{"type":"object","properties":{"code":{"type":"string"},"message":{"type":"string"},"retryable":{"type":"boolean"}},"required":["code","message","retryable"]}},"required":["loaded"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`

## `assets.delete`

- Kind: `mutation`
- State: `asset`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"assetId":{"type":"string","description":"资产条目 id"}},"required":["assetId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"deleted":{"enum":[true]}},"required":["deleted"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `ASSET_NOT_FOUND`, `INVALID_STATE`, `STORAGE_ERROR`, `NETWORK_ERROR`, `INTERNAL_ERROR`

## `assets.get`

- Kind: `query`
- State: `asset`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"assetId":{"type":"string","description":"资产条目 id"}},"required":["assetId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","description":"资产库条目(模型/姿势/动画共用外壳,各 kind 另有专属字段)","properties":{"id":{"type":"string"},"kind":{"enum":["model","pose","animation"]},"name":{"type":"string"},"rig":{"type":"string"},"motionSummary":{"type":"object","description":"动画源素材摘要，只读已有分析，不加载二进制资源。缺省表示尚未分析。","required":["version","fingerprint","duration","status","kind","horizontal","vertical","turning"],"properties":{"version":{"type":"integer","enum":[2]},"fingerprint":{"type":"string"},"duration":{"type":"number","description":"源片段时长（秒）"},"status":{"type":"string","enum":["ready","missingRoot","invalidTransform","unknownUnits","invalid"]},"kind":{"type":"string","enum":["still","travel","turn","jump","complex","unknown"]},"horizontal":{"type":"boolean"},"vertical":{"type":"boolean"},"turning":{"type":"boolean"},"boneName":{"type":"string"},"distance":{"type":"number","description":"水平路程（米）"},"displacement":{"type":"number","description":"首尾水平净位移（米）"},"speed":{"type":"number","description":"平均速度（米/秒）"},"yaw":{"type":"number","description":"转向角（弧度）"}}},"duration":{"type":"number","description":"动画素材时长（秒），为 0 时插入片段会解析实际时长"},"createdAt":{"type":"number"}},"required":["id","kind","name"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `ASSET_NOT_FOUND`

## `assets.importModel`

- Kind: `job`
- State: `asset`
- Undoable: `none`
- Completion: `loaded`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"file":{"type":"object","description":"HTTP:经 POST /v1/files 上传后的引用;JS:直接传 hydrated File","properties":{"fileId":{"type":"string","description":"桥接上传返回的文件 id"},"fileName":{"type":"string"},"mimeType":{"type":"string"}},"required":["fileId"],"additionalProperties":false}},"required":["file"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"jobId":{"type":"string"}},"required":["jobId"]}
```

### Job result

```json
{"type":"object","properties":{"id":{"type":"string"},"kind":{"enum":["model"]},"name":{"type":"string"},"rig":{"type":"string"},"blobId":{"type":"string"},"contentHash":{"type":"string"},"thumbnailId":{"type":"string"},"boneCount":{"type":"number"},"vertexCount":{"type":"number"},"createdAt":{"type":"number"}},"required":["id","kind","name","rig","blobId","contentHash","boneCount","vertexCount","createdAt"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_STATE`, `STORAGE_ERROR`, `NETWORK_ERROR`, `PARTIAL_FAILURE`, `INTERNAL_ERROR`

## `assets.importModels`

- Kind: `job`
- State: `asset`
- Undoable: `none`
- Completion: `loaded`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"files":{"type":"array","items":{"type":"object","description":"HTTP:经 POST /v1/files 上传后的引用;JS:直接传 hydrated File","properties":{"fileId":{"type":"string","description":"桥接上传返回的文件 id"},"fileName":{"type":"string"},"mimeType":{"type":"string"}},"required":["fileId"],"additionalProperties":false}}},"required":["files"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"jobId":{"type":"string"}},"required":["jobId"]}
```

### Job result

```json
{"type":"array","items":{"type":"object","properties":{"id":{"type":"string"},"kind":{"enum":["model"]},"name":{"type":"string"},"rig":{"type":"string"},"blobId":{"type":"string"},"contentHash":{"type":"string"},"thumbnailId":{"type":"string"},"boneCount":{"type":"number"},"vertexCount":{"type":"number"},"createdAt":{"type":"number"}},"required":["id","kind","name","rig","blobId","contentHash","boneCount","vertexCount","createdAt"]}}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_STATE`, `STORAGE_ERROR`, `NETWORK_ERROR`, `PARTIAL_FAILURE`, `INTERNAL_ERROR`

## `assets.list`

- Kind: `query`
- State: `asset`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"kind":{"enum":["model","pose","animation"],"description":"按条目类型过滤;缺省返回全部"}},"additionalProperties":false}
```

### Output

```json
{"type":"array","items":{"type":"object","description":"资产库条目(模型/姿势/动画共用外壳,各 kind 另有专属字段)","properties":{"id":{"type":"string"},"kind":{"enum":["model","pose","animation"]},"name":{"type":"string"},"rig":{"type":"string"},"motionSummary":{"type":"object","description":"动画源素材摘要，只读已有分析，不加载二进制资源。缺省表示尚未分析。","required":["version","fingerprint","duration","status","kind","horizontal","vertical","turning"],"properties":{"version":{"type":"integer","enum":[2]},"fingerprint":{"type":"string"},"duration":{"type":"number","description":"源片段时长（秒）"},"status":{"type":"string","enum":["ready","missingRoot","invalidTransform","unknownUnits","invalid"]},"kind":{"type":"string","enum":["still","travel","turn","jump","complex","unknown"]},"horizontal":{"type":"boolean"},"vertical":{"type":"boolean"},"turning":{"type":"boolean"},"boneName":{"type":"string"},"distance":{"type":"number","description":"水平路程（米）"},"displacement":{"type":"number","description":"首尾水平净位移（米）"},"speed":{"type":"number","description":"平均速度（米/秒）"},"yaw":{"type":"number","description":"转向角（弧度）"}}},"duration":{"type":"number","description":"动画素材时长（秒），为 0 时插入片段会解析实际时长"},"createdAt":{"type":"number"}},"required":["id","kind","name"]}}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`

## `assets.rename`

- Kind: `mutation`
- State: `asset`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"assetId":{"type":"string","description":"资产条目 id"},"name":{"type":"string","description":"新名称(非空)"}},"required":["assetId","name"],"additionalProperties":false}
```

### Output

```json
{"type":"object","description":"资产库条目(模型/姿势/动画共用外壳,各 kind 另有专属字段)","properties":{"id":{"type":"string"},"kind":{"enum":["model","pose","animation"]},"name":{"type":"string"},"rig":{"type":"string"},"motionSummary":{"type":"object","description":"动画源素材摘要，只读已有分析，不加载二进制资源。缺省表示尚未分析。","required":["version","fingerprint","duration","status","kind","horizontal","vertical","turning"],"properties":{"version":{"type":"integer","enum":[2]},"fingerprint":{"type":"string"},"duration":{"type":"number","description":"源片段时长（秒）"},"status":{"type":"string","enum":["ready","missingRoot","invalidTransform","unknownUnits","invalid"]},"kind":{"type":"string","enum":["still","travel","turn","jump","complex","unknown"]},"horizontal":{"type":"boolean"},"vertical":{"type":"boolean"},"turning":{"type":"boolean"},"boneName":{"type":"string"},"distance":{"type":"number","description":"水平路程（米）"},"displacement":{"type":"number","description":"首尾水平净位移（米）"},"speed":{"type":"number","description":"平均速度（米/秒）"},"yaw":{"type":"number","description":"转向角（弧度）"}}},"duration":{"type":"number","description":"动画素材时长（秒），为 0 时插入片段会解析实际时长"},"createdAt":{"type":"number"}},"required":["id","kind","name"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `ASSET_NOT_FOUND`, `INVALID_STATE`, `STORAGE_ERROR`, `NETWORK_ERROR`, `INTERNAL_ERROR`

## `assets.saveModel`

- Kind: `job`
- State: `asset`
- Undoable: `none`
- Completion: `loaded`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"name":{"type":"string","description":"模型资产名称"},"meshes":{"type":"array","description":"组成一件可独立摆放物品的一个或多个固定三角网格","items":{"type":"object","properties":{"name":{"type":"string"},"positions":{"type":"array","items":{"type":"number"},"description":"以米为单位的平铺 XYZ 顶点坐标"},"indices":{"type":"array","items":{"type":"integer"},"description":"每三个从零开始的顶点索引组成一个三角面；省略时按顶点顺序组面"},"color":{"type":"string","description":"材质颜色 #RRGGBB"},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"相对模型原点的偏移，单位为米"},"rotation":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"XYZ 欧拉角，单位为弧度"},"scale":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false}},"required":["positions"],"additionalProperties":false}}},"required":["name","meshes"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"jobId":{"type":"string"}},"required":["jobId"]}
```

### Job result

```json
{"type":"object","properties":{"id":{"type":"string"},"kind":{"enum":["model"]},"name":{"type":"string"},"rig":{"type":"string"},"blobId":{"type":"string"},"contentHash":{"type":"string"},"thumbnailId":{"type":"string"},"boneCount":{"type":"number"},"vertexCount":{"type":"number"},"createdAt":{"type":"number"}},"required":["id","kind","name","rig","blobId","contentHash","boneCount","vertexCount","createdAt"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_STATE`, `STORAGE_ERROR`, `NETWORK_ERROR`, `INTERNAL_ERROR`

## `cameras.bindPath`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,camera:<key>"},"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"progressMode":{"type":"string","enum":["shared","independent"],"description":"共享路径进度或使用相机独立进度"},"progress":{"type":"number","minimum":0,"maximum":1,"description":"独立进度，仅 independent 模式生效"},"offset":{"type":"number","minimum":-1,"maximum":1,"description":"进度偏移，1 表示整条路径"},"influence":{"type":"number","minimum":0,"maximum":1,"description":"跟随权重，0 保留手动机位"},"orient":{"type":"boolean","description":"沿切线朝向，瞄准目标优先"},"tilt":{"type":"boolean","description":"跟随路径倾斜"},"roll":{"type":"number","description":"附加滚转角，单位为度"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","pathId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `cameras.create`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `mounted`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"fromCurrentView":{"type":"boolean","description":"true = 以当前导演视角的机位/朝向为种子"},"transform":{"type":"object","properties":{"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"机位(世界坐标)"},"rotation":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"朝向(XYZ 欧拉角,弧度)"}},"required":["position","rotation"],"additionalProperties":false,"description":"显式初始机位/朝向;与 fromCurrentView 互斥"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,camera:<key>"},"revision":{"type":"number"}},"required":["objectId","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `INTERNAL_ERROR`, `INVALID_STATE`

## `cameras.getPath`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,camera:<key>"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"status":{"type":"string","enum":["unbound","missing","bound"],"description":"绑定状态，已绑定的路径可以为空"},"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"progressMode":{"type":"string","enum":["shared","independent"],"description":"共享路径进度或使用相机独立进度"},"progress":{"type":"number","minimum":0,"maximum":1,"description":"独立进度，仅 independent 模式生效"},"offset":{"type":"number","minimum":-1,"maximum":1,"description":"进度偏移，1 表示整条路径"},"influence":{"type":"number","minimum":0,"maximum":1,"description":"跟随权重，0 保留手动机位"},"orient":{"type":"boolean","description":"沿切线朝向，瞄准目标优先"},"tilt":{"type":"boolean","description":"跟随路径倾斜"},"roll":{"type":"number","description":"附加滚转角，单位为度"},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"路径实际驱动时，按当前进度和权重计算的世界机位"},"revision":{"type":"number"}},"required":["status","progressMode","progress","offset","influence","orient","tilt","roll","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`

## `cameras.navigate`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,camera:<key>"},"motion":{"type":"string","enum":["orbit","pan","dolly"],"description":"对锁定到视图的活动相机运镜。orbit 需要 deltaTheta 和 deltaPhi，pan 需要 deltaX 和 deltaY，dolly 需要 delta"},"deltaTheta":{"type":"number","description":"绕世界 Y 轴旋转的弧度"},"deltaPhi":{"type":"number","description":"绕相机局部 X 轴旋转的弧度"},"deltaX":{"type":"number","description":"沿相机右方平移的场景单位"},"deltaY":{"type":"number","description":"沿相机上方平移的场景单位"},"delta":{"type":"number","description":"沿视线推进的场景单位，负值拉远"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","motion"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `cameras.setActive`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,camera:<key>"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `cameras.setAimTarget`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,camera:<key>"},"target":{"type":"string","description":"瞄准目标:''(解除)| anchor:<key> | bone:<placementKey>#<part>"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","target"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `cameras.unbindPath`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,camera:<key>"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `characterPathClips.insert`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带 model: 前缀的角色 ID"},"expectedRevision":{"type":"number"},"progressCurve":{"type":"array","items":{"type":"object","properties":{"time":{"type":"number","minimum":0,"maximum":1},"value":{"type":"number","minimum":0,"maximum":100},"interpolation":{"type":"string","enum":["linear","hold","bezier"]},"handles":{"type":"array","items":{"type":"number"}}},"required":["time","value","interpolation"]}},"pathId":{"type":"string","description":"带 path: 前缀的路径对象 ID"},"startMs":{"type":"number","minimum":0,"description":"片段开始时间，单位为毫秒"},"durationMs":{"type":"number","exclusiveMinimum":0,"description":"片段持续时间，单位为毫秒"},"orient":{"oneOf":[{"type":"boolean"},{"type":"null"}],"description":"是否沿路径切线转身，null 表示继承角色设置"}},"required":["objectId","pathId","startMs","durationMs"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"},"clipId":{"type":"string","description":"角色路径片段 ID"}},"required":["revision","clipId"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`

## `characterPathClips.list`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带 model: 前缀的角色 ID"}},"required":["objectId"]}
```

### Output

```json
{"type":"object","properties":{"clips":{"type":"array","items":{"type":"object","properties":{"clipId":{"type":"string","description":"角色路径片段 ID"},"progressCurve":{"type":"array","items":{"type":"object","properties":{"time":{"type":"number","minimum":0,"maximum":1},"value":{"type":"number","description":"进度值为 0–100，已迁移的跨圈片段可保留范围外的进度值。"},"interpolation":{"type":"string","enum":["linear","hold","bezier"]},"handles":{"type":"array","items":{"type":"number"}}},"required":["time","value","interpolation"]}},"pathId":{"oneOf":[{"type":"string","description":"带 path: 前缀的路径对象 ID"},{"type":"null"}],"description":"原路径已删除时返回 null，需指定新路径重新绑定"},"startMs":{"type":"number","minimum":0,"description":"片段开始时间，单位为毫秒"},"durationMs":{"type":"number","exclusiveMinimum":0,"description":"片段持续时间，单位为毫秒"},"orient":{"oneOf":[{"type":"boolean"},{"type":"null"}],"description":"是否沿路径切线转身，null 表示继承角色设置"}},"required":["clipId","pathId","startMs","durationMs","orient"]}}},"required":["clips"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`

## `characterPathClips.remove`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带 model: 前缀的角色 ID"},"expectedRevision":{"type":"number"},"clipId":{"type":"string","description":"角色路径片段 ID"}},"required":["objectId","clipId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`

## `characterPathClips.update`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带 model: 前缀的角色 ID"},"expectedRevision":{"type":"number"},"clipId":{"type":"string","description":"角色路径片段 ID"},"progressCurve":{"type":"array","items":{"type":"object","properties":{"time":{"type":"number","minimum":0,"maximum":1},"value":{"type":"number","description":"进度值为 0–100，已迁移的跨圈片段可保留范围外的进度值。"},"interpolation":{"type":"string","enum":["linear","hold","bezier"]},"handles":{"type":"array","items":{"type":"number"}}},"required":["time","value","interpolation"]}},"pathId":{"type":"string","description":"带 path: 前缀的路径对象 ID"},"startMs":{"type":"number","minimum":0,"description":"片段开始时间，单位为毫秒"},"durationMs":{"type":"number","exclusiveMinimum":0,"description":"片段持续时间，单位为毫秒"},"orient":{"oneOf":[{"type":"boolean"},{"type":"null"}],"description":"是否沿路径切线转身，null 表示继承角色设置"}},"required":["objectId","clipId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`

## `characterPaths.bind`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带 model: 前缀的角色 ID"},"expectedRevision":{"type":"number"},"pathId":{"type":"string","description":"带 path: 前缀的路径对象 ID"},"orient":{"type":"boolean","description":"是否沿路径切向转身，省略时沿用当前设置"},"influence":{"type":"number","minimum":0,"maximum":1,"description":"路径对位置和朝向的影响权重"},"tilt":{"type":"boolean","description":"跟随路径坡度与控制点倾斜"}},"required":["objectId","pathId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`

## `characterPaths.get`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带 model: 前缀的角色 ID"}},"required":["objectId"]}
```

### Output

```json
{"type":"object","properties":{"status":{"type":"string","enum":["unbound","missing","active"]},"pathId":{"type":"string","description":"带 path: 前缀的路径对象 ID"},"orient":{"type":"boolean"},"influence":{"type":"number","minimum":0,"maximum":1,"description":"路径对位置和朝向的影响权重"},"tilt":{"type":"boolean","description":"跟随路径坡度与控制点倾斜"},"progress":{"type":"number","description":"当前路径动画片段的进度（%）"}},"required":["status","orient","progress","influence","tilt"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`

## `characterPaths.unbind`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带 model: 前缀的角色 ID"},"expectedRevision":{"type":"number"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`

## `collections.create`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"name":{"type":"string","minLength":1,"maxLength":120},"objectIds":{"type":"array","items":{"type":"string","description":"从场景读取的带类型对象 ID"},"uniqueItems":true,"minItems":2},"expectedRevision":{"type":"number","description":"读取场景或上次写入返回的 revision"}},"required":["name","objectIds"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"id":{"type":"string","description":"原生集合 ID，从 collections.list 或 create 返回值获取"},"revision":{"type":"number"}},"required":["id","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `REVISION_CONFLICT`

## `collections.delete`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"id":{"type":"string","description":"原生集合 ID，从 collections.list 或 create 返回值获取"},"expectedRevision":{"type":"number","description":"读取场景或上次写入返回的 revision"}},"required":["id"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `REVISION_CONFLICT`

## `collections.list`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{},"required":[],"additionalProperties":false}
```

### Output

```json
{"type":"array","items":{"type":"object","properties":{"id":{"type":"string","description":"原生集合 ID，从 collections.list 或 create 返回值获取"},"name":{"type":"string","minLength":1,"maxLength":120},"objectIds":{"type":"array","items":{"type":"string","description":"从场景读取的带类型对象 ID"},"uniqueItems":true}},"required":["id","name","objectIds"],"additionalProperties":false}}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`

## `collections.transform`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"id":{"type":"string","description":"原生集合 ID，从 collections.list 或 create 返回值获取"},"translation":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"世界坐标位移量（米）"},"rotation":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"世界坐标旋转增量（XYZ 欧拉角，弧度）"},"pivot":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"旋转和缩放的世界坐标枢轴，默认成员位置的几何中心"},"scale":{"type":"number","exclusiveMinimum":0,"description":"等比缩放倍率"},"expectedRevision":{"type":"number","description":"读取场景或上次写入返回的 revision"}},"required":["id"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `REVISION_CONFLICT`

## `collections.update`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"id":{"type":"string","description":"原生集合 ID，从 collections.list 或 create 返回值获取"},"name":{"type":"string","minLength":1,"maxLength":120},"objectIds":{"type":"array","items":{"type":"string","description":"从场景读取的带类型对象 ID"},"uniqueItems":true,"description":"替换整份成员名单，空数组清空成员"},"expectedRevision":{"type":"number","description":"读取场景或上次写入返回的 revision"}},"required":["id"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `REVISION_CONFLICT`

## `context.inspect`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"region":{"type":"string"},"mode":{"type":"string"},"tool":{"anyOf":[{"type":"string"},{"type":"null"}]},"selectionCount":{"type":"integer","minimum":0},"operators":{"type":"array","items":{"type":"string"}},"busy":{"type":"boolean","description":"有交互手势正在预览，暂不可写入场景；编辑模式本身不表示占用"}},"required":["region","mode","tool","selectionCount","operators","busy"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`

## `exports.captureFrame`

- Kind: `job`
- State: `session`
- Undoable: `none`
- Completion: `loaded`
- Cancelable: yes
- Expected revision: no

### Input

```json
{"type":"object","properties":{"quality":{"type":"string","enum":["draft","standard","high"],"description":"Only for observe. Dynamic sheet with 256, 512 (default) or 768 px tiles. Overrides output and aspectRatio."},"renderMode":{"type":"string","enum":["styled","clay"],"description":"styled 保持工程材质;clay 使用临时白模材质覆盖"},"output":{"type":"object","properties":{"width":{"type":"number"},"height":{"type":"number"}},"required":["width","height"],"additionalProperties":false,"description":"精确输出像素尺寸"},"aspectRatio":{"type":"string","enum":["16:9","9:16","1:1","4:3","3:4"],"description":"output 未提供时的便捷画幅"},"clayColor":{"type":"string","description":"白模颜色,缺省 #D8D8D8"},"background":{"type":"string","enum":["scene","neutral","transparent"],"description":"transparent 仅 PNG 静帧支持"},"camera":{"type":"object","description":"Camera key, taskId or observe (scene, structure, floorplan, interior, elevations, object model:ID, focus model:ID, angle AZ EL model:ID)","oneOf":[{"type":"object","properties":{"key":{"type":"string"}},"required":["key"],"additionalProperties":false},{"type":"object","properties":{"taskId":{"type":"string","description":"exports.createCaptureTask 返回的临时相机 taskId"}},"required":["taskId"],"additionalProperties":false},{"type":"object","properties":{"observe":{"type":"string"}},"required":["observe"],"additionalProperties":false}]},"timeMs":{"type":"number","description":"sequence 内的显式时间 (毫秒)"}},"required":["camera","timeMs"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"jobId":{"type":"string"}},"required":["jobId"]}
```

### Job result

```json
{"type":"object","description":"HTTP:导出文件描述(经 GET /v1/files/:id 下载);JS 结果为 StillExportResult/VideoExportResult(blob 不序列化)","properties":{"warnings":{"type":"array","items":{"type":"object","properties":{"code":{"type":"string","enum":["LOADING","ASSET_UNAVAILABLE","ROOT_UNRESOLVED","NO_STRIDE","PATH_MISSING","SPEED_MISMATCH","PATH_CONFLICT","LEGS_UNRESOLVED","GROUND_MISSED"]},"severity":{"type":"string","enum":["info","warning","error"]},"objectId":{"type":"string"},"stripId":{"type":"string"},"startMs":{"type":"number"},"endMs":{"type":"number"},"action":{"type":"string","enum":["wait","checkAsset","chooseRoot","useManual","bindPath","matchDistance","useAuto","checkRig","checkGround"]},"params":{"type":"object","properties":{"name":{"type":"string"}},"required":["name"]}},"required":["code","severity","objectId","stripId","startMs","endMs","action","params"]}},"fileId":{"type":"string","description":"桥接临时文件 id"},"fileName":{"type":"string"},"mimeType":{"type":"string"},"size":{"type":"number","description":"字节数"},"width":{"type":"number"},"height":{"type":"number"},"renderMode":{"type":"string","enum":["styled","clay"]},"timeMs":{"type":"number"},"fps":{"type":"number"},"durationMs":{"type":"number"},"codec":{"type":"string"},"encoding":{"type":"string","enum":["webcodecs","mediarecorder"]},"range":{"type":"object","properties":{"startMs":{"type":"number"},"endMs":{"type":"number"}},"required":["startMs","endMs"]}},"required":["fileId","fileName","mimeType","size"]}
```

### Errors

`API_DISPOSED`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `CAPABILITY_UNAVAILABLE`, `JOB_CANCELLED`, `INTERNAL_ERROR`

## `exports.captureStill`

- Kind: `job`
- State: `session`
- Undoable: `none`
- Completion: `loaded`
- Cancelable: yes
- Expected revision: no

### Input

```json
{"type":"object","properties":{"renderMode":{"type":"string","enum":["styled","clay"],"description":"styled 保持工程材质;clay 使用临时白模材质覆盖"},"output":{"type":"object","properties":{"width":{"type":"number"},"height":{"type":"number"}},"required":["width","height"],"additionalProperties":false,"description":"精确输出像素尺寸"},"aspectRatio":{"type":"string","enum":["16:9","9:16","1:1","4:3","3:4"],"description":"output 未提供时的便捷画幅"},"clayColor":{"type":"string","description":"白模颜色,缺省 #D8D8D8"},"background":{"type":"string","enum":["scene","neutral","transparent"],"description":"transparent 仅 PNG 静帧支持"},"cameraId":{"type":"string","description":"相机对象 ID(camera:<key>);缺省 = 当前活动相机"},"timeMs":{"type":"number","description":"毫秒;缺省当前播放头,自动 clamp 到 sequence 范围"}},"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"jobId":{"type":"string"}},"required":["jobId"]}
```

### Job result

```json
{"type":"object","description":"HTTP:导出文件描述(经 GET /v1/files/:id 下载);JS 结果为 StillExportResult/VideoExportResult(blob 不序列化)","properties":{"warnings":{"type":"array","items":{"type":"object","properties":{"code":{"type":"string","enum":["LOADING","ASSET_UNAVAILABLE","ROOT_UNRESOLVED","NO_STRIDE","PATH_MISSING","SPEED_MISMATCH","PATH_CONFLICT","LEGS_UNRESOLVED","GROUND_MISSED"]},"severity":{"type":"string","enum":["info","warning","error"]},"objectId":{"type":"string"},"stripId":{"type":"string"},"startMs":{"type":"number"},"endMs":{"type":"number"},"action":{"type":"string","enum":["wait","checkAsset","chooseRoot","useManual","bindPath","matchDistance","useAuto","checkRig","checkGround"]},"params":{"type":"object","properties":{"name":{"type":"string"}},"required":["name"]}},"required":["code","severity","objectId","stripId","startMs","endMs","action","params"]}},"fileId":{"type":"string","description":"桥接临时文件 id"},"fileName":{"type":"string"},"mimeType":{"type":"string"},"size":{"type":"number","description":"字节数"},"width":{"type":"number"},"height":{"type":"number"},"renderMode":{"type":"string","enum":["styled","clay"]},"timeMs":{"type":"number"},"fps":{"type":"number"},"durationMs":{"type":"number"},"codec":{"type":"string"},"encoding":{"type":"string","enum":["webcodecs","mediarecorder"]},"range":{"type":"object","properties":{"startMs":{"type":"number"},"endMs":{"type":"number"}},"required":["startMs","endMs"]}},"required":["fileId","fileName","mimeType","size"]}
```

### Errors

`API_DISPOSED`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `CAPABILITY_UNAVAILABLE`, `FORBIDDEN`, `JOB_CANCELLED`, `INTERNAL_ERROR`

## `exports.createCaptureTask`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"camera":{"type":"object","properties":{"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"target":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"fov":{"type":"number","description":"垂直视场角 (度), 缺省 50"},"near":{"type":"number","description":"近裁剪面, 缺省 0.1"},"far":{"type":"number","description":"远裁剪面, 缺省 2000"}},"required":["position","target"],"additionalProperties":false}},"required":["camera"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"taskId":{"type":"string","description":"exports.createCaptureTask 返回的临时相机 taskId"}},"required":["taskId"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `exports.dollyCaptureTask`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"taskId":{"type":"string","description":"exports.createCaptureTask 返回的临时相机 taskId"},"delta":{"type":"number","description":"沿视线的距离增量(正值 = 靠近瞄准点,负值 = 拉远)"}},"required":["taskId","delta"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `OBJECT_NOT_FOUND`, `INVALID_STATE`

## `exports.orbitCaptureTask`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"taskId":{"type":"string","description":"exports.createCaptureTask 返回的临时相机 taskId"},"deltaTheta":{"type":"number","description":"方位角增量(弧度,正值绕瞄准点逆时针,俯视)"},"deltaPhi":{"type":"number","description":"极角增量(弧度,正值向水平方向下压)"}},"required":["taskId","deltaTheta","deltaPhi"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `OBJECT_NOT_FOUND`, `INVALID_STATE`

## `exports.panCaptureTask`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"taskId":{"type":"string","description":"exports.createCaptureTask 返回的临时相机 taskId"},"deltaX":{"type":"number","description":"沿相机右方向平移(世界单位)"},"deltaY":{"type":"number","description":"沿相机上方向平移(世界单位)"}},"required":["taskId","deltaX","deltaY"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `OBJECT_NOT_FOUND`, `INVALID_STATE`

## `exports.releaseCaptureTask`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"taskId":{"type":"string","description":"exports.createCaptureTask 返回的临时相机 taskId"}},"required":["taskId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"released":{"type":"boolean","enum":[true]}},"required":["released"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `OBJECT_NOT_FOUND`

## `exports.startVideo`

- Kind: `job`
- State: `session`
- Undoable: `none`
- Completion: `loaded`
- Cancelable: yes
- Expected revision: no

### Input

```json
{"type":"object","properties":{"renderMode":{"type":"string","enum":["styled","clay"],"description":"styled 保持工程材质;clay 使用临时白模材质覆盖"},"output":{"type":"object","properties":{"width":{"type":"number"},"height":{"type":"number"}},"required":["width","height"],"additionalProperties":false,"description":"精确输出像素尺寸"},"aspectRatio":{"type":"string","enum":["16:9","9:16","1:1","4:3","3:4"],"description":"output 未提供时的便捷画幅"},"clayColor":{"type":"string","description":"白模颜色,缺省 #D8D8D8"},"background":{"type":"string","enum":["scene","neutral","transparent"],"description":"transparent 仅 PNG 静帧支持"},"cameraId":{"type":"string","description":"相机对象 ID(camera:<key>);缺省 = 当前活动相机"},"range":{"type":"object","properties":{"startMs":{"type":"number"},"endMs":{"type":"number"}},"required":["startMs","endMs"],"additionalProperties":false},"fps":{"type":"number","description":"1..60,缺省 30"}},"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"jobId":{"type":"string"}},"required":["jobId"]}
```

### Job result

```json
{"type":"object","description":"HTTP:导出文件描述(经 GET /v1/files/:id 下载);JS 结果为 StillExportResult/VideoExportResult(blob 不序列化)","properties":{"warnings":{"type":"array","items":{"type":"object","properties":{"code":{"type":"string","enum":["LOADING","ASSET_UNAVAILABLE","ROOT_UNRESOLVED","NO_STRIDE","PATH_MISSING","SPEED_MISMATCH","PATH_CONFLICT","LEGS_UNRESOLVED","GROUND_MISSED"]},"severity":{"type":"string","enum":["info","warning","error"]},"objectId":{"type":"string"},"stripId":{"type":"string"},"startMs":{"type":"number"},"endMs":{"type":"number"},"action":{"type":"string","enum":["wait","checkAsset","chooseRoot","useManual","bindPath","matchDistance","useAuto","checkRig","checkGround"]},"params":{"type":"object","properties":{"name":{"type":"string"}},"required":["name"]}},"required":["code","severity","objectId","stripId","startMs","endMs","action","params"]}},"fileId":{"type":"string","description":"桥接临时文件 id"},"fileName":{"type":"string"},"mimeType":{"type":"string"},"size":{"type":"number","description":"字节数"},"width":{"type":"number"},"height":{"type":"number"},"renderMode":{"type":"string","enum":["styled","clay"]},"timeMs":{"type":"number"},"fps":{"type":"number"},"durationMs":{"type":"number"},"codec":{"type":"string"},"encoding":{"type":"string","enum":["webcodecs","mediarecorder"]},"range":{"type":"object","properties":{"startMs":{"type":"number"},"endMs":{"type":"number"}},"required":["startMs","endMs"]}},"required":["fileId","fileName","mimeType","size"]}
```

### Errors

`API_DISPOSED`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `CAPABILITY_UNAVAILABLE`, `FORBIDDEN`, `JOB_CANCELLED`, `INTERNAL_ERROR`

## `exports.updateCaptureTask`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"taskId":{"type":"string","description":"exports.createCaptureTask 返回的临时相机 taskId"},"camera":{"type":"object","description":"只更新提供的字段; position/target/fov/near/far 至少提供一个","properties":{"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"target":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"fov":{"type":"number","description":"垂直视场角 (度), 缺省 50"},"near":{"type":"number","description":"近裁剪面, 缺省 0.1"},"far":{"type":"number","description":"远裁剪面, 缺省 2000"}},"additionalProperties":false}},"required":["taskId","camera"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `OBJECT_NOT_FOUND`, `INVALID_STATE`

## `geometry.measureSeatContact`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"characterId":{"type":"string"},"seatId":{"type":"string"}},"required":["characterId","seatId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","description":"Approximate world-Y gap from hips-weighted skinned vertices to the most widely supported upward-facing height on the chair. Negative values indicate penetration; no_surface is inconclusive. Scene units.","properties":{"status":{"type":"string","enum":["separated","contact","penetrating","no_surface"]},"signedDistance":{"oneOf":[{"type":"number"},{"type":"null"}]},"characterPoint":{"oneOf":[{"type":"array","items":{"type":"number"}},{"type":"null"}]},"seatPoint":{"oneOf":[{"type":"array","items":{"type":"number"}},{"type":"null"}]},"sampleCount":{"type":"number"},"candidateCount":{"type":"number"},"tolerance":{"type":"number"}},"required":["status","signedDistance","characterPoint","seatPoint","sampleCount","candidateCount","tolerance"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`

## `history.redo`

- Kind: `mutation`
- State: `project`
- Undoable: `none`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `history.undo`

- Kind: `mutation`
- State: `project`
- Undoable: `none`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `jobs.cancel`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"jobId":{"type":"string","description":"任务 id(任务命令的返回值)"}},"required":["jobId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"jobId":{"type":"string"},"kind":{"type":"string"},"state":{"enum":["pending","running","succeeded","failed","cancelled"]},"progress":{"type":"number","description":"0..1"},"phase":{"enum":["accepted","committed","mounted","loaded"]},"result":{"description":"成功时的任务输出(形状见各命令 jobResultSchema)"},"error":{"type":"object","description":"失败时的结构化错误{code,message,retryable,details?}"},"cancelable":{"type":"boolean"}},"required":["jobId","kind","state","progress","phase","cancelable"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `JOB_NOT_FOUND`, `JOB_NOT_CANCELABLE`, `INVALID_STATE`

## `jobs.get`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"jobId":{"type":"string","description":"任务 id(任务命令的返回值)"}},"required":["jobId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"jobId":{"type":"string"},"kind":{"type":"string"},"state":{"enum":["pending","running","succeeded","failed","cancelled"]},"progress":{"type":"number","description":"0..1"},"phase":{"enum":["accepted","committed","mounted","loaded"]},"result":{"description":"成功时的任务输出(形状见各命令 jobResultSchema)"},"error":{"type":"object","description":"失败时的结构化错误{code,message,retryable,details?}"},"cancelable":{"type":"boolean"}},"required":["jobId","kind","state","progress","phase","cancelable"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `JOB_NOT_FOUND`

## `keyframes.delete`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"},"propPath":{"type":"array","items":{"type":"string"},"description":"简单叶子的属性路径分段,如 [\"position\",\"x\"]"},"at":{"type":"number","description":"要删除的关键帧位置(秒)"},"snap":{"type":"boolean","description":"先按序列网格吸附位置再写入,默认 false"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","propPath","at"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `KEYFRAME_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `keyframes.inspect`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"},"propPath":{"type":"array","items":{"type":"string"},"description":"简单叶子的属性路径分段,如 [\"position\",\"x\"]"}},"required":["objectId","propPath"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"at":{"type":"number"},"sequenced":{"type":"boolean"},"currentKey":{"oneOf":[{"type":"number"},{"type":"null"}],"description":"当前帧命中的时间，单位秒"},"keys":{"type":"array","items":{"type":"object","properties":{"position":{"type":"number"},"value":{},"curve":{"oneOf":[{"oneOf":[{"enum":["hold"]},{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4}],"description":"相邻帧之间的 hold 或 [x1,y1,x2,y2]，X 在 0 到 1 之间，Y 可超调"},{"type":"null"}],"description":"到下一帧的曲线，断开或末帧为空"}},"required":["position","value","curve"]}}},"required":["at","sequenced","currentKey","keys"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`

## `keyframes.list`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"},"propPath":{"type":"array","items":{"type":"string"},"description":"简单叶子的属性路径分段,如 [\"position\",\"x\"]"}},"required":["objectId","propPath"],"additionalProperties":false}
```

### Output

```json
{"type":"array","items":{"type":"object","properties":{"position":{"type":"number"},"value":{"description":"关键帧值(简单叶子的标量)"}},"required":["position","value"]}}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`

## `keyframes.move`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"},"propPath":{"type":"array","items":{"type":"string"},"description":"简单叶子的属性路径分段,如 [\"position\",\"x\"]"},"from":{"type":"number","description":"源关键帧位置(秒)"},"to":{"type":"number","description":"目标位置(秒)"},"snap":{"type":"boolean","description":"先按序列网格吸附位置再写入,默认 false"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","propPath","from","to"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `KEYFRAME_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `keyframes.set`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"},"propPath":{"type":"array","items":{"type":"string"},"description":"简单叶子的属性路径分段,如 [\"position\",\"x\"]"},"at":{"type":"number","description":"关键帧位置(秒)"},"value":{"description":"关键帧值,形状与叶子当前值一致"},"snap":{"type":"boolean","description":"先按序列网格吸附位置再写入,默认 false"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","propPath","at","value"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `keyframes.setCurve`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"},"propPath":{"type":"array","items":{"type":"string"},"description":"简单叶子的属性路径分段,如 [\"position\",\"x\"]"},"from":{"type":"number"},"to":{"type":"number"},"curve":{"oneOf":[{"enum":["hold"]},{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4}],"description":"相邻帧之间的 hold 或 [x1,y1,x2,y2]，X 在 0 到 1 之间，Y 可超调"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","propPath","from","to","curve"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `FORBIDDEN`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `materials.list`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"array","items":{"type":"object","properties":{"slotId":{"type":"string"},"slotKey":{"type":"string"},"meshName":{"type":"string"},"materialName":{"type":"string"},"values":{"type":"object","properties":{"color":{"type":"string","description":"#RRGGBB"},"metalness":{"type":"number","description":"0..1"},"roughness":{"type":"number","description":"0..1"},"emissive":{"type":"string","description":"#RRGGBB"},"opacity":{"type":"number","minimum":0,"maximum":1},"transmission":{"type":"number","minimum":0,"maximum":1},"ior":{"type":"number","minimum":1,"maximum":2.333},"mapBlobId":{"type":"string","description":"贴图 blob ID;空字符串恢复原图"},"normalMapBlobId":{"type":"string"},"roughnessMapBlobId":{"type":"string"},"metalnessMapBlobId":{"type":"string"},"emissiveMapBlobId":{"type":"string"}},"additionalProperties":false,"required":["color","metalness","roughness","emissive","opacity","transmission","ior","mapBlobId","normalMapBlobId","roughnessMapBlobId","metalnessMapBlobId","emissiveMapBlobId"]}},"required":["slotId","slotKey","meshName","materialName","values"]}}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`

## `materials.update`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"slotId":{"type":"string"},"values":{"type":"object","properties":{"color":{"type":"string","description":"#RRGGBB"},"metalness":{"type":"number","description":"0..1"},"roughness":{"type":"number","description":"0..1"},"emissive":{"type":"string","description":"#RRGGBB"},"opacity":{"type":"number","minimum":0,"maximum":1},"transmission":{"type":"number","minimum":0,"maximum":1},"ior":{"type":"number","minimum":1,"maximum":2.333},"mapBlobId":{"type":"string","description":"贴图 blob ID;空字符串恢复原图"},"normalMapBlobId":{"type":"string"},"roughnessMapBlobId":{"type":"string"},"metalnessMapBlobId":{"type":"string"},"emissiveMapBlobId":{"type":"string"}},"additionalProperties":false},"expectedRevision":{"type":"number"}},"required":["objectId","slotId","values"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `modeling.apply`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"expectedGeneration":{"type":"integer","minimum":0,"maximum":9007199254740991,"description":"拓扑批处理必填，取自 inspect({topology:true}) 的 topology.mesh.generation"},"objectId":{"type":"string","minLength":1},"expectedRevision":{"type":"integer","minimum":1},"expectedInputHash":{"type":"string","minLength":1},"ops":{"type":"array","minItems":1,"maxItems":64,"items":{"oneOf":[{"type":"object","properties":{"op":{"enum":["polyline"]},"points":{"type":"array","items":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"minItems":2,"maxItems":32},"closed":{"enum":[false]}},"required":["op","points"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["polyline"]},"points":{"type":"array","items":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"minItems":3,"maxItems":32},"closed":{"enum":[true]}},"required":["op","points","closed"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["createVertex"]},"position":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["op","position"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["connect"]},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":2,"maxItems":2}},"required":["op","vertices"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["fill"]},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":3}},"required":["op","vertices"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["fill"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":3}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["bridge"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":6,"maxItems":2048},"cuts":{"type":"integer","minimum":0,"maximum":32},"twist":{"type":"integer","minimum":-1024,"maximum":1024}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["gridFill"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":4,"maxItems":2048},"span":{"type":"integer","minimum":1,"maximum":1023},"offset":{"type":"integer","minimum":-2048,"maximum":2048}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["dissolve"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["bevel"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1},"amount":{"type":"number","exclusiveMinimum":0},"segments":{"type":"integer","minimum":1,"maximum":32},"profile":{"type":"number","minimum":0,"maximum":1}},"required":["op","edges","amount"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["extrude"]},"face":{"type":"integer","minimum":1,"maximum":9007199254740991},"delta":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["op","face","delta"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["extrude"]},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1},"mode":{"enum":["region"]},"delta":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["op","faces","mode","delta"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["extrude"]},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1},"mode":{"enum":["normal","individual"]},"distance":{"oneOf":[{"type":"number","exclusiveMaximum":0},{"type":"number","exclusiveMinimum":0}]}},"required":["op","faces","mode","distance"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["delete"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"mode":{"enum":["vertices","edges","faces","onlyFaces","onlyEdgesAndFaces","loose"]}},"required":["op","selection","mode"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["duplicate"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"matrix":{"type":"array","items":{"type":"number"},"minItems":16,"maxItems":16}},"required":["op","selection"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["merge"]},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":2},"distance":{"type":"number","minimum":0}},"required":["op","vertices"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["transform"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"matrix":{"type":"array","items":{"type":"number"},"minItems":16,"maxItems":16},"proportional":{"type":"object","properties":{"radius":{"type":"number","minimum":0.001,"maximum":10000},"falloff":{"enum":["smooth","linear","constant"]},"connected":{"type":"boolean"}},"required":["radius"],"additionalProperties":false}},"required":["op","selection","matrix"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["slide"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1}},"required":["vertices"],"additionalProperties":false},"factor":{"oneOf":[{"type":"number","exclusiveMinimum":-1,"exclusiveMaximum":0},{"type":"number","exclusiveMinimum":0,"exclusiveMaximum":1}]}},"required":["op","selection","factor"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["slide"]},"selection":{"type":"object","properties":{"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1}},"required":["edges"],"additionalProperties":false},"factor":{"oneOf":[{"type":"number","exclusiveMinimum":-1,"exclusiveMaximum":0},{"type":"number","exclusiveMinimum":0,"exclusiveMaximum":1}]}},"required":["op","selection","factor"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["join"]},"targets":{"type":"array","minItems":1,"maxItems":63,"items":{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"expectedInputHash":{"type":"string","minLength":1},"expectedGeneration":{"type":"integer","minimum":0,"maximum":9007199254740991}},"required":["objectId","expectedInputHash","expectedGeneration"],"additionalProperties":false}}},"required":["op","targets"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["separate"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false}},"required":["op","selection"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["separate"]},"mode":{"enum":["loose","sources"]}},"required":["op","mode"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["duplicateModifier"]},"id":{"type":"string","minLength":1},"newId":{"type":"string","minLength":1}},"required":["op","id","newId"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["boolean"]},"id":{"type":"string","minLength":1},"operand":{"type":"string","minLength":1},"operation":{"enum":["union","difference","intersection"]},"linked":{"type":"boolean"}},"required":["op","id","operand","operation","linked"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["setBooleanOperand"]},"id":{"type":"string","minLength":1},"operand":{"type":"string","minLength":1},"linked":{"type":"boolean"}},"required":["op","id","operand","linked"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["freeze"]},"id":{"type":"string","minLength":1}},"required":["op","id"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["append"]},"modifier":{"type":"object","required":["kind","id"],"properties":{"kind":{"enum":["rectOpening","chamfer","mirror","linearArray","radialArray","sweep","bezierSweep","arcSweep","nurbsSweep","compositeSweep","loft","revolve","recipe","operation","constraint","shell","fillet","move","rotate","scale","planeCut","faceDetail","duplicateFaces","facePaint","meshEdit","edgeBevel","bevelEdges","loopCut","weld","bridge","split"]},"id":{"type":"string","minLength":1}}}},"required":["op","modifier"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["bindParam"]},"id":{"type":"string","minLength":1},"field":{"type":"string","minLength":1},"expression":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]}},"required":["op","id","field","expression"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["setParam"]},"id":{"type":"string","minLength":1},"field":{"type":"string","minLength":1},"value":{"oneOf":[{"type":"number"},{"type":"string","minLength":1},{"type":"boolean"},{"type":"array"}]}},"required":["op","id","field","value"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["setEnabled"]},"id":{"type":"string","minLength":1},"enabled":{"type":"boolean"}},"required":["op","id","enabled"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["move"]},"id":{"type":"string","minLength":1},"direction":{"enum":[-1,1]}},"required":["op","id","direction"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["remove"]},"id":{"type":"string","minLength":1}},"required":["op","id"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["reselect"]},"id":{"type":"string","minLength":1},"anchors":{"type":"array","items":{"type":"number"}},"refs":{"type":"array","items":{"type":"string","minLength":1}},"parts":{"type":"array","items":{"type":"number"}},"firstSize":{"type":"number"}},"required":["op","id","anchors"],"additionalProperties":false}]}}},"required":["objectId","expectedRevision","expectedInputHash","ops"],"additionalProperties":false,"oneOf":[{"properties":{"ops":{"maxItems":64,"items":{"properties":{"op":{"enum":["append","duplicateModifier","boolean","setBooleanOperand","freeze","setParam","bindParam","setEnabled","move","remove","reselect"]}}}}},"not":{"required":["expectedGeneration"]}},{"properties":{"ops":{"maxItems":64,"items":{"properties":{"op":{"enum":["createVertex","connect","fill","bridge","gridFill","dissolve","bevel","extrude","delete","duplicate","merge","transform","slide"]}}}}},"required":["expectedGeneration"]},{"properties":{"ops":{"maxItems":1,"items":{"properties":{"op":{"enum":["join"]}}}}},"required":["expectedGeneration"]},{"properties":{"ops":{"maxItems":1,"items":{"properties":{"op":{"enum":["separate"]}}}}},"required":["expectedGeneration"]},{"properties":{"ops":{"maxItems":1,"items":{"properties":{"op":{"enum":["polyline"]}}}}},"required":["expectedGeneration"]}]}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"inputHash":{"type":"string","minLength":1},"revision":{"type":"integer","minimum":1},"warnings":{"type":"array","items":{"type":"string","minLength":1}},"stats":{"type":"object","properties":{"vertices":{"type":"number"},"triangles":{"type":"number"},"edges":{"type":"number"},"faces":{"type":"number"}},"required":["vertices","triangles","edges","faces"],"additionalProperties":false},"generation":{"type":"integer","minimum":0,"maximum":9007199254740991},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"diagnostics":{"type":"object","properties":{"solid":{"type":"boolean"},"boundary":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"nonManifold":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"inconsistent":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"nonManifoldVertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"intersections":{"type":"array","items":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":2,"maxItems":2}},"incomplete":{"type":"boolean"}},"required":["solid","boundary","nonManifold"]},"remap":{"type":"object","additionalProperties":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"created":{"type":"array","items":{"type":"string"}},"remaps":{"type":"array","items":{"type":"object","additionalProperties":{"type":"integer","minimum":1,"maximum":9007199254740991}}}},"required":["objectId","inputHash","revision","warnings","stats"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `CAPABILITY_UNAVAILABLE`, `FORBIDDEN`, `REVISION_CONFLICT`, `RESOURCE_LOAD_FAILED`

## `modeling.applyMulti`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"expectedRevision":{"type":"integer","minimum":1},"targets":{"type":"array","minItems":2,"maxItems":64,"items":{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"expectedInputHash":{"type":"string","minLength":1},"expectedGeneration":{"type":"integer","minimum":0,"maximum":9007199254740991},"ops":{"type":"array","minItems":1,"maxItems":64,"items":{"oneOf":[{"type":"object","properties":{"op":{"enum":["polyline"]},"points":{"type":"array","items":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"minItems":2,"maxItems":32},"closed":{"enum":[false]}},"required":["op","points"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["polyline"]},"points":{"type":"array","items":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"minItems":3,"maxItems":32},"closed":{"enum":[true]}},"required":["op","points","closed"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["createVertex"]},"position":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["op","position"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["connect"]},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":2,"maxItems":2}},"required":["op","vertices"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["fill"]},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":3}},"required":["op","vertices"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["fill"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":3}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["bridge"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":6,"maxItems":2048},"cuts":{"type":"integer","minimum":0,"maximum":32},"twist":{"type":"integer","minimum":-1024,"maximum":1024}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["gridFill"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":4,"maxItems":2048},"span":{"type":"integer","minimum":1,"maximum":1023},"offset":{"type":"integer","minimum":-2048,"maximum":2048}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["dissolve"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["bevel"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1},"amount":{"type":"number","exclusiveMinimum":0},"segments":{"type":"integer","minimum":1,"maximum":32},"profile":{"type":"number","minimum":0,"maximum":1}},"required":["op","edges","amount"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["extrude"]},"face":{"type":"integer","minimum":1,"maximum":9007199254740991},"delta":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["op","face","delta"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["extrude"]},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1},"mode":{"enum":["region"]},"delta":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["op","faces","mode","delta"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["extrude"]},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1},"mode":{"enum":["normal","individual"]},"distance":{"oneOf":[{"type":"number","exclusiveMaximum":0},{"type":"number","exclusiveMinimum":0}]}},"required":["op","faces","mode","distance"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["delete"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"mode":{"enum":["vertices","edges","faces","onlyFaces","onlyEdgesAndFaces","loose"]}},"required":["op","selection","mode"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["duplicate"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"matrix":{"type":"array","items":{"type":"number"},"minItems":16,"maxItems":16}},"required":["op","selection"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["merge"]},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":2},"distance":{"type":"number","minimum":0}},"required":["op","vertices"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["transform"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"matrix":{"type":"array","items":{"type":"number"},"minItems":16,"maxItems":16},"proportional":{"type":"object","properties":{"radius":{"type":"number","minimum":0.001,"maximum":10000},"falloff":{"enum":["smooth","linear","constant"]},"connected":{"type":"boolean"}},"required":["radius"],"additionalProperties":false}},"required":["op","selection","matrix"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["slide"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1}},"required":["vertices"],"additionalProperties":false},"factor":{"oneOf":[{"type":"number","exclusiveMinimum":-1,"exclusiveMaximum":0},{"type":"number","exclusiveMinimum":0,"exclusiveMaximum":1}]}},"required":["op","selection","factor"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["slide"]},"selection":{"type":"object","properties":{"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1}},"required":["edges"],"additionalProperties":false},"factor":{"oneOf":[{"type":"number","exclusiveMinimum":-1,"exclusiveMaximum":0},{"type":"number","exclusiveMinimum":0,"exclusiveMaximum":1}]}},"required":["op","selection","factor"],"additionalProperties":false}]}}},"required":["objectId","expectedInputHash","expectedGeneration","ops"],"additionalProperties":false,"oneOf":[{"properties":{"ops":{"maxItems":64,"items":{"properties":{"op":{"enum":["createVertex","connect","fill","bridge","gridFill","dissolve","bevel","extrude","delete","duplicate","merge","transform","slide"]}}}}}},{"properties":{"ops":{"maxItems":1,"items":{"properties":{"op":{"enum":["polyline"]}}}}}}]}}},"required":["expectedRevision","targets"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"results":{"type":"array","minItems":2,"maxItems":64,"items":{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"inputHash":{"type":"string","minLength":1},"warnings":{"type":"array","items":{"type":"string","minLength":1}},"stats":{"type":"object","properties":{"vertices":{"type":"number"},"triangles":{"type":"number"},"edges":{"type":"number"},"faces":{"type":"number"}},"required":["vertices","triangles","edges","faces"],"additionalProperties":false},"generation":{"type":"integer","minimum":0,"maximum":9007199254740991},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"remap":{"type":"object","additionalProperties":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"diagnostics":{"type":"object","properties":{"solid":{"type":"boolean"},"boundary":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"nonManifold":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"inconsistent":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"nonManifoldVertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"intersections":{"type":"array","items":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":2,"maxItems":2}},"incomplete":{"type":"boolean"}},"required":["solid","boundary","nonManifold"]}},"required":["objectId","inputHash","warnings","stats","generation","selection","remap","diagnostics"],"additionalProperties":false}}},"required":["revision","results"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `CAPABILITY_UNAVAILABLE`, `FORBIDDEN`, `REVISION_CONFLICT`, `RESOURCE_LOAD_FAILED`

## `modeling.bakeAsset`

- Kind: `job`
- State: `asset`
- Undoable: `none`
- Completion: `loaded`
- Cancelable: yes
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"可编辑实体的 model: 对象 ID"},"name":{"type":"string","description":"静态模型名称"},"frame":{"type":"integer","description":"时间轴帧号，从 0 开始"}},"required":["objectId","name","frame"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"jobId":{"type":"string"}},"required":["jobId"]}
```

### Job result

```json
{"type":"object","properties":{"assetId":{"type":"string"},"name":{"type":"string","description":"静态模型名称"},"frame":{"type":"integer","description":"时间轴帧号，从 0 开始"}},"required":["assetId","name","frame"]}
```

### Errors

`API_DISPOSED`, `SCENE_UNAVAILABLE`, `CAPABILITY_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `FORBIDDEN`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `JOB_CANCELLED`, `STORAGE_ERROR`, `NETWORK_ERROR`, `INTERNAL_ERROR`

## `modeling.capabilities`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{},"required":[],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"version":{"type":"number"},"backend":{"type":"string","minLength":1},"readOnlyReason":{"type":"string","minLength":1},"primitives":{"type":"array","items":{"type":"string","minLength":1}},"operations":{"type":"array","items":{"type":"string","minLength":1}},"featureKinds":{"type":"array","items":{"type":"string","minLength":1}},"preflight":{"type":"boolean"},"topologyOperations":{"type":"array","items":{"type":"string","minLength":1}},"modifiers":{"type":"array","items":{"type":"string","minLength":1}},"presets":{"type":"array","items":{"type":"object"}},"limits":{"type":"object"}},"required":["version","backend","primitives","operations","topologyOperations","modifiers","presets","limits"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`

## `modeling.create`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `mounted`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"name":{"type":"string","minLength":1,"maxLength":120},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"normal":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"工作平面法线，局部 +Y 沿此方向，需要同时指定 position"},"base":{"oneOf":[{"type":"object","properties":{"kind":{"enum":["mesh"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["primitive"]},"primitive":{"enum":["cyl","cone","sphere","icosphere","torus","pipe","gear","thread","text3d"]},"size":{"type":"number","description":"直径或文字厚度，米"},"height":{"type":"number"},"segments":{"type":"integer","minimum":0,"maximum":128,"description":"icosphere 为 0–4，thread 为 1–128，其余为 3–128，text3d 不支持"},"text":{"type":"string","minLength":1,"description":"仅 text3d"}},"required":["kind","primitive","size","height"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["box"]},"id":{"enum":["box"]},"size":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"anchor":{"enum":["bottomCenter"]}},"required":["kind","id","size","anchor"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["profileExtrusion"]},"id":{"enum":["profile"]},"points":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string","minLength":1},"x":{"type":"number"},"z":{"type":"number"}},"required":["id","x","z"],"additionalProperties":false},"minItems":3,"maxItems":4096},"height":{"type":"number"},"plane":{"enum":["XZ"]}},"required":["kind","id","points","height","plane"],"additionalProperties":false}]},"recipe":{"type":"string","minLength":1,"maxLength":8192,"description":"可选的初始几何 Pipe 脚本，与基体一同求值并提交"},"expectedRevision":{"type":"integer","minimum":1}},"required":["base"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"inputHash":{"type":"string","minLength":1},"revision":{"type":"integer","minimum":1}},"required":["objectId","inputHash","revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `CAPABILITY_UNAVAILABLE`, `FORBIDDEN`, `REVISION_CONFLICT`, `RESOURCE_LOAD_FAILED`

## `modeling.features`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"query":{"type":"object","properties":{"kind":{"enum":["edge","face","feature"]},"owner":{"type":"string","minLength":1},"role":{"type":"string","minLength":1},"adjacent":{"type":"string","minLength":1},"axis":{"enum":["X","Y","Z"]},"tag":{"type":"string","minLength":1},"cardinality":{"enum":["one","many"]}},"required":["kind"],"additionalProperties":false},"offset":{"type":"integer","minimum":0},"limit":{"type":"integer","minimum":1,"maximum":128}},"required":["objectId","query"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"inputHash":{"type":"string","minLength":1},"revision":{"type":"integer","minimum":1},"budget":{"type":"object","properties":{"documentUnits":{"type":"number"},"triangles":{"type":"number"},"maxDocumentUnits":{"type":"number"},"maxTriangles":{"type":"number"},"maxImportBytes":{"type":"number"}},"required":["documentUnits","triangles","maxDocumentUnits","maxTriangles","maxImportBytes"],"additionalProperties":false},"totalMatches":{"type":"number"},"offset":{"type":"number"},"matches":{"type":"array","items":{"type":"object"}},"diagnostic":{"type":"object","properties":{"code":{"type":"string","minLength":1},"message":{"type":"string","minLength":1}},"required":["code","message"],"additionalProperties":false}},"required":["objectId","inputHash","revision","matches","budget","totalMatches","offset"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `CAPABILITY_UNAVAILABLE`, `FORBIDDEN`, `REVISION_CONFLICT`, `RESOURCE_LOAD_FAILED`

## `modeling.inspect`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"topology":{"type":"boolean","description":"校验并返回可编辑控制网格和持久元素 ID"},"sectionHeight":{"type":"number"},"compareTo":{"type":"string","minLength":1},"objectId":{"type":"string","minLength":1},"offset":{"type":"integer","minimum":0},"limit":{"type":"integer","minimum":1,"maximum":128}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"inputHash":{"type":"string","minLength":1},"revision":{"type":"integer","minimum":1},"warnings":{"type":"array","items":{"type":"string","minLength":1}},"stats":{"type":"object","properties":{"vertices":{"type":"number"},"triangles":{"type":"number"},"edges":{"type":"number"},"faces":{"type":"number"}},"required":["vertices","triangles","edges","faces"],"additionalProperties":false},"analysis":{"type":"object"},"topology":{"type":"object","properties":{"mesh":{"type":"object","properties":{"version":{"enum":[1]},"generation":{"type":"integer","minimum":0,"maximum":9007199254740991},"nextId":{"type":"integer","minimum":1,"maximum":9007199254740991},"vertices":{"type":"array","items":{"type":"object","properties":{"id":{"type":"integer","minimum":1,"maximum":9007199254740991},"position":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"color":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4},"weights":{"type":"array","items":{"type":"number"}}},"required":["id","position"]}},"edges":{"type":"array","items":{"type":"object","properties":{"id":{"type":"integer","minimum":1,"maximum":9007199254740991},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":2,"maxItems":2},"sharp":{"type":"boolean"},"seam":{"type":"boolean"},"crease":{"type":"number"}},"required":["id","vertices"]}},"faces":{"type":"array","items":{"type":"object","properties":{"id":{"type":"integer","minimum":1,"maximum":9007199254740991},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":3},"material":{"type":"integer","minimum":0},"smooth":{"type":"boolean"},"tags":{"type":"array","items":{"type":"string"}},"source":{"type":"string"},"uv":{"type":"array","items":{"type":"array","items":{"type":"number"},"minItems":2,"maxItems":2}},"normals":{"type":"array","items":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"colors":{"type":"array","items":{"type":"array","items":{"type":"number"},"minItems":4,"maxItems":4}}},"required":["id","vertices"]}}},"required":["version","generation","nextId","vertices","edges","faces"]},"diagnostics":{"type":"object","properties":{"solid":{"type":"boolean"},"boundary":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"nonManifold":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"inconsistent":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"nonManifoldVertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"intersections":{"type":"array","items":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":2,"maxItems":2}},"incomplete":{"type":"boolean"}},"required":["solid","boundary","nonManifold"]}},"required":["mesh","diagnostics"]},"budget":{"type":"object","properties":{"documentUnits":{"type":"number"},"triangles":{"type":"number"},"maxDocumentUnits":{"type":"number"},"maxTriangles":{"type":"number"},"maxImportBytes":{"type":"number"}},"required":["documentUnits","triangles","maxDocumentUnits","maxTriangles","maxImportBytes"],"additionalProperties":false},"bindings":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string","minLength":1},"field":{"type":"string","minLength":1},"expression":{"type":"string","minLength":1}},"required":["id","field","expression"],"additionalProperties":false}},"placementId":{"type":"string","minLength":1},"sourceId":{"type":"string","minLength":1},"sources":{"type":"object","properties":{"depth":{"type":"number"},"units":{"type":"number"},"parts":{"type":"array","items":{"type":"object","properties":{"key":{"type":"string","minLength":1},"sourceId":{"type":"string","minLength":1}},"required":["key"],"additionalProperties":false}},"issue":{"type":"string","minLength":1}},"required":["depth","units","parts"],"additionalProperties":false},"base":{"oneOf":[{"oneOf":[{"type":"object","properties":{"kind":{"enum":["mesh"]}},"required":["kind"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["primitive"]},"primitive":{"enum":["cyl","cone","sphere","icosphere","torus","pipe","gear","thread","text3d"]},"size":{"type":"number","description":"直径或文字厚度，米"},"height":{"type":"number"},"segments":{"type":"integer","minimum":0,"maximum":128,"description":"icosphere 为 0–4，thread 为 1–128，其余为 3–128，text3d 不支持"},"text":{"type":"string","minLength":1,"description":"仅 text3d"}},"required":["kind","primitive","size","height"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["box"]},"id":{"enum":["box"]},"size":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"anchor":{"enum":["bottomCenter"]}},"required":["kind","id","size","anchor"],"additionalProperties":false},{"type":"object","properties":{"kind":{"enum":["profileExtrusion"]},"id":{"enum":["profile"]},"points":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string","minLength":1},"x":{"type":"number"},"z":{"type":"number"}},"required":["id","x","z"],"additionalProperties":false},"minItems":3,"maxItems":4096},"height":{"type":"number"},"plane":{"enum":["XZ"]}},"required":["kind","id","points","height","plane"],"additionalProperties":false}]},{"type":"object","properties":{"kind":{"enum":["mesh"]},"id":{"enum":["mesh"]},"triangles":{"type":"number"}},"required":["kind","id","triangles"],"additionalProperties":false}]},"modifiers":{"type":"array","items":{"type":"object"}},"faces":{"type":"array","items":{"type":"object","properties":{"id":{"type":"number"},"owner":{"type":"string","minLength":1},"role":{"type":"string","minLength":1},"tags":{"type":"array","items":{"type":"string","minLength":1}},"triangles":{"type":"number"},"anchors":{"type":"array","items":{"type":"number"},"maxItems":48}},"required":["id","owner","role","triangles"],"additionalProperties":false}},"offset":{"type":"number"},"totalFaces":{"type":"number"}},"required":["objectId","inputHash","revision","warnings","stats","base","modifiers","faces","offset","totalFaces"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `CAPABILITY_UNAVAILABLE`, `FORBIDDEN`, `REVISION_CONFLICT`, `RESOURCE_LOAD_FAILED`

## `modeling.preflight`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"expectedGeneration":{"type":"integer","minimum":0,"maximum":9007199254740991,"description":"拓扑批处理必填，取自 inspect({topology:true}) 的 topology.mesh.generation"},"objectId":{"type":"string","minLength":1},"expectedRevision":{"type":"integer","minimum":1},"expectedInputHash":{"type":"string","minLength":1},"ops":{"type":"array","minItems":1,"maxItems":64,"items":{"oneOf":[{"type":"object","properties":{"op":{"enum":["polyline"]},"points":{"type":"array","items":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"minItems":2,"maxItems":32},"closed":{"enum":[false]}},"required":["op","points"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["polyline"]},"points":{"type":"array","items":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3},"minItems":3,"maxItems":32},"closed":{"enum":[true]}},"required":["op","points","closed"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["createVertex"]},"position":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["op","position"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["connect"]},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":2,"maxItems":2}},"required":["op","vertices"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["fill"]},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":3}},"required":["op","vertices"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["fill"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":3}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["bridge"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":6,"maxItems":2048},"cuts":{"type":"integer","minimum":0,"maximum":32},"twist":{"type":"integer","minimum":-1024,"maximum":1024}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["gridFill"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":4,"maxItems":2048},"span":{"type":"integer","minimum":1,"maximum":1023},"offset":{"type":"integer","minimum":-2048,"maximum":2048}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["dissolve"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1}},"required":["op","edges"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["bevel"]},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1},"amount":{"type":"number","exclusiveMinimum":0},"segments":{"type":"integer","minimum":1,"maximum":32},"profile":{"type":"number","minimum":0,"maximum":1}},"required":["op","edges","amount"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["extrude"]},"face":{"type":"integer","minimum":1,"maximum":9007199254740991},"delta":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["op","face","delta"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["extrude"]},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1},"mode":{"enum":["region"]},"delta":{"type":"array","items":{"type":"number"},"minItems":3,"maxItems":3}},"required":["op","faces","mode","delta"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["extrude"]},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1},"mode":{"enum":["normal","individual"]},"distance":{"oneOf":[{"type":"number","exclusiveMaximum":0},{"type":"number","exclusiveMinimum":0}]}},"required":["op","faces","mode","distance"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["delete"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"mode":{"enum":["vertices","edges","faces","onlyFaces","onlyEdgesAndFaces","loose"]}},"required":["op","selection","mode"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["duplicate"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"matrix":{"type":"array","items":{"type":"number"},"minItems":16,"maxItems":16}},"required":["op","selection"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["merge"]},"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":2},"distance":{"type":"number","minimum":0}},"required":["op","vertices"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["transform"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false},"matrix":{"type":"array","items":{"type":"number"},"minItems":16,"maxItems":16},"proportional":{"type":"object","properties":{"radius":{"type":"number","minimum":0.001,"maximum":10000},"falloff":{"enum":["smooth","linear","constant"]},"connected":{"type":"boolean"}},"required":["radius"],"additionalProperties":false}},"required":["op","selection","matrix"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["slide"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1}},"required":["vertices"],"additionalProperties":false},"factor":{"oneOf":[{"type":"number","exclusiveMinimum":-1,"exclusiveMaximum":0},{"type":"number","exclusiveMinimum":0,"exclusiveMaximum":1}]}},"required":["op","selection","factor"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["slide"]},"selection":{"type":"object","properties":{"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991},"minItems":1}},"required":["edges"],"additionalProperties":false},"factor":{"oneOf":[{"type":"number","exclusiveMinimum":-1,"exclusiveMaximum":0},{"type":"number","exclusiveMinimum":0,"exclusiveMaximum":1}]}},"required":["op","selection","factor"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["join"]},"targets":{"type":"array","minItems":1,"maxItems":63,"items":{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"expectedInputHash":{"type":"string","minLength":1},"expectedGeneration":{"type":"integer","minimum":0,"maximum":9007199254740991}},"required":["objectId","expectedInputHash","expectedGeneration"],"additionalProperties":false}}},"required":["op","targets"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["separate"]},"selection":{"type":"object","properties":{"vertices":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"edges":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}},"faces":{"type":"array","items":{"type":"integer","minimum":1,"maximum":9007199254740991}}},"additionalProperties":false}},"required":["op","selection"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["separate"]},"mode":{"enum":["loose","sources"]}},"required":["op","mode"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["duplicateModifier"]},"id":{"type":"string","minLength":1},"newId":{"type":"string","minLength":1}},"required":["op","id","newId"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["boolean"]},"id":{"type":"string","minLength":1},"operand":{"type":"string","minLength":1},"operation":{"enum":["union","difference","intersection"]},"linked":{"type":"boolean"}},"required":["op","id","operand","operation","linked"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["setBooleanOperand"]},"id":{"type":"string","minLength":1},"operand":{"type":"string","minLength":1},"linked":{"type":"boolean"}},"required":["op","id","operand","linked"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["freeze"]},"id":{"type":"string","minLength":1}},"required":["op","id"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["append"]},"modifier":{"type":"object","required":["kind","id"],"properties":{"kind":{"enum":["rectOpening","chamfer","mirror","linearArray","radialArray","sweep","bezierSweep","arcSweep","nurbsSweep","compositeSweep","loft","revolve","recipe","operation","constraint","shell","fillet","move","rotate","scale","planeCut","faceDetail","duplicateFaces","facePaint","meshEdit","edgeBevel","bevelEdges","loopCut","weld","bridge","split"]},"id":{"type":"string","minLength":1}}}},"required":["op","modifier"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["bindParam"]},"id":{"type":"string","minLength":1},"field":{"type":"string","minLength":1},"expression":{"oneOf":[{"type":"string","minLength":1},{"type":"null"}]}},"required":["op","id","field","expression"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["setParam"]},"id":{"type":"string","minLength":1},"field":{"type":"string","minLength":1},"value":{"oneOf":[{"type":"number"},{"type":"string","minLength":1},{"type":"boolean"},{"type":"array"}]}},"required":["op","id","field","value"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["setEnabled"]},"id":{"type":"string","minLength":1},"enabled":{"type":"boolean"}},"required":["op","id","enabled"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["move"]},"id":{"type":"string","minLength":1},"direction":{"enum":[-1,1]}},"required":["op","id","direction"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["remove"]},"id":{"type":"string","minLength":1}},"required":["op","id"],"additionalProperties":false},{"type":"object","properties":{"op":{"enum":["reselect"]},"id":{"type":"string","minLength":1},"anchors":{"type":"array","items":{"type":"number"}},"refs":{"type":"array","items":{"type":"string","minLength":1}},"parts":{"type":"array","items":{"type":"number"}},"firstSize":{"type":"number"}},"required":["op","id","anchors"],"additionalProperties":false}]}}},"required":["objectId","expectedRevision","expectedInputHash","ops"],"additionalProperties":false,"oneOf":[{"properties":{"ops":{"maxItems":64,"items":{"properties":{"op":{"enum":["append","duplicateModifier","boolean","setBooleanOperand","freeze","setParam","bindParam","setEnabled","move","remove","reselect"]}}}}},"not":{"required":["expectedGeneration"]}},{"properties":{"ops":{"maxItems":64,"items":{"properties":{"op":{"enum":["createVertex","connect","fill","bridge","gridFill","dissolve","bevel","extrude","delete","duplicate","merge","transform","slide"]}}}}},"required":["expectedGeneration"]},{"properties":{"ops":{"maxItems":1,"items":{"properties":{"op":{"enum":["join"]}}}}},"required":["expectedGeneration"]},{"properties":{"ops":{"maxItems":1,"items":{"properties":{"op":{"enum":["separate"]}}}}},"required":["expectedGeneration"]},{"properties":{"ops":{"maxItems":1,"items":{"properties":{"op":{"enum":["polyline"]}}}}},"required":["expectedGeneration"]}]}
```

### Output

```json
{"type":"object","properties":{"scope":{"enum":["scene"]},"targets":{"type":"array","items":{"type":"string","minLength":1}},"reads":{"type":"array","items":{"type":"string","minLength":1}},"writes":{"type":"array","items":{"type":"string","minLength":1}},"inputHash":{"type":"string","minLength":1},"revision":{"type":"integer","minimum":1},"generation":{"type":"integer","minimum":0,"maximum":9007199254740991},"budget":{"type":"object","properties":{"documentUnits":{"type":"number"},"triangles":{"type":"number"},"maxDocumentUnits":{"type":"number"},"maxTriangles":{"type":"number"},"maxImportBytes":{"type":"number"}},"required":["documentUnits","triangles","maxDocumentUnits","maxTriangles","maxImportBytes"],"additionalProperties":false}},"required":["scope","targets","reads","writes","inputHash","revision","budget"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `CAPABILITY_UNAVAILABLE`, `FORBIDDEN`, `REVISION_CONFLICT`, `RESOURCE_LOAD_FAILED`

## `models.create`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `mounted`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"assetId":{"type":"string","description":"模型资产 ID。相同物件共用此 ID，每个场景实例单独调用 models.create"},"name":{"type":"string","description":"场景物件名称","minLength":1,"maxLength":120},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"创建位置(世界坐标)"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["assetId","position"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,model:<key>"},"revision":{"type":"number"}},"required":["objectId","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `INTERNAL_ERROR`, `INVALID_STATE`

## `models.replace`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"},"assetId":{"type":"string"}},"required":["objectId","assetId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `ASSET_NOT_FOUND`, `OBJECT_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `models.retry`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string"},"expectedRevision":{"type":"number"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `OBJECT_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `motion.align`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"fromStripId":{"type":"string","minLength":1},"toStripId":{"type":"string","minLength":1},"blendMs":{"type":"number","exclusiveMinimum":0},"phaseWindowMs":{"type":"number","minimum":0},"expectedRevision":{"type":"integer","minimum":1}},"required":["objectId","fromStripId","toStripId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `motion.autoKey`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Completion: `committed`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"action":{"enum":["enable","disable","jump"]},"position":{"type":"number","minimum":0}},"required":["objectId","action"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `motion.bake`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"fps":{"type":"integer","minimum":1,"maximum":240},"expectedRevision":{"type":"integer","minimum":1}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `motion.contact`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"action":{"enum":["add","remove"]},"contactId":{"type":"string","minLength":1},"limb":{"enum":["leftHand","rightHand","leftFoot","rightFoot"]},"startMs":{"type":"number","minimum":0},"endMs":{"type":"number","minimum":0},"weight":{"type":"number","minimum":0,"maximum":1},"fadeMs":{"type":"number","minimum":0},"targetId":{"type":"string","minLength":1},"point":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"additionalProperties":false,"required":["x","y","z"]},"expectedRevision":{"type":"integer","minimum":1}},"required":["objectId","action"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `motion.contacts`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `motion.movePoint`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"position":{"type":"number","minimum":0},"value":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"additionalProperties":false,"minProperties":1},"expectedRevision":{"type":"integer","minimum":1}},"required":["objectId","position","value"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `motion.pathDisplay`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Completion: `committed`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"action":{"enum":["show","hide","select"]},"position":{"type":"number","minimum":0}},"required":["objectId","action"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `motion.pending`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"action":{"enum":["keyAll","discard"]},"expectedRevision":{"type":"integer","minimum":1}},"required":["objectId","action"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `motion.refine`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1},"stripId":{"type":"string","minLength":1},"operation":{"enum":["simplify","smooth","remap","loop"]},"tolerance":{"type":"number","minimum":0},"strength":{"type":"number","minimum":0,"maximum":1},"exponent":{"type":"number","exclusiveMinimum":0},"boneName":{"type":"string","minLength":1},"expectedRevision":{"type":"integer","minimum":1}},"required":["objectId","stripId","operation"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `motion.status`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `motion.trajectory`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","minLength":1}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"data":{"type":"object"}},"required":["revision","data"],"additionalProperties":false}
```

### Errors

`INVALID_ARGUMENT`, `INVALID_STATE`, `OBJECT_NOT_FOUND`, `INVALID_ID_KIND`, `REVISION_CONFLICT`, `API_DISPOSED`, `JOB_CANCELLED`, `PAYLOAD_TOO_LARGE`

## `objects.delete`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID(model:/camera:/anchor:/path:<key>);类型决定完整清理行为(spec 9.2)"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"deleted":{"type":"string","description":"已删除的带类型场景对象 ID"},"revision":{"type":"number"}},"required":["deleted","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `objects.get`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"id":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"},"kind":{"type":"string","enum":["model","camera","anchor","path"]},"key":{"type":"string"},"name":{"type":"string","description":"实例的自定义显示名（如已设置）"},"props":{"type":"object","description":"当前求值属性的深拷贝;未挂载为 null"},"mounted":{"type":"boolean"}},"required":["id","kind","key","props","mounted"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`

## `objects.list`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"array","items":{"type":"object","properties":{"id":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"},"kind":{"type":"string","enum":["model","camera","anchor","path"]},"key":{"type":"string"},"name":{"type":"string","description":"实例的自定义显示名（如已设置）"},"props":{"type":"object","description":"当前求值属性的深拷贝;未挂载为 null"},"mounted":{"type":"boolean"}},"required":["id","kind","key","props","mounted"]}}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`

## `objects.rename`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"从场景读取的带类型对象 ID"},"name":{"type":"string","minLength":1,"maxLength":120},"expectedRevision":{"type":"number","description":"读取场景或上次写入返回的 revision"}},"required":["objectId","name"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `REVISION_CONFLICT`

## `objects.update`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"},"props":{"type":"object","description":"顶层静态属性 patch;compound 属性必须提供完整值"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","props"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `paths.addPoint`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"局部坐标，空路径需要指定首点位置"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["pathId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"pointKey":{"type":"string","description":"控制点标识，如 P2"},"revision":{"type":"number"}},"required":["pointKey","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `paths.create`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"at":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"路径原点的世界坐标，省略时自动避让"},"points":{"type":"array","items":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"description":"局部坐标的控制点，省略时创建空路径"},"closed":{"type":"boolean","description":"连接末点和首点"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"pointKeys":{"type":"array","items":{"type":"string"}},"revision":{"type":"number"}},"required":["pathId","pointKeys","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `paths.createPreset`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"preset":{"type":"string","description":"预设 id(paths.listPresets 返回)"},"at":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"显式落点(世界坐标);缺省自动避让"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["preset"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"pointKeys":{"type":"array","items":{"type":"string"}},"revision":{"type":"number"}},"required":["pathId","pointKeys","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `paths.deletePoint`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"pointKey":{"type":"string","description":"控制点 key,如 P2"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["pathId","pointKey"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"},"pathDeleted":{"type":"boolean","description":"删掉的是最后一点 → 整条路径已删除(含相机回退)"}},"required":["revision","pathDeleted"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `PATH_POINT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `paths.get`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"}},"required":["pathId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"revision":{"type":"number"},"closed":{"type":"boolean","description":"连接末点和首点"},"progress":{"type":"number","description":"当前共享进度，范围 0 到 1"},"transform":{"type":"object","properties":{"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"rotation":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"scale":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false}},"required":["position","rotation","scale"]},"points":{"type":"array","description":"按曲线顺序排列的控制点","items":{"type":"object","properties":{"pointKey":{"type":"string","description":"控制点标识，如 P2"},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"路径局部坐标"},"handleType":{"type":"string","enum":["auto","aligned","free","vector"]},"handles":{"type":"object","description":"生效的手柄偏移，相对控制点的局部坐标","properties":{"left":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false},"right":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false}},"required":["left","right"]},"tilt":{"type":"number","description":"倾斜角，单位为度"},"u":{"type":"number","description":"控制点生效的进度，范围 0 到 1"},"timing":{"type":"string","enum":["fixed","auto","explicit"],"description":"端点固定、按弧长计算或手动指定"}},"required":["pointKey","position","handleType","handles","tilt","u","timing"]}}},"required":["pathId","revision","closed","progress","transform","points"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`

## `paths.insertPoint`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"pointKey":{"type":"string","description":"待细分路径段的起始控制点"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["pathId","pointKey"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"pointKey":{"type":"string","description":"控制点标识，如 P2"},"revision":{"type":"number"}},"required":["pointKey","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `PATH_POINT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `paths.listPresets`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"array","items":{"type":"object","properties":{"id":{"type":"string"},"name":{"type":"string"},"en":{"type":"string"},"closed":{"type":"boolean"},"durSeconds":{"type":"number"}},"required":["id","name","en","closed","durSeconds"]}}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`

## `paths.sample`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"u":{"type":"number","description":"全程进度(0~1,超出按边界夹取)"}},"required":["pathId","u"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"世界坐标采样点"}},"required":["position"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`

## `paths.session.exitEditing`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `paths.session.selectPoint`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"pointKey":{"type":"string","description":"控制点 key,如 P2"}},"required":["pathId","pointKey"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `PATH_POINT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`

## `paths.session.startEditing`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"}},"required":["pathId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `paths.setClosed`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"closed":{"type":"boolean","description":"连接末点和首点"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["pathId","closed"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `paths.setPointTiming`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"pointKey":{"type":"string","description":"开放路径可调整内部点，闭合路径可调整首点以外的控制点"},"u":{"type":"number","description":"全程进度锚点，限制在相邻锚点之间。传 null 恢复按世界弧长自动计算。"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["pathId","pointKey","u"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `PATH_POINT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `paths.updatePoint`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"pathId":{"type":"string","description":"带类型路径 ID,path:<key>"},"pointKey":{"type":"string","description":"控制点 key,如 P2"},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"新位置(相对路径原点的局部坐标)"},"handles":{"type":"object","properties":{"side":{"type":"string","enum":["left","right"]},"offset":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"被拖侧手柄相对控制点的新偏移"}},"required":["side","offset"],"additionalProperties":false,"description":"按当前手柄类型更新指定侧的偏移"},"handleType":{"type":"string","enum":["auto","aligned","free","vector"]},"tilt":{"type":"number","description":"控制点绕路径切线的倾斜角，单位为弧度"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["pathId","pointKey"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `PATH_POINT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `pipe.execute`

- Kind: `mutation`
- State: `project`
- Undoable: `none`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"script":{"type":"string","minLength":1,"maxLength":32768,"description":"Scene Pipe · inspect_context() | require_context(mode=\"object\"); actor = model(\"Male\") | animate(\"Mixamo Locomotion - Walking\", repeat=2) | root_motion(\"auto\")"},"expectedRevision":{"type":"integer","minimum":1}},"required":["script"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"steps":{"type":"integer"},"assetIds":{"type":"array","items":{"type":"string"}},"modelingPlans":{"type":"array","items":{"type":"object"}},"features":{"type":"array","items":{"type":"object"}},"context":{"type":"object","properties":{"region":{"type":"string"},"mode":{"type":"string"},"tool":{"anyOf":[{"type":"string"},{"type":"null"}]},"selectionCount":{"type":"integer","minimum":0},"operators":{"type":"array","items":{"type":"string"}},"busy":{"type":"boolean","description":"有交互手势正在预览，暂不可写入场景；编辑模式本身不表示占用"}},"required":["region","mode","tool","selectionCount","operators","busy"],"additionalProperties":false},"objects":{"type":"object","additionalProperties":{"type":"string"}},"stripIds":{"type":"array","items":{"type":"string"}},"clipIds":{"type":"array","items":{"type":"string"}},"jobIds":{"type":"array","items":{"type":"string"}},"motion":{"type":"array","items":{"type":"object","properties":{"tool":{"type":"string"},"data":{"type":"object"}},"required":["tool","data"]}}},"required":["revision","steps","assetIds","objects","stripIds","clipIds","jobIds"],"additionalProperties":false}
```

### Errors

`API_NOT_READY`, `API_DISPOSED`, `SCENE_UNAVAILABLE`, `COMMAND_NOT_FOUND`, `CAPABILITY_UNAVAILABLE`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `PATH_POINT_NOT_FOUND`, `KEYFRAME_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `JOB_NOT_FOUND`, `JOB_NOT_CANCELABLE`, `JOB_CANCELLED`, `FILE_NOT_FOUND`, `PAYLOAD_TOO_LARGE`, `UNAUTHORIZED`, `FORBIDDEN`, `STORAGE_ERROR`, `NETWORK_ERROR`, `RESOURCE_LOAD_FAILED`, `PARTIAL_FAILURE`, `INTERNAL_ERROR`

## `pipe.validate`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"script":{"type":"string","minLength":1,"maxLength":32768,"description":"Scene Pipe · inspect_context() | require_context(mode=\"object\"); actor = model(\"Male\") | animate(\"Mixamo Locomotion - Walking\", repeat=2) | root_motion(\"auto\")"}},"required":["script"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"integer","minimum":1},"steps":{"type":"integer"},"assetIds":{"type":"array","items":{"type":"string"}},"modelingPlans":{"type":"array","items":{"type":"object"}},"features":{"type":"array","items":{"type":"object"}},"context":{"type":"object","properties":{"region":{"type":"string"},"mode":{"type":"string"},"tool":{"anyOf":[{"type":"string"},{"type":"null"}]},"selectionCount":{"type":"integer","minimum":0},"operators":{"type":"array","items":{"type":"string"}},"busy":{"type":"boolean","description":"有交互手势正在预览，暂不可写入场景；编辑模式本身不表示占用"}},"required":["region","mode","tool","selectionCount","operators","busy"],"additionalProperties":false}},"required":["revision","steps","assetIds"],"additionalProperties":false}
```

### Errors

`API_NOT_READY`, `API_DISPOSED`, `SCENE_UNAVAILABLE`, `COMMAND_NOT_FOUND`, `CAPABILITY_UNAVAILABLE`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `ASSET_NOT_FOUND`, `PATH_POINT_NOT_FOUND`, `KEYFRAME_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `JOB_NOT_FOUND`, `JOB_NOT_CANCELABLE`, `JOB_CANCELLED`, `FILE_NOT_FOUND`, `PAYLOAD_TOO_LARGE`, `UNAUTHORIZED`, `FORBIDDEN`, `STORAGE_ERROR`, `NETWORK_ERROR`, `RESOURCE_LOAD_FAILED`, `PARTIAL_FAILURE`, `INTERNAL_ERROR`

## `poses.apply`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID(模型),如 model:Y Bot"},"assetId":{"type":"string","description":"库姿势条目 id"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","assetId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `poses.applyCustom`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID(模型),如 model:Y Bot"},"bones":{"type":"object","description":"骨骼快照:骨骼名 → {rotation?: [x,y,z,w] 四元数, position?: [x,y,z]}","additionalProperties":{"type":"object","properties":{"rotation":{"type":"array","items":{"type":"number"}},"position":{"type":"array","items":{"type":"number"}}},"additionalProperties":false}},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","bones"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `poses.clear`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID(模型),如 model:Y Bot"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"cleared":{"type":"boolean","description":"是否确有轨道或静态值被清除(空姿势为 false)"},"revision":{"type":"number"}},"required":["cleared","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `poses.saveCurrent`

- Kind: `mutation`
- State: `asset`
- Undoable: `none`
- Completion: `committed`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID(模型),如 model:Y Bot"},"name":{"type":"string","description":"姿势名称;缺省为 姿势-N(库姿势数 + 1)"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"id":{"type":"string"},"kind":{"enum":["pose"]},"name":{"type":"string"},"rig":{"type":"string"},"bones":{"type":"object","description":"骨骼快照:骨骼名 → {rotation?: [x,y,z,w] 四元数, position?: [x,y,z]}","additionalProperties":{"type":"object","properties":{"rotation":{"type":"array","items":{"type":"number"}},"position":{"type":"array","items":{"type":"number"}}},"additionalProperties":false}},"createdAt":{"type":"number"}},"required":["id","kind","name","rig","bones","createdAt"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`, `STORAGE_ERROR`, `NETWORK_ERROR`, `INTERNAL_ERROR`

## `poses.session.cancel`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"会话所在模型的带类型 ID"},"frame":{"type":"object","description":"会话帧信息(帧上=编辑该帧 / 帧间=新建帧);仅 start 返回"}},"required":["objectId"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `poses.session.commit`

- Kind: `mutation`
- State: `session`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"会话所在模型的带类型 ID"},"frame":{"type":"object","description":"会话帧信息(帧上=编辑该帧 / 帧间=新建帧);仅 start 返回"}},"required":["objectId"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `poses.session.getSettings`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{},"required":[],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string"},"settings":{"type":"object","properties":{"mode":{"enum":["local","fullbody","fk"]},"limits":{"type":"boolean"}},"required":["mode","limits"],"additionalProperties":false}},"required":["objectId","settings"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `poses.session.listFkJoints`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{},"required":[],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string"},"joints":{"type":"array","items":{"type":"object","properties":{"jointId":{"type":"string","minLength":1},"quaternion":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"]},"boneName":{"type":"string"},"maxAngle":{"type":"number","description":"相对于静止姿势的最大旋转角度（度）"}},"required":["jointId","quaternion","boneName","maxAngle"],"additionalProperties":false}}},"required":["objectId","joints"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `poses.session.listIkPoints`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{},"required":[],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string"},"points":{"type":"array","items":{"type":"object","properties":{"pointId":{"type":"string"},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"]},"quaternion":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"]},"canRotate":{"type":"boolean"}},"required":["pointId","position","quaternion","canRotate"]}}},"required":["objectId","points"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `poses.session.mirror`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"direction":{"enum":["swap","leftToRight","rightToLeft"]}},"required":["direction"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string"}},"required":["objectId"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `poses.session.setFkRotation`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"jointId":{"type":"string","minLength":1},"quaternion":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"]}},"required":["jointId","quaternion"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string"},"joint":{"type":"object","properties":{"jointId":{"type":"string","minLength":1},"quaternion":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"]},"boneName":{"type":"string"},"maxAngle":{"type":"number","description":"相对于静止姿势的最大旋转角度（度）"}},"required":["jointId","quaternion","boneName","maxAngle"],"additionalProperties":false}},"required":["objectId","joint"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `poses.session.setIkTarget`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"pointId":{"type":"string"},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"]},"quaternion":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"]},"mode":{"enum":["local","fullbody"],"description":"IK 求解模式，默认 fullbody"}},"required":["pointId"],"additionalProperties":false,"anyOf":[{"required":["position"]},{"required":["quaternion"]}],"description":"至少指定世界坐标 position 或世界旋转 quaternion 之一"}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string"},"point":{"type":"object","properties":{"pointId":{"type":"string"},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"]},"quaternion":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"},"w":{"type":"number"}},"required":["x","y","z","w"]},"canRotate":{"type":"boolean"}},"required":["pointId","position","quaternion","canRotate"]}},"required":["objectId","point"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `poses.session.setSettings`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"mode":{"enum":["local","fullbody","fk"]},"limits":{"type":"boolean"}},"required":[],"additionalProperties":false,"minProperties":1}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string"},"settings":{"type":"object","properties":{"mode":{"enum":["local","fullbody","fk"]},"limits":{"type":"boolean"}},"required":["mode","limits"],"additionalProperties":false}},"required":["objectId","settings"],"additionalProperties":false}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `poses.session.start`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Completion: `mounted`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID(模型),如 model:Y Bot"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"会话所在模型的带类型 ID"},"frame":{"type":"object","description":"会话帧信息(帧上=编辑该帧 / 帧间=新建帧);仅 start 返回"}},"required":["objectId"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`

## `poses.setGesture`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID(模型),如 model:Y Bot"},"side":{"enum":["left","right"],"description":"手势侧别"},"assetId":{"type":"string","description":"库手势条目 id;null 清除本侧手势"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["objectId","side","assetId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `ASSET_NOT_FOUND`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`

## `primitives.create`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `mounted`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"kind":{"type":"string","enum":["plane","box","sphere","cylinder"],"description":"米制基础几何体类型"},"name":{"type":"string","description":"场景物件名称","minLength":1,"maxLength":120},"position":{"type":"object","properties":{"x":{"type":"number"},"y":{"type":"number"},"z":{"type":"number"}},"required":["x","y","z"],"additionalProperties":false,"description":"创建位置(世界坐标)"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["kind","position"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,model:<key>"},"revision":{"type":"number"}},"required":["objectId","revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `RESOURCE_LOAD_FAILED`, `INTERNAL_ERROR`, `INVALID_STATE`

## `project.exportState`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"projectId":{"type":"string"},"content":{"type":"object","description":"DreamBird 项目存档(深拷贝)"}},"required":["projectId","content"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `API_NOT_READY`

## `scene.getSnapshot`

- Kind: `query`
- State: `project`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"},"objects":{"type":"array","items":{"type":"object","properties":{"id":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"},"kind":{"type":"string","enum":["model","camera","anchor","path"]},"key":{"type":"string"},"name":{"type":"string","description":"实例的自定义显示名（如已设置）"},"props":{"type":"object","description":"当前求值属性的深拷贝;未挂载为 null"},"mounted":{"type":"boolean"}},"required":["id","kind","key","props","mounted"]}}},"required":["revision","objects"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`

## `selection.box`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"x":{"type":"number","minimum":0,"maximum":1,"description":"以画布左上角为原点的归一化坐标"},"y":{"type":"number","minimum":0,"maximum":1,"description":"以画布左上角为原点的归一化坐标"},"width":{"type":"number","exclusiveMinimum":0,"maximum":1},"height":{"type":"number","exclusiveMinimum":0,"maximum":1}},"required":["x","y","width","height"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectIds":{"type":"array","items":{"type":"string"},"description":"按拾取优先级返回，不改变选择"}},"required":["objectIds"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `selection.clear`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `selection.get`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectIds":{"type":"array","items":{"type":"string"}}},"required":["objectIds"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`

## `selection.pick`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"x":{"type":"number","minimum":0,"maximum":1,"description":"以画布左上角为原点的归一化坐标"},"y":{"type":"number","minimum":0,"maximum":1,"description":"以画布左上角为原点的归一化坐标"}},"required":["x","y"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectIds":{"type":"array","items":{"type":"string"},"description":"按拾取优先级返回，不改变选择"}},"required":["objectIds"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `selection.selectObject`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectId":{"type":"string","description":"带类型场景对象 ID,如 model:Y Bot"}},"required":["objectId"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`

## `selection.selectObjects`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"objectIds":{"type":"array","items":{"type":"string","minLength":1},"uniqueItems":true},"mode":{"type":"string","enum":["replace","add","subtract"]}},"required":["objectIds"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"objectIds":{"type":"array","items":{"type":"string","minLength":1},"uniqueItems":true}},"required":["objectIds"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_ID_KIND`, `OBJECT_NOT_FOUND`, `INVALID_STATE`, `SCENE_UNAVAILABLE`

## `sequence.frameView`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"target":{"type":"string","enum":["all","scene","playhead"],"description":"显示所有可见关键帧、完整序列或居中播放头"}},"required":["target"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"mode":{"type":"string","enum":["timeline","keyframes","curves"],"description":"曲线模式需要已展开的时间轴和数值轨道"},"showMarkers":{"type":"boolean","description":"显示时间轴标记"},"onlySelected":{"type":"boolean","description":"仅显示选中对象"},"useTimecode":{"type":"boolean","description":"显示时间码，关闭时显示帧号"},"expanded":{"type":"boolean","description":"标准时间轴已展开"},"start":{"type":"number","description":"视图起点，秒"},"end":{"type":"number","description":"视图终点，秒"}},"required":["mode","showMarkers","onlySelected","useTimecode","expanded"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `sequence.getState`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"playing":{"type":"boolean"},"position":{"type":"number"},"length":{"type":"number"},"fps":{"type":"number","description":"时间轴每秒帧数"},"currentFrame":{"type":"integer","description":"播放头最接近的帧，起点为 0"},"totalFrames":{"type":"integer","description":"序列时长乘以帧率，取最近整数"}},"required":["playing","position","length","fps","currentFrame","totalFrames"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`

## `sequence.getView`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"mode":{"type":"string","enum":["timeline","keyframes","curves"],"description":"曲线模式需要已展开的时间轴和数值轨道"},"showMarkers":{"type":"boolean","description":"显示时间轴标记"},"onlySelected":{"type":"boolean","description":"仅显示选中对象"},"useTimecode":{"type":"boolean","description":"显示时间码，关闭时显示帧号"},"expanded":{"type":"boolean","description":"标准时间轴已展开"},"start":{"type":"number","description":"视图起点，秒"},"end":{"type":"number","description":"视图终点，秒"}},"required":["mode","showMarkers","onlySelected","useTimecode","expanded"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`

## `sequence.pause`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"playing":{"type":"boolean"},"position":{"type":"number"},"length":{"type":"number"},"fps":{"type":"number","description":"时间轴每秒帧数"},"currentFrame":{"type":"integer","description":"播放头最接近的帧，起点为 0"},"totalFrames":{"type":"integer","description":"序列时长乘以帧率，取最近整数"}},"required":["playing","position","length","fps","currentFrame","totalFrames"]}
```

### Errors

`API_DISPOSED`, `INVALID_STATE`

## `sequence.play`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"playing":{"type":"boolean"},"position":{"type":"number"},"length":{"type":"number"},"fps":{"type":"number","description":"时间轴每秒帧数"},"currentFrame":{"type":"integer","description":"播放头最接近的帧，起点为 0"},"totalFrames":{"type":"integer","description":"序列时长乘以帧率，取最近整数"}},"required":["playing","position","length","fps","currentFrame","totalFrames"]}
```

### Errors

`API_DISPOSED`, `INVALID_STATE`

## `sequence.seek`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"position":{"type":"number","description":"目标位置(秒)"},"snap":{"type":"boolean","description":"先按序列网格吸附再写入,默认 false"}},"required":["position"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"playing":{"type":"boolean"},"position":{"type":"number"},"length":{"type":"number"},"fps":{"type":"number","description":"时间轴每秒帧数"},"currentFrame":{"type":"integer","description":"播放头最接近的帧，起点为 0"},"totalFrames":{"type":"integer","description":"序列时长乘以帧率，取最近整数"}},"required":["playing","position","length","fps","currentFrame","totalFrames"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `sequence.seekFrame`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"frame":{"type":"integer","minimum":0,"description":"非负帧号，从 0 开始，超过时长时停在序列终点"}},"required":["frame"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"playing":{"type":"boolean"},"position":{"type":"number"},"length":{"type":"number"},"fps":{"type":"number","description":"时间轴每秒帧数"},"currentFrame":{"type":"integer","description":"播放头最接近的帧，起点为 0"},"totalFrames":{"type":"integer","description":"序列时长乘以帧率，取最近整数"}},"required":["playing","position","length","fps","currentFrame","totalFrames"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `sequence.setLength`

- Kind: `mutation`
- State: `project`
- Undoable: `single-step`
- Completion: `committed`
- Expected revision: yes

### Input

```json
{"type":"object","properties":{"length":{"type":"number","description":"新的序列时长(秒),必须大于 0"},"expectedRevision":{"type":"number","description":"乐观并发:读取场景时的 revision"}},"required":["length"],"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"revision":{"type":"number"}},"required":["revision"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `REVISION_CONFLICT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `sequence.setView`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"mode":{"type":"string","enum":["timeline","keyframes","curves"],"description":"曲线模式需要已展开的时间轴和数值轨道"},"showMarkers":{"type":"boolean","description":"显示时间轴标记"},"onlySelected":{"type":"boolean","description":"仅显示选中对象"},"useTimecode":{"type":"boolean","description":"显示时间码，关闭时显示帧号"}},"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"mode":{"type":"string","enum":["timeline","keyframes","curves"],"description":"曲线模式需要已展开的时间轴和数值轨道"},"showMarkers":{"type":"boolean","description":"显示时间轴标记"},"onlySelected":{"type":"boolean","description":"仅显示选中对象"},"useTimecode":{"type":"boolean","description":"显示时间码，关闭时显示帧号"},"expanded":{"type":"boolean","description":"标准时间轴已展开"},"start":{"type":"number","description":"视图起点，秒"},"end":{"type":"number","description":"视图终点，秒"}},"required":["mode","showMarkers","onlySelected","useTimecode","expanded"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `ui.closePanel`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"panel":{"type":"string","enum":["model","pose","animation","path"],"description":"资产框体:model|pose|animation|path"}},"required":["panel"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `ui.hide`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `ui.openPanel`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"panel":{"type":"string","enum":["model","pose","animation","path"],"description":"资产框体:model|pose|animation|path"}},"required":["panel"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `ui.restore`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `ui.setGizmoMode`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"mode":{"type":"string","enum":["select","translate","rotate","scale"],"description":"gizmo 模式:select|translate|rotate|scale"}},"required":["mode"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `ui.setLeftStripHidden`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"hidden":{"type":"boolean","description":"true = 隐藏 studio 左侧条"}},"required":["hidden"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `view.dolly`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"delta":{"type":"number","description":"沿视线的距离增量(正值 = 靠近瞄准点,负值 = 拉远)"}},"required":["delta"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `API_NOT_READY`, `INVALID_STATE`

## `view.getRendering`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"mode":{"type":"string","enum":["original","line"]},"castShadow":{"type":"boolean"},"shadingPreset":{"type":"string","enum":["off","light","medium","dark","heavy","layered"]},"characterNamesVisible":{"type":"boolean"}},"required":["mode","castShadow","shadingPreset","characterNamesVisible"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`

## `view.getState`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"activeCameraKey":{"type":"string","description":"活动相机 key;无活动相机为 null"},"shotView":{"type":"boolean"},"cameraLocked":{"type":"boolean","description":"活动相机锁定到视图"},"pipVisible":{"type":"boolean"},"editingPath":{"type":"string","description":"正在编辑的路径 key;未编辑为 null"},"gizmoMode":{"type":"string","enum":["select","translate","rotate","scale"]},"studioHidden":{"type":"boolean"}},"required":["activeCameraKey","shotView","cameraLocked","pipVisible","editingPath","gizmoMode","studioHidden"]}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`

## `view.getWorkspace`

- Kind: `query`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{},"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"cursor":{"type":"array","minItems":3,"maxItems":3,"items":{"type":"number"},"description":"世界坐标 [x,y,z]"},"pivot":{"type":"string","enum":["median","active","cursor","individual"]},"orientation":{"type":"string","enum":["global","local"]},"snap":{"type":"boolean"},"snapTarget":{"type":"string","enum":["increment","vertex","edge","face"]},"step":{"type":"number","minimum":0.001},"proportional":{"type":"boolean"},"radius":{"type":"number","minimum":0.001,"maximum":10000},"width":{"type":"number"},"height":{"type":"number"},"canPick":{"type":"boolean"}},"required":["cursor","pivot","orientation","snap","snapTarget","step","proportional","radius","width","height","canPick"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `INVALID_STATE`

## `view.orbit`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"deltaTheta":{"type":"number","description":"方位角增量(弧度,正值绕瞄准点逆时针,俯视)"},"deltaPhi":{"type":"number","description":"极角增量(弧度,正值向水平方向下压)"}},"required":["deltaTheta","deltaPhi"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `API_NOT_READY`, `INVALID_STATE`

## `view.pan`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"deltaX":{"type":"number","description":"沿相机右方向平移(世界单位)"},"deltaY":{"type":"number","description":"沿相机上方向平移(世界单位)"}},"required":["deltaX","deltaY"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `API_NOT_READY`, `INVALID_STATE`

## `view.reset`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `API_NOT_READY`, `INVALID_STATE`

## `view.setCameraLock`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"on":{"type":"boolean","description":"进入相机视图后锁定活动相机，关闭时保留当前机位"}},"required":["on"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`, `API_NOT_READY`

## `view.setPipVisible`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"visible":{"type":"boolean","description":"是否进入相机视图（兼容旧版命令）"}},"required":["visible"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `view.setRendering`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"mode":{"type":"string","enum":["original","line"]},"castShadow":{"type":"boolean"},"shadingPreset":{"type":"string","enum":["off","light","medium","dark","heavy","layered"]},"characterNamesVisible":{"type":"boolean"}},"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"mode":{"type":"string","enum":["original","line"]},"castShadow":{"type":"boolean"},"shadingPreset":{"type":"string","enum":["off","light","medium","dark","heavy","layered"]},"characterNamesVisible":{"type":"boolean"}},"required":["mode","castShadow","shadingPreset","characterNamesVisible"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `view.setShotView`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"on":{"type":"boolean","description":"true = 进入镜头视角,false = 回到导演视角"}},"required":["on"],"additionalProperties":false}
```

### Output

```json
{"type":"object","additionalProperties":false}
```

### Errors

`API_DISPOSED`, `INVALID_ARGUMENT`, `SCENE_UNAVAILABLE`, `INVALID_STATE`

## `view.setWorkspace`

- Kind: `mutation`
- State: `session`
- Undoable: `none`
- Expected revision: no

### Input

```json
{"type":"object","properties":{"cursor":{"type":"array","minItems":3,"maxItems":3,"items":{"type":"number"},"description":"世界坐标 [x,y,z]"},"pivot":{"type":"string","enum":["median","active","cursor","individual"]},"orientation":{"type":"string","enum":["global","local"]},"snap":{"type":"boolean"},"snapTarget":{"type":"string","enum":["increment","vertex","edge","face"]},"step":{"type":"number","minimum":0.001},"proportional":{"type":"boolean"},"radius":{"type":"number","minimum":0.001,"maximum":10000}},"minProperties":1,"additionalProperties":false}
```

### Output

```json
{"type":"object","properties":{"cursor":{"type":"array","minItems":3,"maxItems":3,"items":{"type":"number"},"description":"世界坐标 [x,y,z]"},"pivot":{"type":"string","enum":["median","active","cursor","individual"]},"orientation":{"type":"string","enum":["global","local"]},"snap":{"type":"boolean"},"snapTarget":{"type":"string","enum":["increment","vertex","edge","face"]},"step":{"type":"number","minimum":0.001},"proportional":{"type":"boolean"},"radius":{"type":"number","minimum":0.001,"maximum":10000},"width":{"type":"number"},"height":{"type":"number"},"canPick":{"type":"boolean"}},"required":["cursor","pivot","orientation","snap","snapTarget","step","proportional","radius","width","height","canPick"]}
```

### Errors

`API_DISPOSED`, `API_NOT_READY`, `SCENE_UNAVAILABLE`, `INVALID_ARGUMENT`, `INVALID_STATE`
