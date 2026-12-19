// Review leads, independent of the command registry. Include local fallbacks,
// preview writes and read-only branches so that a reviewer can trace callers.
import {readFileSync, readdirSync} from 'node:fs'
import {join, relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'

const root = fileURLToPath(
  new URL('../packages/workbench/src/', import.meta.url),
)
const writes = new Set([
  'transaction',
  'tempTransaction',
  'scrub',
  'sequenceProp',
  'unsequenceProp',
  'forgetObject',
  'forgetSheet',
  'setKeyframe',
  'setKeyframes',
  'replaceKeyframes',
  'deleteKeyframes',
  'setSequenceLength',
  'capture',
  'commit',
  'applyEdit',
  'changeModeling',
  'setStaticOverride',
  'setStaticOverrides',
  'updateMarker',
  'setValue',
  'setProp',
  'setState',
  'submit',
  'submitBatch',
])
const counts = new Map()
function scan(dir) {
  for (const entry of readdirSync(dir, {withFileTypes: true}).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!['__tests__', '__mocks__'].includes(entry.name)) scan(path)
      continue
    }
    if (!/\.tsx?$/.test(path) || /\.(test|spec|stories|d)\.tsx?$/.test(path))
      continue
    const source = ts.createSourceFile(
      path,
      readFileSync(path, 'utf8'),
      ts.ScriptTarget.Latest,
    )
    function visit(node) {
      let name
      if (ts.isCallExpression(node)) {
        const callee = node.expression
        const key = ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : ts.isIdentifier(callee)
            ? callee.text
            : undefined
        if (writes.has(key)) name = key
      } else if (
        ts.isPropertyAccessExpression(node) &&
        node.name.text === 'readOnly'
      ) {
        name = 'readOnly'
      }
      if (name) {
        const file = relative(root, path)
        const line =
          source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
        counts.set(file, (counts.get(file) ?? 0) + 1)
        console.log([file, line, name].join('\t'))
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
}
scan(root)
console.error(counts.size, 'files with candidate writes or access checks')
