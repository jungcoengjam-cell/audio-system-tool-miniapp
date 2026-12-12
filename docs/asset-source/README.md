# 小程序图片源文件

`project.config.json` 已排除 `docs/` 目录。此处的原图和备份仅供维护、校对和回退使用，离线展示使用包内图片。

## 控制协议现场照片

原始 JPEG 逐字节保存在 `control-protocol/`。包内同名预览图按比例缩至长边 1152 像素，使用 mozjpeg 质量 78 编码，未裁剪。放大核对细小字样时可查阅下列原图。

| 原图 | 原始像素 | 原图字节 | 包内预览 | 预览字节 |
| --- | --- | ---: | --- | ---: |
| [Kylin K100R](control-protocol/kylin-k100r-reference.jpg) | 1920 × 1080 | 175314 | [1152 × 648](../../pages/control-protocol/assets/kylin-k100r-reference.jpg) | 72292 |
| [电源柜](control-protocol/power-cabinet-reference.jpg) | 1280 × 842 | 184384 | [1152 × 758](../../pages/control-protocol/assets/power-cabinet-reference.jpg) | 63454 |
| [SmartPLC F300](control-protocol/smartplc-f300-reference.jpg) | 1080 × 1920 | 145839 | [648 × 1152](../../pages/control-protocol/assets/smartplc-f300-reference.jpg) | 51146 |
| 合计 | | 505537 | | 186892 |

[协议目录](../../pages/control-protocol/catalog.js) 中的 `photo.archivedSha256` 和 `visualCheck` 对应原图，`photo.sha256` 对应包内预览图。照片来源及原始拍摄信息随原图保留。

## 无损 WebP 试用

`png/` 和 `webp/` 按项目相对路径分别保存 23 张 PNG 备份和对应的无损 WebP，包括 10 张工具图标、1 张灯具图集和 12 张接线助手图片。转换时逐张解码比对了尺寸和 RGBA 像素，包含透明区域。

运行目录保留 PNG。23 张 PNG 合计 448818 字节，转为无损 WebP 后合计 383610 字节。微信开发者工具在此次预览中漏掉了独立的 WebP 文件，即使按文件名逐个指定，体积也没有增加。独立试验版用 Base64 内嵌 WebP，供真机检查工具图标、灯具缩略图和接线图导出。内嵌后的体积超过 PNG。

修改图片后运行 `node tests/release-check.js`。重新预览时需核对主包与接线分包体积，并检查真机显示和导出。

## 图标制作素材

`cutout-inputs/` 保留 [图标生成脚本](../../tests/generate-tool-cutouts.js) 使用的四张 JPEG 素材。
