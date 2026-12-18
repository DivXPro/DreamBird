import type {IProject} from '@dreamerbird/core'
import type StudioStore from '../../StudioStore/StudioStore'
import {protectSharedProject} from '../agent/registry'
import {settleLegacyWrites} from '../agent/pendingWrites'

export async function protectWorkbenchProject(
  project: IProject,
  store: Pick<StudioStore, 'protectProject'>,
  lock: () => Promise<void>,
) {
  // Install both guards synchronously. setReadOnly waits for placements and
  // persistence, during which an already admitted handler might still commit.
  protectSharedProject(project)
  const projectSnapshot = store.protectProject(project.address.projectId)
  await lock()
  await settleLegacyWrites(project)
  return projectSnapshot
}
