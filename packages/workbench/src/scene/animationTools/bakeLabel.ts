import {getLanguage} from '@dreamerbird/workbench/i18n'

export const local = (zh: string, en: string) =>
  getLanguage().startsWith('zh') ? zh : en

export const bakeLabel = () => local('烘焙动画', 'Baked animation')
