/* eslint-disable import/no-extraneous-dependencies */
/* eslint-disable no-restricted-syntax */
import {registerStudio} from '@dreamerbird/workbench/registration'
registerStudio()
import type {SheetId} from '@dreamerbird/core'
import {getProject} from '@dreamerbird/core'
import {privateAPI} from '@dreamerbird/core/privateAPIs'
import type {ProjectState_Historic} from '@dreamerbird/core/types/private/core'
import type {SheetState_Historic} from '@dreamerbird/core/types/private/core'
import * as t from '@dreamerbird/core/propTypes'
import getWorkbench from '@dreamerbird/workbench/getWorkbench'
import {getCoreTicker} from '@dreamerbird/core/coreTicker'
import {globals} from '@dreamerbird/core/globals'
import theatre from '@dreamerbird/core'

const defaultProps = {
  position: {
    x: 0,
    y: 0,
    z: 0,
  },
  color: t.rgba(),
  deeply: {
    nested: {
      checkbox: true,
    },
  },
}

let lastProjectN = 0

const studio = getWorkbench()!
void theatre.init({workbench: true, usePersistentStorage: false})

export async function setupTestSheet(sheetState: SheetState_Historic) {
  const projectState: ProjectState_Historic = {
    definitionVersion: globals.currentProjectStateDefinitionVersion,
    sheetsById: {
      ['Sheet' as SheetId]: sheetState,
    },
    revisionHistory: [],
  }
  const project = getProject('Test Project ' + lastProjectN++, {
    state: projectState,
  })

  const ticker = getCoreTicker()

  ticker.tick()
  await project.ready
  const sheetPublicAPI = project.sheet('Sheet')
  const objPublicAPI = sheetPublicAPI.object('obj', defaultProps)

  const obj = privateAPI(objPublicAPI)

  return {
    obj,
    objPublicAPI,
    sheet: privateAPI(sheetPublicAPI),
    project,
    ticker,
    studio,
  }
}
