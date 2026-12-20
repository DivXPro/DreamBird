import type {SharedClient} from './client'
import type {TransactionBus} from './editBus'
import {availableEdits} from './editCapabilities'

export function createSharedEditBus(client: SharedClient): TransactionBus {
  return {
    snapshot: () => client.view().snapshot,
    describeEdits() {
      const {status, online, error} = client.view()
      return client.isClosed() || !online || error?.code === 'DENIED'
        ? []
        : availableEdits(status)
    },
    spatial: client.spatial,
    preflight: client.preflight,
    receipt: client.receipt,
    recover: client.recover,
    retry: client.recover,
    preview: client.preflight,
    begin: client.begin,
    commit: client.commit,
    cancel: client.cancel,
    submit: client.submit,
    undo: client.undo,
    redo: client.redo,
  }
}
