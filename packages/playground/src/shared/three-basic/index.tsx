import React from 'react'
import ReactDOM from 'react-dom/client'
import {getProject} from '@dreamerbird/core'
import {startStudio} from '@dreamerbird/studio/animation'
import ThreeScene from './ThreeScene'

void startStudio()

ReactDOM.createRoot(document.getElementById('root')!).render(
  <ThreeScene project={getProject('Three Basic')} />,
)
