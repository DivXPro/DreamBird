import type {SharedClient} from './client'
import type {TransactionBus} from './editBus'
import {describeEdits} from './editCapabilities'

export function createSharedEditBus(client: SharedClient): TransactionBus {
  return {
    snapshot: () => client.view().snapshot,
    describeEdits,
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
