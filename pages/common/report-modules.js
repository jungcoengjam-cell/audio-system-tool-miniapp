// 工具和项目报告共用同一套绘图代码。保留字面量路径，按当前工具加载。
module.exports = {
  limiter: () => require('../limiter/limiter-report'),
  gainStructure: () => require('./gain-report'),
  spl: () => require('../spl/spl-report'),
  cable: () => require('../cable/cable-report'),
  camera: () => require('./camera-report'),
  cameraResult: () => require('./camera-result'),
  ledScreen: () => require('./led-report'),
  lighting: () => require('./layout-renderer'),
  layoutStorage: () => require('./layout-storage'),
}
