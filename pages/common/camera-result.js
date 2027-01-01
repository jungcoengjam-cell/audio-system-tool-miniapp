const { getCameraMountLabel, getCameraMountType } = require('../../utils/camera-fov')
const { buildCameraPresentation, getPresentedMinimumDistanceMeters } = require('./camera-presentation')

function formatNumber(value) {
  return Number(value).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
}

function buildCalculationProcess(result, previousPlaneText = false) {
  const presentation = result.presentation || {}
  const presentedDistanceMeters = getPresentedMinimumDistanceMeters(result)
  const presentedDistanceText = presentation.distanceText || `${presentedDistanceMeters} m`
  const presentedHeightText = presentation.heightText || String(result.cameraHeightMeters)
  const presentedPitchLabel = presentation.pitchLabel || result.aimText || '未校核'
  if (result.framingVersion === 2) {
    const plane = result.sceneMode === 'plane' && !previousPlaneText
      && presentation.statusKind !== 'legacy-snapshot'
    return {
      rows: [
        { title: '确定真实目标边界', formula: plane
          ? '目标平面边界保持输入值，投影目标各角点到相机取景截面'
          : '场地纵深保持输入值，投影目标各角点到相机取景截面',
          substitution: `宽 ${result.widthMeters} m，${result.sceneMode === 'ground' ? `纵深 ${result.depthMeters} m` : `高 ${result.heightMeters} m`}`,
          value: '使用镜头中心与俯仰基底' },
        { title: '加入取景余量', formula: '投影包络总宽、总高分别 × (1 + 余量)，两侧均分',
          substitution: `1 + ${result.marginPercent}%`, value: `每侧 ${result.marginPercent / 2}%` },
        { title: plane ? '求解目标面水平距离' : '求解前沿退距',
          formula: result.horizontalOnly ? '扩张后的水平投影包络不超过镜头水平视场角'
            : '扩张后的水平、垂直投影包络同时位于镜头视场角内',
          substitution: (presentation.statusKind === 'legacy-snapshot' ? '' : `镜头高 ${presentedHeightText} m，${presentedPitchLabel}；`)
            + `水平 ${result.horizontalFov}°${result.horizontalOnly ? '；垂直未校核' : `，垂直 ${result.verticalFov}°`}`,
          value: presentedDistanceText },
      ],
      conclusion: presentation.statusText || (result.horizontalOnly ? `仅水平参考 ${presentedDistanceMeters} m，垂直覆盖未校核。`
        : `相机坐标下双轴包络校核通过，理论最小前沿退距 ${presentedDistanceMeters} m；场地纵深未增加。`),
      visual: { horizontalBarPercent: 100, verticalBarPercent: result.horizontalOnly ? 0 : 100,
        limitingDistanceMeters: formatNumber(presentedDistanceMeters), limitingAxisLabel: result.distanceConstraintText,
        hasDepthMargin: false, depthMarginMeters: 0 },
    }
  }
  const rows = [
    {
      title: '加入构图余量',
      formula: '有效宽度 = 原宽度 × (1 + 余量)',
      substitution: `${result.widthMeters} × (1 + ${result.marginPercent}%)`,
      value: `${result.effectiveWidthMeters} m`,
    },
    {
      title: '计算水平最低距离',
      formula: 'Dₕ = 有效宽度 ÷ [2 × tan(水平视场角 ÷ 2)]',
      substitution: `${result.effectiveWidthMeters} ÷ [2 × tan(${result.horizontalFov}° ÷ 2)]`,
      value: `${result.horizontalMinimumDistanceMeters} m`,
    },
  ]

  if (!result.horizontalOnly) {
    rows.push({
      title: '满足水平约束后校核垂直距离',
      formula: '从水平最低距离起求解：垂直包络角 ≤ 镜头垂直视场角',
      substitution: result.sceneMode === 'ground'
        ? `镜头高 ${result.cameraHeightMeters} m，有效高度 0–${result.effectiveSubjectHeightMeters} m，有效纵深 ${result.effectiveDepthMeters} m，垂直角 ${result.verticalFov}°`
        : `镜头高 ${result.cameraHeightMeters} m，有效上下边界 ${result.effectiveBottomHeightMeters}–${result.effectiveTopHeightMeters} m，垂直角 ${result.verticalFov}°`,
      value: `${formatNumber(result.calculationDistanceMeters)} m`,
    })
  }

  const limitingDistance = result.horizontalOnly
    ? result.horizontalMinimumDistanceMeters
    : result.calculationDistanceMeters
  rows.push(result.sceneMode === 'ground'
    ? {
      title: '换算到实际区域前沿',
      formula: `${result.horizontalOnly ? 'Dₕ' : '满足水平约束的距离'} + 纵深方向构图余量`,
      substitution: `${formatNumber(limitingDistance)} + ${result.depthMarginMeters}`,
      value: presentedDistanceText,
    }
    : {
      title: '确定最终最低距离',
      formula: result.horizontalOnly ? 'D = Dₕ' : '当前模型下双轴覆盖通过的理论最小距离',
      substitution: result.horizontalOnly
        ? `${result.horizontalMinimumDistanceMeters}`
        : formatNumber(limitingDistance),
      value: `${presentedDistanceMeters} m`,
    })

  const barMaximum = Math.max(limitingDistance, 0.01)
  return {
    rows,
    conclusion: presentation.statusText || (result.horizontalOnly
      ? `当前只能确认水平方向至少需要 ${presentedDistanceMeters} m；垂直覆盖仍需说明书参数或样机画面确认。`
      : `当前独立水平/垂直视场角模型下，理论最小距离为 ${presentedDistanceMeters} m；两轴校核通过。`),
    visual: {
      horizontalBarPercent: Math.max(12, Math.round(result.horizontalMinimumDistanceMeters / barMaximum * 100)),
      verticalBarPercent: result.horizontalOnly
        ? 0
        : Math.max(12, Math.round(result.verticalMinimumDistanceMeters / barMaximum * 100)),
      limitingDistanceMeters: formatNumber(limitingDistance),
      limitingAxisLabel: result.horizontalOnly
        ? '仅水平约束'
        : result.distanceConstraintText,
      hasDepthMargin: result.sceneMode === 'ground' && result.depthMarginMeters > 0,
      depthMarginMeters: result.depthMarginMeters || 0,
    },
  }
}

function addCameraDisplayMetadata(result, { sceneMode, heightMode, opticsSourceLabel, isWide = false }, presentation) {
  const ground = sceneMode === 'ground'
  Object.assign(result, {
    heightMode,
    presentation,
    presentedMinimumDistanceMeters: presentation.distanceMeters,
    presentationStatusText: presentation.statusText,
    presentationStatusKind: presentation.statusKind,
    presentationHeightText: presentation.heightDisplayText,
    presentationAimText: presentation.aimValue,
    presentationPitchLabel: presentation.pitchLabel,
    presentationDistanceText: presentation.distanceText,
    heightDisplayLabel: presentation.statusKind === 'display-unverified'
      ? '镜头中心高度（未通过展示校核）'
      : heightMode === 'fixed'
      ? (result.horizontalOnly ? '已有镜头中心高度 · 仅水平参考' : '已有镜头中心高度')
      : (result.horizontalOnly ? '建议镜头中心高度 · 仅水平参考' : '建议镜头中心高度'),
    heightBasisDisplay: heightMode === 'fixed'
      ? '沿用已填写高度'
      : ground ? '最高点 + 0.5 m，且不低于 1.5 m' : '与目标中心等高',
    distanceStartLabel: '镜头中心',
    distanceEndLabel: ground ? '拍摄区前沿' : '目标平面',
    distanceReferenceText: ground ? '镜头中心至拍摄区实际前沿（水平）' : '镜头中心至目标平面（水平）',
    resultNatureText: result.horizontalOnly
      ? '仅为水平方向参考距离；垂直覆盖尚未校核。'
      : result.framingVersion === 2
        ? presentation.recommendationAllowed
          ? '按理想镜头模型在相机坐标下校核目标各角点及取景余量的理论最小距离；未计遮挡和镜头畸变。'
          : '当前展示组合未通过双轴包络校核，不形成安装建议。'
        : '按历史独立水平与垂直视场角模型估算；未按当前 v2 三维双轴规则核验，且未计遮挡。',
    opticsIntegrityText: result.horizontalOnly
      ? `${opticsSourceLabel}水平角 ${formatNumber(result.horizontalFov)}°；垂直角未提供`
      : `${opticsSourceLabel}水平角 ${formatNumber(result.horizontalFov)}° / 垂直角 ${formatNumber(result.verticalFov)}°；参数完整`,
    isWideEndpoint: isWide,
    ...(ground ? {} : {
      targetTopHeightDisplay: formatNumber(Number(result.bottomHeightMeters) + Number(result.heightMeters)),
    }),
  })
}

function addCameraMountGuidance(result) {
  const presentedAimValue = result.presentation?.aimValue || result.aimText
  if (result.presentation?.statusKind === 'horizontal-reference') {
    result.requiresInitialAim = true
    result.aimValue = '未校核'
    result.aimLabel = '初始俯仰（仅水平参考）'
    result.mountGuidanceText = '说明书未提供垂直视场角，初始俯仰未校核；当前结果不得作为完整安装建议。'
    return result
  }
  if (result.mountType === 'ptz') {
    result.requiresInitialAim = false
    result.aimValue = '现场可调'
    result.aimLabel = '机械云台水平与俯仰'
    result.mountGuidanceText = '机械云台可在现场调整水平与俯仰；示意角度不作为固定安装要求。'
    return result
  }
  if (result.mountType === 'unspecified') {
    result.requiresInitialAim = false
    result.aimValue = '待现场确认'
    result.aimLabel = '安装方式待确认'
    result.mountGuidanceText = '安装结构待现场确认；暂不判断是否可转向或需要固定初始角度。'
    return result
  }
  if (result.presentation?.statusKind === 'display-unverified') {
    result.requiresInitialAim = true
    result.aimValue = presentedAimValue || '未通过展示精度校核'
    result.aimLabel = '俯仰参考（未通过展示校核）'
    result.mountGuidanceText = `当前展示的距离、高度与俯仰组合未通过双轴包络校核；不得作为安装建议。${result.mountType === 'eptz' ? '电子云台不能替代物理转向。' : '安装前需结合现场结构与样机画面复核。'}`
    return result
  }
  result.requiresInitialAim = true
  result.aimValue = presentedAimValue
  result.aimLabel = '固定安装初始俯仰角参考'
  result.mountGuidanceText = result.mountType === 'eptz'
    ? `电子云台为固定安装，初始俯仰参考 ${presentedAimValue}；安装时需现场调整本体朝向并用实际画面复核，电子裁切不能替代物理转向。`
    : `固定式/枪机初始俯仰参考 ${presentedAimValue}；安装时需现场调整本体朝向并用实际画面复核。`
  return result
}

function decorateCameraResult(result, camera, fov, { viewIndex, sceneMode, heightMode, fixedCameraHeightText },
  presentation = buildCameraPresentation(result, { heightMode, fixedCameraHeightText })) {
  const mountType = getCameraMountType(camera, viewIndex)
  result.displayModel = camera.model
  result.displayView = fov.view.label
  result.sourceText = `${camera.source}｜参数页 ${camera.sourcePages}`
  result.sourceNote = [camera.note, result.horizontalOnly
    ? '本结果仅使用说明书水平视场角，不推算垂直角，不能作为完整安装距离。'
    : ''].filter(Boolean).join(' ')
  result.endpointLabel = fov.endpointLabel
  result.mountType = mountType
  result.mountLabel = getCameraMountLabel(camera, viewIndex)
  result.requiresInitialAim = mountType !== 'ptz'
  const opticsSourceLabel = '厂家'
  const isWide = Number(fov.view.hTele) > 0
  result.distanceMeaning = result.horizontalOnly
    ? '水平拍全目标宽度所需最低距离（非完整安装距离）'
    : '当前模型下理论最小距离'
  addCameraDisplayMetadata(result, { sceneMode, heightMode, opticsSourceLabel, isWide }, presentation)
  result.heightSummary = `${result.presentation?.recommendationAllowed ? '建议' : '参考'}镜头中心高 ${result.presentationHeightText}`
  if (result.presentation?.statusKind === 'display-unverified') {
    result.distanceMeaning = '展示精度范围内未通过双轴校核，不形成安装建议'
  }
  addCameraMountGuidance(result)
  result.endpointExplanation = result.presentation?.statusKind === 'display-unverified'
    ? '展示的距离、高度与俯仰组合未通过当前双轴包络校核；请勿据此安装。'
    : result.horizontalOnly
    ? '说明书缺少垂直视场角；当前只能确认水平方向能否拍全，无法确认目标上下边界是否入画。'
    : isWide
      ? '安装点位统一按广角端计算，确保能够拍全目标区域；长焦端参数仅在产品资料库中保留，用于查阅特写能力。'
      : '该结果按资料库中的当前固定或广角端视场角计算。'
  const calculationProcess = buildCalculationProcess(result)
  result.calculationRows = calculationProcess.rows
  result.calculationConclusion = calculationProcess.conclusion
  result.calculationVisual = calculationProcess.visual
}

function buildCameraResultText(result, { legacyPlaneCalculationText = false } = {}) {
  const presentation = result.presentation || {}
  const legacy = presentation.statusKind === 'legacy-snapshot'
  const presentedDistanceMeters = result.presentedMinimumDistanceMeters ?? getPresentedMinimumDistanceMeters(result)
  const presentedDistanceText = presentation.distanceText || `${presentedDistanceMeters} m`
  const presentedHeightText = presentation.heightDisplayText || `${result.cameraHeightMeters} m`
  const presentedAimText = presentation.aimValue || result.aimValue || result.aimText || '未校核'
  const calculationRows = legacyPlaneCalculationText
    ? buildCalculationProcess(result, true).rows
    : result.calculationRows
  const sceneRows = result.sceneMode === 'ground'
    ? [
      `拍摄区域：宽 ${result.widthMeters} m × 纵深 ${result.depthMeters} m；人物最高 ${result.subjectHeightMeters} m`,
      `摄像机距区域前沿：${presentedDistanceText}`,
      `摄像机距区域中心：${result.distanceToCenterMeters} m`,
    ]
    : [
      `目标平面：宽 ${result.widthMeters} m × 高 ${result.heightMeters} m；底边离地 ${result.bottomHeightMeters} m`,
      `摄像机距目标平面：${presentedDistanceText}`,
      result.horizontalOnly
        ? `${result.framingVersion === 2 ? '镜头法向截面水平宽度' : '理论水平画面宽度'}：${result.frameWidthMeters} m；垂直范围未校核`
        : `${result.framingVersion === 2 ? '镜头法向取景截面' : '理论画面范围'}：宽 ${result.frameWidthMeters} m × 高 ${result.frameHeightMeters} m`,
    ]
  return [
    `摄像机安装反算｜${result.sceneLabel}`,
    legacy
      ? `结果性质：${result.horizontalOnly ? '仅水平覆盖预估，非完整安装距离' : '当前模型双轴校核通过的理论最小距离'}`
      : `结果性质：${result.resultNatureText || (result.horizontalOnly ? '仅水平覆盖预估，非完整安装距离' : '历史参考值，未按当前展示组合校核')}`,
    `摄像机：${result.displayModel}｜${result.displayView}｜${result.endpointLabel}`,
    `镜头端点说明：${result.endpointExplanation}`,
    ...sceneRows,
    `${result.heightDisplayLabel}：${presentedHeightText}（${result.heightBasis}）`,
    ...(legacy ? [] : [`${result.aimLabel || '俯仰参考'}：${presentedAimText}`]),
    `安装结构：${result.mountLabel}`,
    `取景方式：${result.mountGuidanceText}`,
    `构图余量：${result.marginPercent}%`,
    `镜头视场角：水平 ${result.horizontalFov}°｜垂直 ${result.horizontalOnly ? '说明书未提供' : `${result.verticalFov}°`}`,
    `目标最低所需视场角：水平 ${result.requiredHorizontalFov}°${result.horizontalOnly ? '｜垂直未校核' : `｜垂直 ${result.requiredVerticalFov}°`}`,
    `距离判定：${result.distanceConstraintText}`,
    '计算过程：',
    ...calculationRows.map((row, index) => `${index + 1}. ${row.title}：${row.formula}；代入 ${row.substitution}；结果 ${row.value}`),
    `计算结论：${result.calculationConclusion}`,
    ...(legacy ? [] : [`展示状态：${presentation.statusText || result.presentationStatusText || '未校核'}`]),
    `资料来源：${result.sourceText}`,
    `注：${result.horizontalOnly ? '当前仅校核水平覆盖；' : result.framingVersion === 2 ? '使用理想镜头的相机坐标包络；' : '独立水平/垂直视场角二维校核；'}未计遮挡和镜头畸变，最终安装应通过样机画面复核。`,
  ].join('\n')
}

module.exports = { decorateCameraResult, buildCameraResultText, formatNumber }
