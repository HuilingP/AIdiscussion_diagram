# 浏览器扩展加载方式（开发模式）

1. 打开 Chrome/Edge 扩展页面：`chrome://extensions` 或 `edge://extensions`
2. 开启“开发者模式”
3. 选择“加载已解压的扩展程序”
4. 选择目录：`browser-extension/`
5. 确保本地后端已启动：`node backend/ingest-server.js`
6. 打开 ChatGPT / Claude / Gemini 页面开始对话

## 验证采集是否成功

- 观察 `data/events.ndjson` 是否持续追加数据
- 运行 `node backend/build-graph.js data/events.ndjson web/graph.json`
- 打开 `web/index.html` 查看路径图

