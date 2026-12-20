import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {existsSync, readFileSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const skillDir = fileURLToPath(new URL('..', import.meta.url))
const skillPath = resolve(skillDir, 'SKILL.md')
const scriptPath = resolve(skillDir, 'scripts/scene-api.mjs')
const docPaths = {
  skill: skillPath,
  collaboration: resolve(skillDir, 'references/collaboration.md'),
  modeling: resolve(skillDir, 'references/modeling.md'),
  workflows: resolve(skillDir, 'references/workflows.md'),
  errors: resolve(skillDir, 'references/errors.md'),
  studio2: resolve(skillDir, 'references/studio-2.md'),
  commands: resolve(skillDir, 'references/commands.md'),
}

function readDoc(path) {
  assert.ok(existsSync(path), `missing doc: ${path}`)
  return readFileSync(path, 'utf8')
}

function parseFrontmatter(content) {
  const match = content.match(/^---\n([\s\S]*?)\n---\n/)
  assert.ok(match, 'SKILL.md must start with a YAML frontmatter block')
  assert.ok(
    match[0].length <= 1024,
    `frontmatter block must be <= 1024 chars, got ${match[0].length}`,
  )
  const fields = {}
  for (const line of match[1].split('\n')) {
    if (line.trim() === '') continue
    const kv = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/)
    assert.ok(kv, `frontmatter line is not a simple key: value — ${line}`)
    fields[kv[1]] = kv[2]
  }
  return fields
}

function markdownLinks(content) {
  const targets = []
  const linkRe = /\[[^\]]*\]\(([^)\s]+)\)/g
  let match
  while ((match = linkRe.exec(content)) !== null) {
    targets.push(match[1])
  }
  return targets
}

test('SKILL.md frontmatter carries only legal name/description', () => {
  const fields = parseFrontmatter(readDoc(skillPath))
  assert.deepEqual(
    Object.keys(fields).sort(),
    ['description', 'name'],
    'frontmatter must contain exactly name and description',
  )
  assert.equal(fields.name, 'studio-agent')
})

test('description states the trigger intent', () => {
  const {description} = parseFrontmatter(readDoc(skillPath))
  assert.ok(
    description.startsWith('Use when'),
    'description must start with "Use when"',
  )
  const lower = description.toLowerCase()
  for (const keyword of [
    'dreambird',
    'workbench',
    'http',
    'scene',
    'model',
    'camera',
    'path',
    'pose',
    'animation',
    'keyframe',
  ]) {
    assert.ok(
      lower.includes(keyword),
      `description must mention trigger keyword: ${keyword}`,
    )
  }
})

test('all relative markdown links resolve', () => {
  for (const [label, path] of Object.entries(docPaths)) {
    const content = readDoc(path)
    for (const target of markdownLinks(content)) {
      if (/^(https?:|mailto:)/.test(target)) continue
      const [rel, anchor] = target.split('#')
      const file = rel ? resolve(dirname(path), rel) : path
      assert.ok(existsSync(file), `${label}: broken relative link — ${target}`)
      if (!anchor || !file.endsWith('.md')) continue
      const headings = readDoc(file)
        .replace(/^```[^\n]*\n[\s\S]*?^```/gm, '')
        .matchAll(/^#+ (.+)$/gm)
      const ids = Array.from(headings, ([, title]) =>
        title
          .toLowerCase()
          .replace(/[^\p{L}\p{N}_ -]/gu, '')
          .replaceAll(' ', '-'),
      )
      assert.ok(ids.includes(anchor), `${label}: missing heading — ${target}`)
    }
  }
})

test('modeling reference separates procedural saveModel from high-fidelity import', () => {
  const content = readDoc(docPaths.modeling)
  for (const required of [
    'assets.saveModel',
    'assets.importModel',
    'build-model.mjs',
    'meters',
    'Y-up',
    'shading',
    '1 MiB',
  ]) {
    assert.ok(
      content.includes(required),
      `modeling.md must mention ${required}`,
    )
  }
  const saveIdx = content.indexOf('assets.saveModel')
  const importIdx = content.indexOf('assets.importModel')
  assert.ok(
    saveIdx !== -1 && importIdx !== -1 && saveIdx < importIdx,
    'modeling.md must explain the saveModel path before the importModel fallback',
  )
  assert.ok(
    markdownLinks(readDoc(skillPath)).includes('references/modeling.md'),
    'SKILL.md must link to references/modeling.md',
  )
  assert.ok(
    readDoc(docPaths.workflows).includes('build-model.mjs'),
    'workflows.md must include the procedural model recipe',
  )
})

test('every documented scene-api.mjs subcommand exists in --help', () => {
  const help = execFileSync(process.execPath, [scriptPath, '--help'], {
    encoding: 'utf8',
  })
  const valid = new Set()
  const usageRe = /^ {2}scene-api\.mjs ([a-z][a-z-]*)/gm
  let match
  while ((match = usageRe.exec(help)) !== null) {
    valid.add(match[1])
  }
  assert.ok(
    valid.size >= 8,
    `expected at least 8 subcommands in --help, got: ${[...valid].join(', ')}`,
  )
  for (const [label, path] of Object.entries(docPaths)) {
    const content = readDoc(path)
    const mentionRe = /scene-api\.mjs[ \t]+([a-z][a-z-]*)/g
    while ((match = mentionRe.exec(content)) !== null) {
      assert.ok(
        valid.has(match[1]),
        `${label}: unknown subcommand "${match[1]}" (not in --help)`,
      )
    }
  }
})

test('objects.update decision precedes the first keyframes.set example', () => {
  for (const label of ['skill', 'workflows']) {
    const content = readDoc(docPaths[label])
    const updateIdx = content.indexOf('objects.update')
    const keyframesIdx = content.indexOf('keyframes.set')
    assert.notEqual(
      updateIdx,
      -1,
      `${label}: static-vs-keyframe decision rule (objects.update) is missing`,
    )
    if (keyframesIdx !== -1) {
      assert.ok(
        updateIdx < keyframesIdx,
        `${label}: objects.update decision must appear before the first keyframes.set example`,
      )
    }
  }
})

test('docs carry no real tokens, eval(, or placeholder debt', () => {
  for (const [label, path] of Object.entries(docPaths)) {
    const content = readDoc(path)
    assert.ok(
      !/Bearer\s+[A-Za-z0-9_\-.]{8,}/.test(content),
      `${label}: looks like a real Bearer token value`,
    )
    assert.ok(!/eval\(/.test(content), `${label}: contains eval(`)
    assert.ok(!/\bTODO\b/.test(content), `${label}: contains TODO`)
  }
})

// Task 4 验收:assets.delete 后 history.undo 不恢复资产——SKILL 必须明示,
// 否则 Agent 会按直觉依赖撤销。文档级断言与行为级 E2E
// (examples/playground/src/agent-skill.e2e.ts)互相对照。
test('errors.md states asset operations bypass history.undo', () => {
  const content = readDoc(docPaths.errors)
  const section = content.match(
    /## Asset operations do not undo\n([\s\S]*?)(\n## |$)/,
  )
  assert.ok(
    section,
    'errors.md must carry an "Asset operations do not undo" section',
  )
  const body = section[1]
  for (const name of [
    'assets.delete',
    'assets.rename',
    'assets.importModel',
    'poses.saveCurrent',
    'history.undo',
  ]) {
    assert.ok(body.includes(name), `section must name ${name}`)
  }
  assert.ok(
    /does not roll them back/i.test(body),
    'section must state history.undo does not roll asset operations back',
  )
})

test('commands.md marks assets.delete and history.undo as Undoable: none', () => {
  const content = readDoc(docPaths.commands)
  for (const name of ['assets.delete', 'history.undo']) {
    const block = content.match(
      new RegExp(`## \`${name}\`\n([\\s\\S]*?)(\\n## |$)`),
    )
    assert.ok(block, `commands.md must document ${name}`)
    assert.ok(
      block[1].includes('Undoable: `none`'),
      `${name} must be documented as Undoable: none`,
    )
  }
})

test('Workbench 2.0 recipes use registered selection, workspace and animation commands', () => {
  const reference = readDoc(docPaths.commands)
  const guide = readDoc(docPaths.studio2)
  const skill = readDoc(docPaths.skill)
  assert.ok(skill.includes('references/studio-2.md'))
  for (const name of [
    'view.getWorkspace',
    'view.setWorkspace',
    'selection.pick',
    'selection.box',
    'selection.selectObjects',
    'keyframes.inspect',
    'keyframes.setCurve',
    'animationStrips.packTransform',
    'animationStrips.unpackTransform',
    'modeling.create',
    'modeling.inspect',
    'modeling.features',
    'modeling.preflight',
    'modeling.apply',
  ]) {
    assert.ok(reference.includes('## `' + name + '`'), name)
    assert.ok(guide.includes(name) && skill.includes(name), name)
  }
  for (const [, name] of guide.matchAll(/call\('([\w.]+)'/g)) {
    assert.ok(reference.includes('## `' + name + '`'), name)
  }
})

test('multi-object mesh guidance documents guards and advanced operations', () => {
  const guide = readDoc(docPaths.studio2)
  for (const term of [
    'modeling.applyMulti',
    'expectedInputHash',
    'expectedGeneration',
    'meshEdit',
    'bridge',
    'gridFill',
    'dissolve',
    'bevel',
    'separate',
    'unequal lengths',
    'simple even cycle',
    'segments',
    'profile',
    'meshJoin',
    'meshSeparate',
    'sourceId',
    'individual',
  ]) {
    assert.ok(guide.includes(term), term)
  }
})

test('animation and pose workflows document layering and editing commands', () => {
  const workflows = readDoc(docPaths.workflows)
  for (const command of [
    'animationStrips.setTrackBlend',
    'animationStrips.setStripBlend',
    'actions.duplicateKeyframe',
    'actions.setInterpolation',
    'poses.session.listFkJoints',
    'poses.session.setFkRotation',
    'poses.session.mirror',
  ]) {
    assert.ok(workflows.includes(command), `missing workflow for ${command}`)
  }
})

test('motion tools have matching Agent and Pipe recipes', () => {
  const reference = readDoc(docPaths.commands)
  const workflows = readDoc(docPaths.workflows)
  for (const [method, step] of Object.entries({
    status: 'pose_status',
    autoKey: 'auto_key',
    pending: 'pending_poses',
    contacts: 'list_contacts',
    contact: 'ik_contact',
    bake: 'bake_motion',
    align: 'match_motion',
    trajectory: 'motion_path',
    pathDisplay: 'display_path',
    movePoint: 'move_path_key',
    refine: 'refine_action',
  })) {
    assert.ok(reference.includes('## `motion.' + method + '`'), method)
    assert.ok(workflows.includes('`motion.' + method + '`'), method)
    assert.ok(workflows.includes(step + '('), step)
  }
})
