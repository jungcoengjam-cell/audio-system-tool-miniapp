const assert = require('node:assert/strict')
const { createStageGeometry } = require('../pages/common/layout-model')
const { getCanvasTheme, renderStageDiagram } = require('../pages/common/layout-renderer')

function render({ dark = false, ground = true, interactive = true, exportMode = false, labels = true, scale = 1, placementMode, name = 'PAR灯' } = {}) {
  const layout = {
    stageWidthText: '12', stageDepthText: '8', apronDirection: 'bottom',
    internalRods: [{ id: 'rod-1', distance: 4 }], frontRods: [], legacySideRods: [],
    positionsById: { lamp: ground ? { kind: 'ground', x: .45, y: .65 } : { rodId: 'rod-1', t: .45 } },
  }
  const geometry = createStageGeometry(layout, 390, 650)
  const fixture = { id: 'lamp', stableId: 'lamp', groupIndex: 0, name, addressText: labels ? 'A001' : '', checked: true }
  const fills = []; const texts = []; const arcs = []; const rectangles = []; const strokes = []; const paths = []
  let path = []
  let fillStyle = ''
  let strokeStyle = ''
  const ctx = new Proxy({
    setFillStyle(value) { fillStyle = value },
    setStrokeStyle(value) { strokeStyle = value },
    beginPath() { path = [] },
    moveTo(x, y) { path.push([x, y]) },
    lineTo(x, y) { path.push([x, y]) },
    fill() { fills.push(fillStyle); paths.push([fillStyle, path.slice()]) },
    fillRect(...args) { rectangles.push([fillStyle, ...args]) },
    stroke() { strokes.push(strokeStyle) },
    fillText(value) { texts.push(String(value)) },
    arc(...args) { arcs.push(args) },
    measureText(value) { return { width: String(value).length * 7 } },
  }, { get(target, key) { return key in target ? target[key] : () => {} } })
  renderStageDiagram(ctx, {
    layout, geometry, fixtures: [fixture], theme: getCanvasTheme(dark ? 'dark' : 'light'), selectedFixtureId: 'lamp',
  }, {
    view: { s: scale, x: 0, y: 0 }, backgroundWidth: 390 * scale, backgroundHeight: 650 * scale,
    ...(interactive ? { rodHitAreas: [] } : {}), exportMode, placementMode,
  })
  return { fills, texts, arcs, rectangles, strokes, paths }
}

for (const dark of [false, true]) for (const scale of [1, 2]) {
  const edge = dark ? '#ffe0a1' : '#774400'
  const platform = dark ? '#eaa52a' : '#ffc34d'
  for (const labels of [true, false]) {
    const ground = render({ dark, scale, labels })
    assert(ground.fills.includes(edge) && ground.fills.includes(platform), '交互地面灯缺少底座')
    assert(ground.arcs.length >= 2, '选中圈与核对标记应保留')
    if (labels) assert(ground.texts.includes('地面 A001'), '交互地面灯地址前缀错误')
    else assert(!ground.texts.some(text => text.includes('A001')), '隐藏地址时仍显示地址')
    const rod = render({ dark, scale, labels, ground: false })
    assert(!rod.fills.includes(edge) && !rod.fills.includes(platform), '杆灯不应显示落地底座')
  }
  const exported = render({ dark, scale, interactive: false, exportMode: true })
  assert(!exported.fills.includes(edge) && !exported.fills.includes(platform), '导出不应绘制交互底座')
  assert(!exported.texts.includes('地面 A001'), '导出前缀不应改变')
  const shadow = dark ? 'rgba(0,0,0,.25)' : 'rgba(38,56,73,.16)'
  const contact = dark ? 'rgba(0,0,0,.4)' : 'rgba(38,56,73,.22)'
  const seam = dark ? '#33434f' : '#c7d4df'
  const deck = dark ? '#26333e' : '#dce5ed'
  const spatial = render({ dark, scale, ground: false })
  assert(spatial.rectangles.some(([color]) => color === deck), '交互铺面缺失')
  assert(spatial.strokes.includes(seam) && spatial.fills.includes(shadow), '铺面分格或杆灯投影缺失')
  assert(!exported.fills.includes(shadow) && !exported.strokes.includes(seam), '导出不应包含交互铺面和投影')
  const highlighted = render({ dark, scale, placementMode: 'ground' })
  const blue = dark ? '#112b43' : '#e6f3ff'
  const blueTile = dark ? '#163249' : '#dcecff'
  assert(highlighted.rectangles.some(([color]) => color === blue), '地面布置模式缺少蓝色高亮')
  assert(highlighted.rectangles.some(([color]) => color === blueTile), '地面布置模式分格应保留蓝色')
  assert(highlighted.fills.includes(contact) && !highlighted.fills.includes(shadow), '地面灯应使用接触阴影')
  assert(!spatial.fills.includes(contact), '杆灯不应使用地面接触阴影')
  for (const name of ['PAR灯', '切割灯', '影视聚光灯', '摇头灯', '平板柔光灯']) {
    const lamp = render({ dark, scale, name })
    const foot = lamp.paths.find(([color]) => color === edge)?.[1]
    const contactPath = lamp.paths.find(([color]) => color === contact)?.[1]
    assert(foot?.length === 4 && contactPath?.length === 4, `${name} 缺少底座或接触阴影`)
    const top = foot[0][1]; const bottom = foot[2][1]
    const shadowTop = contactPath[0][1]; const shadowBottom = contactPath[2][1]
    const shadowWidth = contactPath[1][0] - contactPath[0][0]
    assert(bottom - top <= 4 * scale, `${name} 底座过厚`)
    assert(shadowTop < bottom && shadowBottom > bottom, `${name} 阴影未贴底座下沿`)
    assert((shadowBottom - shadowTop) / shadowWidth < .35, `${name} 接触阴影过厚`)
    assert(!lamp.fills.includes(shadow), `${name} 不应使用杆灯投影`)
  }
  const cutFoot = render({ dark, scale, name: '切割灯' }).paths.find(([color]) => color === edge)[1]
  const parFoot = render({ dark, scale }).paths.find(([color]) => color === edge)[1]
  assert(cutFoot[0][1] < parFoot[0][1], '切割灯底座应贴合较高的灯体下沿')
}

console.log('地面灯交互底座、地址前缀、缩放、主题及导出隔离通过')
