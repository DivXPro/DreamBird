import React from 'react'
import ReactDOM from 'react-dom/client'
import theatre, {getProject} from '@dreamerbird/core'
import {startStudio} from '@dreamerbird/studio/animation'
import {Scene} from './Scene'

void startStudio()
  // render only once the studio has attached, so Scene can use getStudioSync()
  .then(() => theatre.getStudio())
  .then(() => {
    ReactDOM.createRoot(document.getElementById('root')!).render(
      <Scene project={getProject('Sample project')} />,
    )
  })
