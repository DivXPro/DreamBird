import {once} from 'node:events'
import {createServer} from 'node:http'
import type {AddressInfo} from 'node:net'
import {createExampleHost, exampleScene} from '../../devEnv/sharedHost'
import {domainFixture} from '../../../../packages/workbench/src/scene/collaboration/domainFixture'

async function main() {
  const state = exampleScene()
  const boxes = state.sheetsById.Scene.staticOverrides.byObject
  const panels = domainFixture().sheetsById.Scene.staticOverrides.byObject
  const placement = boxes.Placements as {list: string}
  const entries = (
    JSON.parse(String(panels.Placements.list)) as {key: string}[]
  ).filter(({key}) => key === 'Panel' || key === 'PanelCopy')
  placement.list = JSON.stringify([...JSON.parse(placement.list), ...entries])
  Object.assign(boxes, {Panel: panels.Panel, PanelCopy: panels.PanelCopy})

  const host = createExampleHost({state, now: Date.now, ttl: 6000})
  const restricted = host.actors.get('agent-a')!
  restricted.delegation = {
    ...restricted.delegation!,
    operations: ['position'],
    resources: ['object:box-a', 'transform:box-a'],
  }
  const server = createServer(host.handle)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  process.once('disconnect', () => {
    host.close()
    server.close()
  })
  process.send!(
    `http://127.0.0.1:${(server.address() as AddressInfo).port}/collaboration`,
  )
}

void main()
