import type {ElementType} from 'react'
import React from 'react'
import Item from './Item'
import type {$FixMe} from '@dreamerbird/core/types/public'
import styled from 'styled-components'
import {transparentize} from 'polished'
import {pointerEventsAutoInNormalMode} from '@dreamerbird/workbench/css'

const minWidth = 190

const SHOW_OPTIONAL_MENU_TITLE = true

const MenuContainer = styled.ul`
  position: absolute;
  min-width: ${minWidth}px;
  z-index: 10000;
  /* background: ${transparentize(0.4, '#000000')};
  backdrop-filter: blur(8px) saturate(300%) contrast(65%) brightness(70%); */

  background: var(--theatre-ui-raised, rgb(45 55 66 / 75%));
  backdrop-filter: blur(8px) brightness(70%);
  // 同值兜底:菜单可能被外层应用(如 playground)在自己的 React 树里渲染,
  // portal 落在主文档,studio 的 --theatre-* 令牌(定义在 shadow DOM
  // :host 上)在那里不存在——不带兜底会回落到文档默认字体/黑色文字
  color: var(--theatre-text-primary, #ffffff);
  font-family: var(
    --theatre-font-family,
    -apple-system,
    BlinkMacSystemFont,
    'Segoe WPC',
    'Segoe Editor',
    HelveticaNeue-Light,
    Ubuntu,
    'Droid Sans',
    sans-serif
  );
  font-size: var(--theatre-font-size, 11px);
  border: 0.5px solid var(--theatre-ui-border, #6262622c);
  box-sizing: border-box;
  box-shadow: ${transparentize(0.75, '#000000')} 0px 4px 20px;
  list-style-type: none;
  padding: 0;
  margin: 0;
  cursor: default;
  ${pointerEventsAutoInNormalMode};
  border-radius: 4px;
`

const MenuTitle = styled.div`
  padding: 8px 10px 6px;
  position: relative;

  color: var(--theatre-ui-secondary, #d1d1d1);
  font-size: 10px;
  font-weight: 500;

  /* &:after {
    // a horizontal line, taking up no space, with 4px padding on each side
    content: '';
    display: block;
    height: 1px;
    background: #6262622c;
    position: absolute;
    left: 4px;
    right: 4px;
    bottom: 0px;
  } */
`

type MenuItem =
  | {
      type?: 'normal'
      label: string | ElementType
      callback?: (e: React.MouseEvent) => void
      enabled?: boolean
      // subs?: Item[]
    }
  | {type: 'separator'}

const BaseMenu: React.FC<{
  items: MenuItem[]
  ref?: $FixMe
  displayName?: React.ReactNode
  onRequestClose: () => void
}> = React.forwardRef((props, ref: $FixMe) => {
  return (
    <MenuContainer ref={ref}>
      {SHOW_OPTIONAL_MENU_TITLE && props.displayName ? (
        <MenuTitle>{props.displayName}</MenuTitle>
      ) : null}
      {props.items.map((item, i) =>
        item.type === 'separator' ? (
          <Separator key={`item-${i}`} />
        ) : (
          <Item
            key={`item-${i}`}
            label={item.label}
            enabled={item.enabled === false ? false : true}
            onClick={(e) => {
              if (item.callback) {
                item.callback(e)
              }
              props.onRequestClose()
            }}
          />
        ),
      )}
    </MenuContainer>
  )
})

const Separator = styled.div`
  height: 1px;
  margin: 2px 8px;
  background: var(--theatre-ui-border, #6262622c);
`

export default BaseMenu
