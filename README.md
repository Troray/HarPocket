# HarPocket

简体中文 | [English](README.en.md)

**HarPocket** 是一款轻量级、注重隐私的跨浏览器抓包扩展，支持 **Firefox** 与 **Chromium 内核浏览器（Edge / Chrome）**。无需打开开发者工具即可捕获网络请求并导出为标准 **HAR 1.2** 文件。

## 核心特性

- **双端原生抓包引擎**：
  - **Firefox (MV2)**：基于 `webRequest` + `webRequest.filterResponseData()` 静默拦截流式响应体，无调试提示条（同时支持 Firefox for Android 142+）。
  - **Chromium (MV3)**：基于 `chrome.debugger`（CDP `Network` 协议）完整捕获请求头、响应头、重定向链路与响应体，兼容 **Edge、Chrome、360 极速 X、新版 115** 等 Chromium 109+ 内核浏览器。
- **灵活的抓包控制**：
  - 支持录制全部标签页或**仅录制当前标签页**。
  - 支持按需跳过图片/音视频响应体，大幅减小导出文件体积。
- **内置敏感数据脱敏**：
  - 导出前可选自动脱敏常见敏感 Header（`Authorization`、`Cookie`、`Set-Cookie`、`X-API-Key` 等）、Cookie、JWT、URL Query/Fragment 中的凭据以及 JSON/表单常见密钥字段。
- **规范的 HAR 1.2 输出**：
  - 按标签页自动聚合 `pages`，保留失败请求（`_error`）、压缩前后体积，并在超过 50,000 条内存上限时在 `log._droppedEntries` 中留痕。
- **纯本地运行与多语言界面**：
  - 所有数据仅保存在本地，零遥测。
  - 界面支持 **English**、**简体中文**、**繁體中文** 以及深色/浅色主题切换。

## 安装与构建

### 离线加载 / 商店安装
- **Firefox**：通过 Firefox Add-ons (AMO) 安装，或在 `about:debugging` 中加载 `dist/firefox-mv2/manifest.json`。
- **Microsoft Edge / Chromium 内核浏览器（Chrome / 360 / 115 等）**：通过 Microsoft Edge Add-ons 安装，或在扩展管理页（`edge://extensions`、`chrome://extensions` 等）开启开发者模式后加载 `dist/chrome-mv3`（或拖入/解压发布包 `harpocket-*-chromium.zip`）。

### 从源码构建

需要 **Node.js >= 20**。

```bash
npm install

# 类型检查与单元测试
npm run typecheck
npm test

# 构建生产包
npm run build          # -> dist/chrome-mv3/
npm run build:firefox  # -> dist/firefox-mv2/

# 打包发布压缩包
npm run zip            # -> dist/harpocket-2.0.0-chromium.zip
npm run zip:firefox    # -> dist/harpocket-2.0.0-firefox.zip (+ sources.zip)
```

## 目录结构

```text
HarPocket/
├── .github/workflows/   # GitHub Actions CI 工作流
├── public/              # 静态资源 (_locales/, icons/)
├── src/
│   ├── adapters/        # 平台抓包适配器 (Firefox webRequest / Chromium CDP)
│   ├── core/            # 平台无关核心模块 (HAR 1.2 构建、脱敏引擎、下载器与类型)
│   ├── entrypoints/     # WXT 入口 (background, popup, offscreen)
│   └── locales/         # 独立多语言文件 (en.json, zh_Hans.json, zh_Hant.json)
├── tests/               # Vitest 单元测试
├── package.json
├── tsconfig.json
└── wxt.config.ts
```

## 开源协议

[MIT](LICENSE)
