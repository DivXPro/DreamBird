import {createLocalEditClient} from './localEditClient'
import {domainFixture} from './domainFixture'

test.each([true, false])(
  'close drains an accepted save and drops the local view (success %s)',
  async (success) => {
    let finish!: () => void
    const gate = new Promise<void>((resolve) => {
      finish = resolve
    })
    const events: string[] = []
    const client = createLocalEditClient({
      actorId: 'alice',
      scene: 'stage',
      state: domainFixture(),
      async persistAsync() {
        events.push('saving')
        await gate
        events.push('settled')
        if (!success) throw Error('offline')
      },
      closeStorage() {
        events.push('closed')
      },
    })
    const views: (number | undefined)[] = []
    client.subscribe((view) => views.push(view.snapshot?.revision))
    const saving = client.submit(
      [{uid: 'box', source: 'target | position(3,2,1)'}],
      0,
    )
    const closed = client.close()
    expect(client.close()).toBe(closed)
    expect(client.view()).toEqual({online: false})
    expect(await client.recover()).toMatchObject({code: 'DISABLED'})
    expect(await client.undo()).toMatchObject({code: 'DISABLED'})
    expect(events).toEqual(['saving'])
    finish()
    expect((await saving).ok).toBe(success)
    expect(await closed).toEqual({ok: true})
    expect(events).toEqual(['saving', 'settled', 'closed'])
    expect(views).toEqual([0, undefined])
    expect(client.view()).toEqual({online: false})
  },
)
