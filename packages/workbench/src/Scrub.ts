import type {$FixMe} from '@dreamerbird/core/types/public'
import type {Pointer} from '@dreamerbird/dataverse'
import {getPointerParts} from '@dreamerbird/dataverse'
import type {Studio} from './Studio'
import type {CommitOrDiscardOrRecapture} from './StudioStore/StudioStore'
import type {IScrub, IScrubApi} from '@dreamerbird/core'
import {__private} from '@dreamerbird/core'
const {forEachPropDeep} = __private.propTypeUtils
const {isSheetObject} = __private.instanceTypes

type State_Captured = {
  type: 'Captured'
  transaction: CommitOrDiscardOrRecapture
  flagsTransaction: CommitOrDiscardOrRecapture
}

type State =
  | {type: 'Ready'}
  | State_Captured
  | {type: 'Committed'}
  | {type: 'Discarded'}

let lastScrubIdAsNumber = 0

export default class Scrub implements IScrub {
  private readonly _id: string
  private _state: State = {type: 'Ready'}
  // private readonly _scrubApi: IScrubApi

  get status() {
    return this._state.type
  }

  constructor(private readonly _studio: Studio) {
    this._id = String(lastScrubIdAsNumber++)
  }

  reset(): void {
    const {_state: state} = this

    if (state.type === 'Ready') {
      return
    } else if (state.type === 'Captured') {
      this._state = {type: 'Ready'}
      state.transaction.reset()
      state.flagsTransaction.reset()
    } else if (state.type === 'Committed') {
      throw new Error(`This scrub is already committed and can't be reset.`)
    } else {
      throw new Error(`This scrub is already discarded and can't be reset.`)
    }
  }

  commit(undoable: boolean = true): void {
    const {_state: state} = this

    if (state.type === 'Captured') {
      // Saaz consumes the preview even when final write validation fails.
      this._state = {type: 'Discarded'}
      try {
        state.transaction.commit(undoable)
        this._state = {type: 'Committed'}
      } finally {
        state.flagsTransaction.discard()
      }
    } else if (state.type === 'Ready') {
      console.warn(`Scrub is empty. Nothing to commit.`)
      return
    } else if (state.type === 'Committed') {
      throw new Error(`This scrub is already committed.`)
    } else {
      throw new Error(`This scrub is already discarded and can't be comitted.`)
    }
  }

  capture(fn: (api: IScrubApi) => void): void {
    if (this._state.type === 'Ready' || this._state.type === 'Captured') {
      try {
        this._state = {
          type: 'Captured',
          ...this._capture(
            fn,
            this._state.type === 'Captured' ? this._state : undefined,
          ),
        }
      } catch (err) {
        this._state = {type: 'Discarded'}
        // 原实现只提示"回调抛错了"但不带原始错误,排查时无从得知根因
        console.error(
          `This scrub's callback threw an error. We're undo-ing all of the changes made by this scrub, and marking it as discarded. Original error:`,
          err,
        )
        throw err
      }
    } else {
      if (this._state.type === 'Committed') {
        throw new Error(
          `This scrub is already committed and cannot capture again. ` +
            `If you wish to capture more, you can start a new studio.scrub() or do so before scrub.commit()`,
        )
      } else {
        throw new Error(
          `This scrub is already discarded and cannot capture again. ` +
            `If you wish to capture more, you can start a new studio.scrub() or do so before scrub.discard()`,
        )
      }
    }
  }

  private _capture(
    fn: (api: IScrubApi) => void,
    existingTransactions?: {
      transaction: CommitOrDiscardOrRecapture
      flagsTransaction: CommitOrDiscardOrRecapture
    },
  ): {
    transaction: CommitOrDiscardOrRecapture
    flagsTransaction: CommitOrDiscardOrRecapture
  } {
    const sets: Array<Pointer<$FixMe>> = []
    let transaction = existingTransactions?.transaction
    try {
      transaction = this._studio.tempTransaction((transactionApi) => {
        let running = true

        const api: IScrubApi = {
          set: (pointer, value) => {
            if (!running) {
              throw new Error(
                `You seem to have called the scrub api after scrub.capture()`,
              )
            }

            const {root, path} = getPointerParts(pointer)

            if (!isSheetObject(root)) {
              throw new Error(
                `We can only scrub props of Sheet Objects for now`,
              )
            }

            transactionApi.set(pointer, value)
            sets.push(pointer as Pointer<$FixMe>)
          },
        }

        try {
          fn(api)
        } finally {
          running = false
        }
      }, transaction)

      const flagsTransaction = this._studio.tempTransaction(
        ({stateEditors}) => {
          sets.forEach((pointer) => {
            const {root, path} = getPointerParts(pointer)
            if (!isSheetObject(root)) {
              return
            }

            const defaultValueOfProp =
              root.template.getDefaultsAtPointer(pointer)

            forEachPropDeep(
              defaultValueOfProp,
              (val, pathToProp) => {
                stateEditors.studio.ephemeral.projects.stateByProjectId.stateBySheetId.stateByObjectKey.propsBeingScrubbed.flag(
                  {...root.address, pathToProp},
                )
              },
              path,
            )
          })
        },
        existingTransactions?.flagsTransaction,
      )

      return {transaction, flagsTransaction}
    } catch (error) {
      // Recapture reuses both handles. If flag setup fails on the first
      // capture, only the newly installed property preview exists.
      try {
        transaction?.discard()
      } finally {
        existingTransactions?.flagsTransaction.discard()
      }
      throw error
    }
  }

  discard(): void {
    const {_state: state} = this

    if (state.type === 'Captured' || state.type === 'Ready') {
      if (state.type === 'Captured') {
        state.transaction.discard()
        state.flagsTransaction.discard()
      }
      this._state = {type: 'Discarded'}
    } else if (state.type === 'Committed') {
      throw new Error(`This scrub is already committed and can't be discarded.`)
    } else {
      throw new Error(`This scrub is already discarded`)
    }
  }
}
