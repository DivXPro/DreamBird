import {setupTestSheet} from '../../integration-tests/testUtils'
import {AgentJobManager} from '../agent/jobs'
import {protectWorkbenchProject} from './sharedProtection'

test('handoff protects writes before saves settle and drains previously admitted jobs', async () => {
  const {studio, project, objPublicAPI} = await setupTestSheet({
    staticOverrides: {byObject: {}},
  })
  const store = studio._store
  let finish!: () => void
  const gate = new Promise<void>((resolve) => {
    finish = resolve
  })
  const x = objPublicAPI.props.position.x
  const write = () => store.transaction(({set}) => set(x, 99))
  const jobs = new AgentJobManager(project)
  const {done} = jobs.start({
    kind: 'assets.importModel',
    cancelable: false,
    async execute() {
      await gate
      write()
    },
  })
  let connected = false
  const handoff = protectWorkbenchProject(project, store, async () => {
    expect(write).toThrow(/authorized edit bus/)
  }).then(() => {
    connected = true
  })
  await Promise.resolve()
  await Promise.resolve()
  expect(connected).toBe(false)
  finish()
  await handoff
  expect(await done).toMatchObject({state: 'failed'})
  expect(connected).toBe(true)
})
