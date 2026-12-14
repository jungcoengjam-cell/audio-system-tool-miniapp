const sprites = {
  types: '/assets/lighting/fixture-types.png',
  wash: '/assets/lighting/fixture-wash.png',
  effects: '/assets/lighting/fixture-effects.png',
  fx: '/assets/lighting/fixture-fx.png',
}

const visuals = [
  ['effects', 2, /矩阵|matrix/i],
  ['types', 2, /摇头|扫描|moving/i],
  ['types', 1, /平板|柔光|panel|softlight/i],
  ['types', 0, /成像|聚光|追光|profile|spot/i],
  ['wash', 1, /长条|频闪|天幕|天地排|strobe|bar light/i],
  ['wash', 2, /观众灯|四眼|blinder/i],
  ['effects', 0, /激光|laser/i],
  ['effects', 1, /娱乐|图案|蝴蝶|效果灯|gobo/i],
  ['wash', 0, /帕灯|染色|par灯|\bpar\d*\b|wash/i],
  ['fx', 0, /烟机|烟雾|雾机|干冰|雪花|fog|haze|snow/i],
  ['fx', 1, /泡泡|bubble/i],
  ['fx', 2, /火花|spark/i],
]

function getFixtureProduct(fixture) {
  if (fixture.categoryKey === 'fixture') return fixture
  const model = fixture.fixtureModel || fixture.model
  if (model) return require('../../data/stage-lighting').stageLightingProductIndex.get(model)
}

function getFixtureVisual(fixture) {
  const product = getFixtureProduct(fixture)
  const model = fixture.fixtureModel || fixture.model
  const label = product?.name || [fixture.name, fixture.groupName, model].filter(Boolean).join(' ')
  const [sheet, index] = visuals.find(([, , pattern]) => pattern.test(label)) || ['types', 0]
  return { spriteSrc: sprites[sheet], spriteOffset: `${-index * 100 / 3}%` }
}

module.exports = { getFixtureProduct, getFixtureVisual }
