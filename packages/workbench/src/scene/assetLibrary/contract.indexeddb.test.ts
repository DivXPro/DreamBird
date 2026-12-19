import {indexedDB as fakeIndexedDB} from 'fake-indexeddb'

// jsdom 没有 indexedDB,也没有 URL.createObjectURL——都在 import 被测模块前装好
;(globalThis as any).indexedDB = fakeIndexedDB
const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL
URL.createObjectURL = jest.fn(() => 'blob:mock-url')
URL.revokeObjectURL = jest.fn()

afterAll(() => {
  URL.createObjectURL = originalCreateObjectURL
  URL.revokeObjectURL = originalRevokeObjectURL
})

// eslint-disable-next-line @typescript-eslint/no-var-requires
const {IndexedDBBackend} =
  require('./indexedDBBackend') as typeof import('./indexedDBBackend')

import {runLibrarySourceContractTests} from './contractTests'

runLibrarySourceContractTests(async () => ({
  source: new IndexedDBBackend({dbName: `contract-${Math.random()}`}),
}))
