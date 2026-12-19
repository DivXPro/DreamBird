export const modelScaleConfig = {
  mixamoHeightMeters: 1.8,
} as const

/**
 * 场景单位 = 米(2026-10-21 起,替代此前「最长边统一拉成 5 单位」的
 * 归一化约定)。glTF 标准本来就是米,人高 1.8 单位、网格 1 小格 = 1 米,
 * 模型之间保持真实世界的相对大小(车 4.5 / 人 1.8 / 杯子 0.1)。
 * PlacementManager 的 useNormalizedModel 用同一套换算兜底未烘焙来源。
 */
export const SCENE_UNIT_METERS = 1

/**
 * 厘米源判定阈值:最长边超过这个数就按厘米源处理(÷100)。
 * Mixamo 等 FBX 是厘米(人 180),标准 GLB 是米(人 1.8)。取 50 是因为
 * 米制模型最长边到 50(=50 米,一栋楼)在本系统里罕见,而厘米源几乎
 * 都远超(一个人就 180)。猜错的入口(超大道具/建筑)保留手动改缩放。
 */
export const CENTIMETER_SOURCE_THRESHOLD = 50

/** 源尺寸最长边 → 米制换算系数(米源返回 1,厘米源返回 0.01) */
export function metricScaleFactor(maxDim: number): number {
  return maxDim > CENTIMETER_SOURCE_THRESHOLD ? 0.01 : SCENE_UNIT_METERS
}
