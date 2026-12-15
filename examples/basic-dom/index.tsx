import React from 'react'
import ReactDOM from 'react-dom/client'
import theatre, {getProject} from '@dreamerbird/core'
import {startWorkbench} from '@dreamerbird/workbench/animation'
import {Scene} from './Scene'

void startWorkbench()
  // render only once the studio has attached, so Scene can use getWorkbenchSync()
  .then(() => theatre.getWorkbench())
  .then(() => {
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <Scene project={getProject('Sample project')} />,
    )
  })
