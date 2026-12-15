declare module 'timing-function/lib/UnitBezier' {
  export default class UnitBezier {
    constructor(x1: number, y1: number, x2: number, y2: number)
    solveSimple(progression: number): number
  }
}
