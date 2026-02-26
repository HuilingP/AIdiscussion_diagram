# AI 思考路径网状图（MVP）

这是一个跨平台思考路径记录系统的最小可行版本，目标是自动采集你在不同 AI 工具中的对话行为，构建“问题跳转 / 回溯 / 分支”路径图。

当前版本包含：

- 浏览器扩展（ChatGPT / Claude / Gemini 站点采集 + 页面内实时节点可视化浮层）
- 事件接收服务（本地 Node HTTP 服务）
- 路径图构建脚本（基于规则的节点切分与边判定）
- 可视化页面（展示节点与边）
- 相似问题召回（输入新问题，自动匹配并高亮历史路径）
- Cursor 插件（IDE 内打开 Thought Path 面板，实时拉取图谱）
- Cursor 聊天桥接器（自动监听本机 Cursor 转录并写入事件流）

## 目录结构

- `browser-extension/` 浏览器扩展（Manifest V3）
- `backend/` 事件接收与图构建逻辑
- `web/` 网状图查看页面
- `samples/` 示例事件数据

## 快速体验

1. 启动事件接收服务（插件会把事件发到这里）

```bash
node backend/ingest-server.js
```

2. 网页端插件（真正聊天时实时可视化）

- 在浏览器扩展管理页加载 `browser-extension/`
- 打开 ChatGPT / Claude / Gemini 任意聊天页
- 右下角会出现“思考路径插件（实时）”浮层，边聊边更新节点图

3. Cursor IDE 插件（在 IDE 里看同一份图谱）

- 启动 Cursor 聊天桥接器（自动抓取 Cursor 聊天增量）：
  ```bash
  node backend/cursor-transcript-bridge.js ~/.cursor
  ```
- 打开 Cursor 的扩展开发模式并加载 `cursor-extension/`
- 执行命令：`Thought Path: Open Visualizer`
- 面板会每 3 秒读取 `http://localhost:4010/graph`

4. 使用示例数据构建图（离线演示模式）

```bash
node backend/build-graph.js samples/events.ndjson web/graph.json
```

5. 打开页面查看（离线图谱页面）

直接在浏览器中打开 `web/index.html`。

6. 体验“相似问题召回”

在右侧输入你当前问题，点击“召回历史路径”，系统会：

- 计算和历史节点摘要的相似度
- 选出最相似节点
- 高亮该节点及其相邻路径（便于快速回忆之前的思考分支）

## 当前实现边界

- 主题切分与回溯判定为规则版（后续可换成语义模型）
- 浏览器采集器是通用实现，站点 DOM 结构变化时需微调选择器
- Cursor 自动采集目前通过“本机转录桥接器”实现，实际转录结构变动时可能需要微调解析规则

