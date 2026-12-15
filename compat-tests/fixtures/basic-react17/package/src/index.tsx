import React from 'react'
import ReactDOM from 'react-dom'
import {startWorkbench} from '@dreamerbird/workbench/animation'
import {getProject, getWorkbench} from '@dreamerbird/core'
import {Scene} from './App/Scene'

void startWorkbench().then(async () => {
  await getWorkbench()
  ReactDOM.render(
    <Scene project={getProject('Sample project')} />,
    document.getElementById('root')!,
  )
})
