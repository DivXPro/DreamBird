import React from 'react'
import ReactDOM from 'react-dom'
import {startStudio} from '@dreamerbird/studio/animation'
import {getProject, getStudio} from '@dreamerbird/core'
import {Scene} from './App/Scene'

void startStudio().then(async () => {
  await getStudio()
  ReactDOM.render(
    <Scene project={getProject('Sample project')} />,
    document.getElementById('root')!,
  )
})
