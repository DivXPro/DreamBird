import React from 'react'
import ReactDOM from 'react-dom/client'
import {getProject} from '@dreamerbird/core'
import {startWorkbench} from '@dreamerbird/workbench/animation'
import {Scene} from './Scene'
/**
 * This is a basic example of using Theatre.js for manipulating the DOM.
 */

void startWorkbench()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <Scene project={getProject('Sample project')} />,
)
