import React, {useLayoutEffect, useState} from 'react'
import {useT} from '@dreamerbird/workbench/i18n'
import type {ISheet} from '@dreamerbird/core'
import {Vector3, type Bone, type Camera, type Object3D} from 'three'
import {Eyedropper} from '@phosphor-icons/react'
import {beginInteraction} from '../interaction'
import {Button} from '../ui/controls'
import {getPlacementInstanceForObject} from '../PlacementManager'
import {isBoneMask} from './boneMask'
import type {AnimationStrip} from './model'
import {commitAnimationStripBlend, type AnimationTracksObject} from './storage'

// Render editor-only handles outside WebGL so captures and picking stay clean.
// The viewport publishes projections only while the custom-mask panel is open.
type View = {
  host: HTMLElement
  invalidate: () => void
  project?: (camera: Camera) => void
  close?: () => void
}
const views = new WeakMap<ISheet, View>()
export function registerBoneMaskView(sheet: ISheet, view: View) {
  views.set(sheet, view)
  return () => {
    if (views.get(sheet) !== view) return
    views.delete(sheet)
    view.close?.()
  }
}

export function BoneMaskOverlay({
  object,
  strip,
  readOnly,
  onMask,
}: {
  object: AnimationTracksObject
  strip: AnimationStrip
  readOnly: boolean
  onMask?: (mask: {weights: Record<string, number>}) => void
}) {
  const t = useT()
  const [active, setActive] = useState<string>()
  const instance = getPlacementInstanceForObject(object)?.instance
  const enabled = active === strip.id && !readOnly
  useLayoutEffect(() => {
    const view = views.get(object.sheet)
    if (!view || !enabled || !instance) return
    const weights = typeof strip.mask === 'object' ? strip.mask.weights : {}
    const close = () => setActive(undefined)
    const lease = beginInteraction({
      tool: 'animation.mask.pick',
      region: 'viewport',
      cancel: close,
    })
    if (!lease) return close()
    const layer = drawMask(view.host, instance, weights, (name) => {
      const mask = {
        weights: {
          ...weights,
          [name]: Object.hasOwn(weights, name) && weights[name]! > 0 ? 0 : 1,
        },
      }
      if (isBoneMask(mask)) {
        if (onMask) onMask(mask)
        else commitAnimationStripBlend(object, strip, {mask})
      }
    })
    view.project = layer.project
    view.close = close
    view.invalidate()
    return () => {
      lease.end()
      layer.dispose()
      if (view.project === layer.project) {
        view.project = undefined
        view.close = undefined
      }
    }
  }, [object, strip, enabled, instance, onMask])
  if (!instance || !views.has(object.sheet)) return null
  return (
    <Button
      disabled={readOnly}
      aria-label={t('pg.strips.pickMask')}
      title={t('pg.strips.pickMask')}
      data-mask-picker=""
      aria-pressed={enabled}
      onClick={() => setActive(enabled ? undefined : strip.id)}
    >
      <Eyedropper size={16} aria-hidden />
    </Button>
  )
}

function drawMask(
  host: HTMLElement,
  instance: Object3D,
  weights: Record<string, number>,
  toggle: (name: string) => void,
) {
  const svg = <T extends keyof SVGElementTagNameMap>(name: T) =>
    document.createElementNS('http://www.w3.org/2000/svg', name)
  const layer = svg('svg')
  layer.setAttribute('data-bone-mask-overlay', '')
  layer.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:hidden'
  host.appendChild(layer)
  const points = new Map<Object3D, Vector3>()
  const handles: Array<{
    bone: Object3D
    point: Vector3
    circle: SVGCircleElement
    link: SVGLineElement
  }> = []
  instance.traverse((bone) => {
    if (
      !(bone as Bone).isBone ||
      !bone.name.trim() ||
      ['constructor', '__proto__', 'prototype'].includes(bone.name)
    )
      return
    const point = new Vector3()
    points.set(bone, point)
    const w = Object.hasOwn(weights, bone.name) ? weights[bone.name]! : 0
    const link = svg('line')
    link.setAttribute('stroke', w > 0 ? '#a5e5d2' : '#838a92')
    link.setAttribute('stroke-width', String(1.5 + w * 2))
    link.setAttribute('stroke-opacity', String(0.5 + 0.5 * w))
    layer.prepend(link)
    const circle = svg('circle')
    circle.setAttribute('data-mask-bone', bone.name)
    circle.setAttribute('r', w > 0 ? '5' : '4')
    circle.setAttribute('fill', w > 0 ? '#a5e5d2' : '#36393e')
    circle.setAttribute('fill-opacity', String(w > 0 ? 0.35 + 0.65 * w : 0.9))
    circle.setAttribute('stroke', w > 0 ? '#163b34' : '#d3dadc')
    circle.style.cssText = 'pointer-events:all;cursor:pointer;touch-action:none'
    const title = svg('title')
    title.textContent = bone.name + ' · ' + Math.round(w * 100) + '%'
    circle.append(title)
    circle.onpointerdown = (event) => event.stopPropagation()
    circle.onclick = (event) => {
      event.stopPropagation()
      toggle(bone.name)
    }
    layer.appendChild(circle)
    handles.push({bone, point, circle, link})
  })
  return {
    project(camera: Camera) {
      instance.updateWorldMatrix(true, true)
      camera.updateWorldMatrix(true, false)
      const width = host.clientWidth,
        height = host.clientHeight
      for (const {bone, point, circle, link} of handles) {
        point.setFromMatrixPosition(bone.matrixWorld).project(camera)
        point.x = ((1 + point.x) * width) / 2
        point.y = ((1 - point.y) * height) / 2
        const visible = Math.abs(point.z) <= 1 && instance.visible
        circle.style.display = visible ? '' : 'none'
        const parent = bone.parent && points.get(bone.parent)
        link.style.display =
          visible && parent && Math.abs(parent.z) <= 1 ? '' : 'none'
        if (!visible) continue
        circle.setAttribute('cx', String(point.x))
        circle.setAttribute('cy', String(point.y))
        if (!parent) continue
        link.setAttribute('x1', String(parent.x))
        link.setAttribute('y1', String(parent.y))
        link.setAttribute('x2', String(point.x))
        link.setAttribute('y2', String(point.y))
      }
    },
    dispose: () => layer.remove(),
  }
}
